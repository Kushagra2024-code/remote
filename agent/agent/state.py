"""Thread-safe session state. Every input action is gated on is_active()."""
from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Callable

from protocol import State, TERMINAL_STATES

# The complete legal transition set, mirroring backend/src/session/stateMachine.ts.
LEGAL: dict[State, frozenset[State]] = {
    State.IDLE: frozenset({State.CONNECTING}),
    # A reconnect resumes an existing session directly into PAUSED:
    # control is never restored automatically across a network gap.
    State.CONNECTING: frozenset({State.READY, State.IDLE, State.PAUSED}),
    State.READY: frozenset({State.ACTIVE, State.STOPPED, State.EXPIRED, State.CONNECTING}),
    State.ACTIVE: frozenset({State.PAUSED, State.STOPPED, State.EXPIRED, State.CONNECTING}),
    State.PAUSED: frozenset({State.ACTIVE, State.STOPPED, State.EXPIRED, State.CONNECTING}),
    State.STOPPED: frozenset(),
    State.EXPIRED: frozenset(),
}


def can_transition(src: State, dst: State) -> bool:
    return dst in LEGAL.get(src, frozenset())


class IllegalTransition(Exception):
    pass


@dataclass
class SessionState:
    """Holds all session-scoped state. Guarded by a re-entrant lock."""

    state: State = State.IDLE
    session_id: str | None = None
    agent_token: str | None = None
    pairing_code: str | None = None
    connected: bool = False
    operator_attached: bool = False

    # Expiry is enforced on the monotonic clock so a system clock change
    # can never extend a session.
    _deadline_monotonic: float | None = None
    _expires_at_wall: float | None = None

    _lock: threading.RLock = field(default_factory=threading.RLock, repr=False)
    _listeners: list[Callable[[State, State, str], None]] = field(default_factory=list, repr=False)

    # ------------------------------------------------------------ listeners
    def on_change(self, fn: Callable[[State, State, str], None]) -> None:
        with self._lock:
            self._listeners.append(fn)

    def _notify(self, src: State, dst: State, reason: str) -> None:
        for fn in list(self._listeners):
            try:
                fn(src, dst, reason)
            except Exception:  # a broken listener must never block a stop
                pass

    # ---------------------------------------------------------------- gates
    def is_active(self) -> bool:
        """The single gate. Three independent conditions must all hold."""
        with self._lock:
            return (
                self.state is State.ACTIVE
                and self.connected
                and not self._expired_locked()
            )

    def _expired_locked(self) -> bool:
        return (
            self._deadline_monotonic is not None
            and time.monotonic() >= self._deadline_monotonic
        )

    def is_expired(self) -> bool:
        with self._lock:
            return self._expired_locked()

    def remaining_ms(self) -> int:
        with self._lock:
            if self._deadline_monotonic is None:
                return 0
            return max(0, int((self._deadline_monotonic - time.monotonic()) * 1000))

    # ----------------------------------------------------------- lifecycle
    def start_session(self, session_id: str, agent_token: str, pairing_code: str | None,
                      duration_ms: int, expires_at_wall: float | None = None) -> None:
        with self._lock:
            self.session_id = session_id
            self.agent_token = agent_token
            self.pairing_code = pairing_code
            self._deadline_monotonic = time.monotonic() + duration_ms / 1000.0
            self._expires_at_wall = expires_at_wall

    def transition(self, dst: State, reason: str = "") -> bool:
        """Returns True if the state changed. Raises on an illegal transition."""
        with self._lock:
            src = self.state
            if src is dst:
                return False
            if not can_transition(src, dst):
                raise IllegalTransition(f"illegal transition {src.value} -> {dst.value}")
            self.state = dst
        self._notify(src, dst, reason)
        return True

    def force_stop(self, reason: str) -> bool:
        """Unconditional stop. Never raises, works from any state, no I/O.

        This is the emergency path; it must not depend on the network,
        on the current state, or on any other thread making progress.
        """
        with self._lock:
            src = self.state
            if src in TERMINAL_STATES:
                return False
            self.state = State.EXPIRED if reason == "expired" else State.STOPPED
            dst = self.state
        self._notify(src, dst, reason)
        return True

    def reset(self) -> None:
        with self._lock:
            self.state = State.IDLE
            self.session_id = None
            self.agent_token = None
            self.pairing_code = None
            self.operator_attached = False
            self._deadline_monotonic = None
            self._expires_at_wall = None

    def set_connected(self, value: bool) -> None:
        """Losing the control channel is treated exactly like a pause."""
        with self._lock:
            self.connected = value
            demote = (not value) and self.state is State.ACTIVE
        if demote:
            self.transition(State.PAUSED, "disconnected")

    def snapshot(self) -> dict:
        with self._lock:
            return {
                "state": self.state.value,
                "sessionId": self.session_id,
                "pairingCode": self.pairing_code,
                "connected": self.connected,
                "operatorAttached": self.operator_attached,
                "remainingMs": self.remaining_ms(),
            }
