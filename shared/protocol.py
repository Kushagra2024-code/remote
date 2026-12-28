"""Protocol contract mirrored from shared/protocol.ts. Keep in sync."""
from __future__ import annotations

import datetime as _dt
from enum import Enum
from typing import Any

PROTOCOL_VERSION = 1


class State(str, Enum):
    IDLE = "IDLE"
    CONNECTING = "CONNECTING"
    READY = "READY"
    ACTIVE = "ACTIVE"
    PAUSED = "PAUSED"
    STOPPED = "STOPPED"
    EXPIRED = "EXPIRED"


TERMINAL_STATES = {State.STOPPED, State.EXPIRED}

ALLOWED_KEYS = frozenset(
    list("abcdefghijklmnopqrstuvwxyz")
    + list("0123456789")
    + [f"f{i}" for i in range(1, 13)]
    + ["up", "down", "left", "right",
       "enter", "tab", "space", "backspace", "delete", "escape",
       "home", "end", "page_up", "page_down", "insert",
       "ctrl", "alt", "shift", "cmd",
       "minus", "equal", "comma", "period", "slash", "backslash",
       "semicolon", "quote", "bracket_left", "bracket_right", "grave"]
)

ALLOWED_ACTIONS = frozenset([
    "mouse_move", "mouse_down", "mouse_up", "click", "scroll",
    "key_down", "key_up", "key_tap", "type_text",
])

MAX_TEXT_LENGTH = 10_000
MAX_TYPE_TEXT_LENGTH = 500
MAX_CPS = 80
MAX_EXTRA_DELAY_MS = 1000
MAX_FRAME_BYTES = 1024 * 1024

CLOSE_NORMAL = 1000
CLOSE_INVALID_TOKEN = 4001
CLOSE_SESSION_NOT_FOUND = 4002
CLOSE_SESSION_EXPIRED = 4003
CLOSE_STOPPED_BY_TARGET = 4004
CLOSE_PROTOCOL_VIOLATION = 4005
CLOSE_ALREADY_PAIRED = 4006
CLOSE_SHUTTING_DOWN = 4009


def now_iso() -> str:
    return _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def envelope(msg_type: str, payload: Any, session_id: str | None = None,
             request_id: str | None = None) -> dict:
    msg: dict = {"v": PROTOCOL_VERSION, "type": msg_type}
    if session_id:
        msg["sessionId"] = session_id
    if request_id:
        msg["requestId"] = request_id
    msg["ts"] = now_iso()
    msg["payload"] = payload
    return msg
