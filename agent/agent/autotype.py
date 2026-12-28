"""Bulk text typing with speed control and pause/resume/stop."""
from __future__ import annotations

import logging
import random
import threading
import time
from typing import Callable

from protocol import MAX_CPS, State, TERMINAL_STATES
from .executor import InputExecutor

log = logging.getLogger("agent.autotype")

JITTER = 0.15          # +/-15%; perfectly uniform timing overwhelms some apps
PROGRESS_INTERVAL = 0.25


class AutoTypeJob:
    """Types a block of text one character at a time on the executor thread."""

    def __init__(
        self,
        request_id: str,
        text: str,
        chars_per_second: float,
        extra_delay_ms: int,
        executor: InputExecutor,
        report: Callable[[dict], None],
        start_index: int = 0,
        sleep: Callable[[float], None] = time.sleep,
        jitter: bool = True,
    ) -> None:
        self.request_id = request_id
        self.text = text
        self.index = max(0, min(start_index, len(text)))
        self.skipped = 0
        cps = max(1.0, min(float(chars_per_second), float(MAX_CPS)))   # clamped
        self.base_delay = 1.0 / cps
        self.extra_delay = min(max(0, extra_delay_ms), 1000) / 1000.0
        self.executor = executor
        self.report = report
        self.status = "typing"
        self._sleep = sleep
        self._jitter = jitter
        self._resume = threading.Event()
        self._resume.set()
        self._stop = threading.Event()
        self._last_report = 0.0
        self.started_at: float | None = None
        self.finished_at: float | None = None

    # ------------------------------------------------------------ controls
    def pause(self) -> None:
        if self.status == "typing":
            self.status = "paused"
            self._resume.clear()
            self._emit("paused", force=True)

    def resume(self) -> None:
        if self.status == "paused":
            self.status = "typing"
            self._resume.set()
            self._emit("typing", force=True)

    def stop(self) -> None:
        self._stop.set()
        self._resume.set()          # unpark a paused loop so it can exit

    @property
    def done(self) -> bool:
        return self.status in ("completed", "stopped", "aborted")

    # ---------------------------------------------------------------- loop
    def run(self) -> None:
        self.started_at = time.monotonic()
        while self.index < len(self.text):
            if self._stop.is_set():
                return self._finish("stopped")
            if self.executor.session.state in TERMINAL_STATES or self.executor.session.is_expired():
                return self._finish("aborted", reason="session_not_active")
            if not self._resume.is_set():
                self._resume.wait(timeout=0.2)
                continue
            if self.executor.session.state is State.PAUSED:
                self.pause()
                self._resume.wait(timeout=0.2)
                continue
            # Abort if control was revoked for any other reason.
            if not self.executor.session.is_active():
                return self._finish("aborted", reason="session_not_active")

            ch = self.text[self.index]
            if not self.executor.type_char_unchecked(ch):
                self.skipped += 1
            self.index += 1
            self._emit("typing")
            delay = self.base_delay + self.extra_delay
            if self._jitter:
                delay *= 1.0 + random.uniform(-JITTER, JITTER)
            self._sleep(max(0.0, delay))
        self._finish("completed")

    def _finish(self, status: str, reason: str | None = None) -> None:
        self.status = status
        self.finished_at = time.monotonic()
        self._emit(status, force=True, reason=reason)
        log.info(
            "auto_type_finished",
            extra={"requestId": self.request_id, "typed": self.index,
                   "skipped": self.skipped, "status": status},
        )

    def _emit(self, status: str, force: bool = False, reason: str | None = None) -> None:
        now = time.monotonic()
        if not force and now - self._last_report < PROGRESS_INTERVAL:
            return
        self._last_report = now
        payload = {
            "typed": self.index,
            "total": len(self.text),
            "skipped": self.skipped,
            "status": status,
        }
        if reason:
            payload["reason"] = reason
        self.report(payload)

    def measured_cps(self) -> float:
        if not self.started_at:
            return 0.0
        end = self.finished_at or time.monotonic()
        elapsed = end - self.started_at
        return self.index / elapsed if elapsed > 0 else 0.0
