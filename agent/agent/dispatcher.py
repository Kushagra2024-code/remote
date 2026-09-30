"""Command dispatcher.

The HANDLERS table below is the agent's entire remote-reachable surface.
There is no shell, subprocess, eval, exec, dynamic import or file-access
handler, and none may be added without changing the protocol schema on the
backend as well.
"""
from __future__ import annotations

import collections
import logging
import queue
import threading
import time
from typing import Any, Callable

from protocol import State, envelope
from .autotype import AutoTypeJob
from .executor import InputExecutor, NotActiveError, UnsupportedActionError
from .screencast import ScreencastSource
from .state import IllegalTransition, SessionState

log = logging.getLogger("agent.dispatcher")

SEEN_LIMIT = 500


class Dispatcher:
    def __init__(
        self,
        session: SessionState,
        executor: InputExecutor,
        send: Callable[[dict], None],
        on_stop: Callable[[str], None] | None = None,
    ) -> None:
        self.session = session
        self.executor = executor
        self.send = send
        self.on_stop = on_stop or (lambda _reason: None)

        self._seen: collections.OrderedDict[str, dict] = collections.OrderedDict()
        self._seen_lock = threading.Lock()
        self._work: queue.Queue = queue.Queue(maxsize=2000)
        self._job: AutoTypeJob | None = None
        self._job_thread: threading.Thread | None = None
        self._screencast: ScreencastSource | None = None
        self._running = True
        self._worker = threading.Thread(target=self._work_loop, name="executor", daemon=True)
        self._worker.start()

        # Any exit from ACTIVE releases held keys and aborts typing (INV-5).
        session.on_change(self._on_state_change)

    # ------------------------------------------------------------ lifecycle
    def shutdown(self) -> None:
        self._running = False
        self.abort_job("shutdown")
        if self._screencast:
            self._screencast.stop()
        self._work.put(None)

    def _on_state_change(self, src: State, dst: State, reason: str) -> None:
        if src is State.ACTIVE and dst is not State.ACTIVE:
            self.executor.release_all()
            if dst in (State.STOPPED, State.EXPIRED):
                self.abort_job(reason)
                if self._screencast:
                    self._screencast.stop()
                    self._screencast = None
            elif self._job and not self._job.done:
                self._job.pause()
        log.info("state_change", extra={"from": src.value, "to": dst.value, "by": reason})

    # ------------------------------------------------------------- dispatch
    def handle(self, msg: dict) -> None:
        msg_type = msg.get("type")
        handler = HANDLERS.get(msg_type)
        if handler is None:
            log.warning("rejected unknown message type: %s", msg_type)
            self._nack(msg, "UNKNOWN_TYPE", f"unsupported type: {msg_type}")
            return

        # Cross-session isolation: reject anything addressed elsewhere.
        claimed = msg.get("sessionId")
        if claimed and self.session.session_id and claimed != self.session.session_id:
            log.warning("rejected cross-session message")
            self._nack(msg, "SESSION_NOT_FOUND", "sessionId mismatch")
            return

        # Idempotency: a repeated requestId returns the cached ack.
        rid = msg.get("requestId")
        if rid:
            with self._seen_lock:
                cached = self._seen.get(rid)
            if cached is not None:
                self.send(envelope("ack", cached, self.session.session_id, rid))
                return
        try:
            handler(self, msg)
        except Exception as exc:              # a handler must never kill the loop
            log.exception("handler failed")
            self._nack(msg, "INTERNAL_ERROR", str(exc)[:120])

    def _ack(self, msg: dict, payload: dict | None = None) -> None:
        body = {"ok": True, "executedAt": _now_iso(), **(payload or {})}
        rid = msg.get("requestId")
        if rid:
            with self._seen_lock:
                self._seen[rid] = body
                while len(self._seen) > SEEN_LIMIT:
                    self._seen.popitem(last=False)
        self.send(envelope("ack", body, self.session.session_id, rid))

    def _nack(self, msg: dict, code: str, message: str) -> None:
        self.send(envelope(
            "ack", {"ok": False, "code": code, "message": message[:200]},
            self.session.session_id, msg.get("requestId"),
        ))

    def _emit_state(self, reason: str) -> None:
        self.send(envelope("state", {
            "state": self.session.state.value,
            "reason": reason,
            "remainingMs": self.session.remaining_ms(),
        }, self.session.session_id))

    # ------------------------------------------------------ control handlers
    def _transition(self, msg: dict, dst: State, reason: str) -> None:
        try:
            changed = self.session.transition(dst, reason)
        except IllegalTransition as exc:
            self._nack(msg, "NOT_ACTIVE", str(exc))
            return
        self._ack(msg)
        if changed:
            self._emit_state(reason)

    def h_start(self, msg): self._transition(msg, State.ACTIVE, "operator")
    def h_pause(self, msg): self._transition(msg, State.PAUSED, "operator")
    def h_resume(self, msg): self._transition(msg, State.ACTIVE, "operator")

    def h_stop(self, msg):
        reason = (msg.get("payload") or {}).get("reason", "operator")
        self._ack(msg)
        self.stop(reason)

    def h_expired(self, msg):
        self.stop("expired")

    def stop(self, reason: str) -> None:
        """Unified stop path. Used by the operator, the hotkey and the timer."""
        if self.session.force_stop(reason):
            self.executor.release_all()
            self.abort_job(reason)
            self._emit_state(reason)
        self.on_stop(reason)

    def h_operator_attached(self, msg):
        self.session.operator_attached = True

    def h_operator_detached(self, msg):
        self.session.operator_attached = False
        # An unattended session is never a controllable session.
        if self.session.state is State.ACTIVE:
            self.session.transition(State.PAUSED, "operator_detached")
            self._emit_state("operator_detached")

    def h_heartbeat(self, msg):
        pass

    # -------------------------------------------------------- input handlers
    def h_input(self, msg):
        payload = msg.get("payload") or {}
        action = payload.get("action")
        if not self.session.is_active():
            self._nack(msg, "NOT_ACTIVE", f"session is {self.session.state.value}")
            return
        try:
            self._work.put_nowait(("input", action, payload, msg))
        except queue.Full:
            self._nack(msg, "RATE_LIMITED", "input queue full")

    def h_auto_type(self, msg):
        payload = msg.get("payload") or {}
        if not self.session.is_active():
            self._nack(msg, "NOT_ACTIVE", f"session is {self.session.state.value}")
            return
        if self._job and not self._job.done:
            self._nack(msg, "RATE_LIMITED", "an auto-type job is already running")
            return
        rid = msg.get("requestId") or "autotype"
        job = AutoTypeJob(
            request_id=rid,
            text=payload.get("text", ""),
            chars_per_second=payload.get("charsPerSecond", 20),
            extra_delay_ms=payload.get("extraDelayMs", 0),
            executor=self.executor,
            report=lambda p: self.send(envelope("auto_type_progress", p, self.session.session_id, rid)),
            start_index=payload.get("startIndex", 0),
        )
        self._job = job
        self._ack(msg, {"accepted": len(job.text)})
        self._job_thread = threading.Thread(target=job.run, name="autotype", daemon=True)
        self._job_thread.start()

    def h_auto_type_control(self, msg):
        action = (msg.get("payload") or {}).get("action")
        job = self._job
        if job is None or job.done:
            self._nack(msg, "NOT_ACTIVE", "no auto-type job is running")
            return
        if action == "pause":
            job.pause()
        elif action == "resume":
            if not self.session.is_active():
                self._nack(msg, "NOT_ACTIVE", "cannot resume typing while paused")
                return
            job.resume()
        elif action == "stop":
            job.stop()
        self._ack(msg, {"jobStatus": job.status})

    def local_autotype_toggle(self) -> None:
        """Called by the Ctrl+Alt+T hotkey. Pauses/resumes the running auto-type job."""
        job = self._job
        if job is None or job.done:
            return
        try:
            if job.status == "typing":
                job.pause()
                self.send(envelope("auto_type_progress", {
                    "typed": job.index, "total": len(job.text),
                    "skipped": job.skipped, "status": "paused",
                }, self.session.session_id))
            elif job.status == "paused":
                if self.session.is_active():
                    job.resume()
                    self.send(envelope("auto_type_progress", {
                        "typed": job.index, "total": len(job.text),
                        "skipped": job.skipped, "status": "typing",
                    }, self.session.session_id))
        except Exception:
            log.exception("autotype_toggle failed")

    def h_screencast_start(self, msg: dict) -> None:
        payload = msg.get("payload") or {}
        fps = min(max(1, int(payload.get("fps", 4))), 10)
        quality = min(max(10, int(payload.get("quality", 40))), 85)
        max_w = min(max(320, int(payload.get("maxWidth", 960))), 1920)
        max_h = min(max(240, int(payload.get("maxHeight", 540))), 1080)
        if self._screencast and self._screencast.running:
            self._ack(msg, {"status": "already_running"})
            return
        self._screencast = ScreencastSource(
            session=self.session,
            send=lambda frame_b64: self.send(envelope(
                "screen_frame",
                {"data": frame_b64, "ts": _now_iso()},
                self.session.session_id,
            )),
            fps=fps,
            quality=quality,
            max_width=max_w,
            max_height=max_h,
        )
        self._screencast.start()
        self._ack(msg, {"status": "started", "fps": fps})

    def h_screencast_stop(self, msg: dict) -> None:
        if self._screencast:
            self._screencast.stop()
            self._screencast = None
        self._ack(msg, {"status": "stopped"})

    def abort_job(self, reason: str) -> None:
        if self._job and not self._job.done:
            self._job.stop()

    # ------------------------------------------------------- executor thread
    def _work_loop(self) -> None:
        while self._running:
            item = self._work.get()
            if item is None:
                break
            _kind, action, payload, msg = item
            try:
                self.executor.execute(action, payload)
            except NotActiveError as exc:
                self._nack(msg, "NOT_ACTIVE", str(exc))
            except UnsupportedActionError as exc:
                log.warning("command_rejected: %s", exc)
                self._nack(msg, "UNSUPPORTED_ACTION", str(exc))
            except Exception as exc:
                log.exception("input execution failed")
                self._nack(msg, "INTERNAL_ERROR", str(exc)[:120])

    def drain(self, timeout: float = 2.0) -> None:
        """Test helper: block until the executor queue is empty."""
        deadline = time.monotonic() + timeout
        while not self._work.empty() and time.monotonic() < deadline:
            time.sleep(0.005)
        time.sleep(0.02)


def _now_iso() -> str:
    import datetime
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


# The complete remote-reachable surface of this agent.
HANDLERS: dict[str, Callable[[Dispatcher, dict[str, Any]], None]] = {
    "session_start": Dispatcher.h_start,
    "session_pause": Dispatcher.h_pause,
    "session_resume": Dispatcher.h_resume,
    "session_stop": Dispatcher.h_stop,
    "session_expired": Dispatcher.h_expired,
    "input": Dispatcher.h_input,
    "auto_type": Dispatcher.h_auto_type,
    "auto_type_control": Dispatcher.h_auto_type_control,
    "screencast_start": Dispatcher.h_screencast_start,
    "screencast_stop": Dispatcher.h_screencast_stop,
    "heartbeat": Dispatcher.h_heartbeat,
    "operator_attached": Dispatcher.h_operator_attached,
    "operator_detached": Dispatcher.h_operator_detached,
}
