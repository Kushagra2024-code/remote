"""WebSocket client: connect, heartbeat, reconnect, local expiry enforcement."""
from __future__ import annotations

import asyncio
import json
import logging
import platform
import random
import socket
import time

from urllib.parse import urlparse

import websockets

from protocol import MAX_FRAME_BYTES, State, envelope
from .state import SessionState

log = logging.getLogger("agent.network")

AGENT_VERSION = "1.0.0"
BACKOFF = [1, 2, 4, 8, 15, 30]


def target_info(screen: tuple[int, int]) -> dict:
    return {
        "agentVersion": AGENT_VERSION,
        "hostname": socket.gethostname()[:128],
        "os": f"{platform.system()} {platform.release()}"[:128],
        "screen": {"width": screen[0], "height": screen[1]},
        "capabilities": ["mouse", "keyboard", "auto_type"],
    }


class AgentClient:
    def __init__(self, url: str, session: SessionState, dispatcher, screen: tuple[int, int],
                 heartbeat_s: float = 15.0, allow_insecure: bool = False) -> None:
        parsed = urlparse(url)
        if parsed.scheme.lower() == "ws" and not allow_insecure:
            host = (parsed.hostname or "").lower()
            if host not in ("localhost", "127.0.0.1", "::1"):
                raise ValueError(
                    "refusing plain ws:// to a remote host; use wss:// "
                    "or set AGENT_ALLOW_INSECURE_WS=1 for development"
                )
        self.url = url
        self.session = session
        self.dispatcher = dispatcher
        self.screen = screen
        self.heartbeat_s = heartbeat_s
        self.loop: asyncio.AbstractEventLoop | None = None
        self._ws = None
        self._outbox: asyncio.Queue | None = None
        self._stop = asyncio.Event()
        self.attempts = 0
        self.connected_once = False

    # ------------------------------------------------------------ outbound
    def send_threadsafe(self, msg: dict) -> None:
        """Called from the hotkey, UI and executor threads. Never blocks."""
        if self.loop is None or self._outbox is None:
            return
        try:
            self.loop.call_soon_threadsafe(self._outbox.put_nowait, msg)
        except RuntimeError:
            pass

    def request_shutdown(self) -> None:
        if self.loop is None:
            return
        try:
            self.loop.call_soon_threadsafe(self._stop.set)
        except RuntimeError:
            pass          # loop already closed; nothing to stop

    # ---------------------------------------------------------------- main
    async def run(self) -> None:
        self.loop = asyncio.get_running_loop()
        self._outbox = asyncio.Queue()
        watchdog = asyncio.create_task(self._expiry_watchdog())
        try:
            while not self._stop.is_set():
                if self.session.state in (State.STOPPED, State.EXPIRED):
                    break
                try:
                    await self._connect_once()
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    log.warning("disconnected: %s", exc)
                self.session.set_connected(False)
                if self._stop.is_set() or self.session.state in (State.STOPPED, State.EXPIRED):
                    break
                delay = BACKOFF[min(self.attempts, len(BACKOFF) - 1)]
                delay *= 1 + random.uniform(-0.2, 0.2)
                self.attempts += 1
                log.info("reconnect_attempt in %.1fs (attempt %d)", delay, self.attempts)
                try:
                    await asyncio.wait_for(self._stop.wait(), timeout=delay)
                    break
                except asyncio.TimeoutError:
                    pass
        finally:
            watchdog.cancel()

    async def _connect_once(self) -> None:
        try:
            self.session.transition(State.CONNECTING, "connecting")
        except Exception:
            pass
        async with websockets.connect(self.url, ping_interval=20, ping_timeout=10,
                                      max_size=MAX_FRAME_BYTES, open_timeout=10) as ws:
            self._ws = ws
            self.attempts = 0
            self.connected_once = True
            log.info("connected to %s", self.url)
            await self._register(ws)
            self.session.set_connected(True)
            pump = asyncio.create_task(self._outbox_pump(ws))
            beat = asyncio.create_task(self._heartbeat(ws))
            try:
                async for raw in ws:
                    self._on_message(raw)
            finally:
                pump.cancel()
                beat.cancel()
                self._ws = None
                self.session.set_connected(False)

    async def _register(self, ws) -> None:
        if self.session.session_id and self.session.agent_token:
            await ws.send(json.dumps(envelope("agent_resume", {
                "sessionId": self.session.session_id,
                "agentToken": self.session.agent_token,
            })))
        else:
            await ws.send(json.dumps(envelope("agent_hello", target_info(self.screen))))

    async def _outbox_pump(self, ws) -> None:
        assert self._outbox is not None
        while True:
            msg = await self._outbox.get()
            try:
                await ws.send(json.dumps(msg))
            except Exception:
                return

    async def _heartbeat(self, ws) -> None:
        while True:
            await asyncio.sleep(self.heartbeat_s)
            try:
                await ws.send(json.dumps(envelope(
                    "heartbeat", {"remainingMs": self.session.remaining_ms()},
                    self.session.session_id,
                )))
            except Exception:
                return

    # ----------------------------------------------------------- inbound
    def _on_message(self, raw) -> None:
        try:
            msg = json.loads(raw)
        except Exception:
            log.warning("ignored non-JSON frame")
            return
        mtype = msg.get("type")

        if mtype == "session_created":
            p = msg.get("payload", {})
            self.session.start_session(
                msg.get("sessionId"), p.get("agentToken"), p.get("pairingCode"),
                duration_ms=self._duration_ms(p),
            )
            self.session.transition(State.READY, "session_created")
            log.info("session_created  pairing code: %s", p.get("pairingCode"))
            return

        if mtype == "session_resumed":
            p = msg.get("payload", {})
            log.info("session_resumed in state %s", p.get("state"))
            target = State(p.get("state", "PAUSED"))
            if target is State.ACTIVE:
                target = State.PAUSED      # never silently resume control
            try:
                self.session.transition(target, "resumed")
            except Exception:
                pass
            return

        if mtype == "error":
            p = msg.get("payload", {})
            log.warning("server error %s: %s", p.get("code"), p.get("message"))
            if p.get("fatal"):
                self.session.session_id = None
                self.session.agent_token = None
            return

        self.dispatcher.handle(msg)

    @staticmethod
    def _duration_ms(payload: dict) -> int:
        import datetime
        try:
            exp = datetime.datetime.fromisoformat(payload["expiresAt"].replace("Z", "+00:00"))
            created = datetime.datetime.fromisoformat(payload["createdAt"].replace("Z", "+00:00"))
            return max(0, int((exp - created).total_seconds() * 1000))
        except Exception:
            return 10 * 3600 * 1000

    # --------------------------------------------------------- expiry watch
    async def _expiry_watchdog(self) -> None:
        """Independent local enforcer: works even with the backend unreachable."""
        while True:
            await asyncio.sleep(0.5)
            if self.session.session_id and self.session.is_expired():
                if self.session.state not in (State.STOPPED, State.EXPIRED):
                    log.info("session_expired locally at the 10-hour cap")
                    self.dispatcher.stop("expired")
                    await asyncio.sleep(0.2)
                    self._stop.set()
                    return
