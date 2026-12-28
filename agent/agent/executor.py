"""Input execution. The ONLY module permitted to touch the OS input APIs.

There is deliberately no shell, subprocess, file or eval path anywhere in this
module or any module it imports. The action table below is the complete set of
operations a remote operator can cause on this machine.
"""
from __future__ import annotations

import logging
from typing import Any, Protocol

from protocol import ALLOWED_ACTIONS, ALLOWED_KEYS, MAX_TYPE_TEXT_LENGTH
from .state import SessionState

log = logging.getLogger("agent.executor")


class NotActiveError(Exception):
    """Raised when input arrives while the session is not ACTIVE."""


class UnsupportedActionError(Exception):
    pass


class InputBackend(Protocol):
    """Abstracts the OS input layer so the logic is testable headlessly."""

    def move(self, x: int, y: int) -> None: ...
    def press_button(self, button: str) -> None: ...
    def release_button(self, button: str) -> None: ...
    def click(self, button: str, count: int) -> None: ...
    def scroll(self, dx: float, dy: float) -> None: ...
    def press_key(self, key: str) -> None: ...
    def release_key(self, key: str) -> None: ...
    def type_char(self, ch: str) -> None: ...
    def screen_size(self) -> tuple[int, int]: ...


class RecordingBackend:
    """Headless backend used by tests and by --input-backend mock."""

    def __init__(self, width: int = 1920, height: int = 1080) -> None:
        self.events: list[tuple] = []
        self._size = (width, height)
        self.typed: list[str] = []

    def move(self, x, y): self.events.append(("move", x, y))
    def press_button(self, b): self.events.append(("press_button", b))
    def release_button(self, b): self.events.append(("release_button", b))
    def click(self, b, c): self.events.append(("click", b, c))
    def scroll(self, dx, dy): self.events.append(("scroll", dx, dy))
    def press_key(self, k): self.events.append(("press_key", k))
    def release_key(self, k): self.events.append(("release_key", k))
    def type_char(self, ch): self.events.append(("type", ch)); self.typed.append(ch)
    def screen_size(self): return self._size

    @property
    def text(self) -> str:
        return "".join(self.typed)


class PynputBackend:
    """Real OS input via pynput. Imported lazily so the agent can run headless."""

    def __init__(self) -> None:
        from pynput import keyboard, mouse  # noqa: PLC0415
        self._kb = keyboard.Controller()
        self._mouse = mouse.Controller()
        self._keyboard_mod = keyboard
        self._mouse_mod = mouse
        self._size = self._detect_screen_size()

    @staticmethod
    def _detect_screen_size() -> tuple[int, int]:
        try:
            import tkinter  # noqa: PLC0415
            root = tkinter.Tk()
            root.withdraw()
            size = (root.winfo_screenwidth(), root.winfo_screenheight())
            root.destroy()
            return size
        except Exception:
            return (1920, 1080)

    def _key(self, name: str):
        special = {
            "enter": "enter", "tab": "tab", "space": "space", "backspace": "backspace",
            "delete": "delete", "escape": "esc", "up": "up", "down": "down",
            "left": "left", "right": "right", "home": "home", "end": "end",
            "page_up": "page_up", "page_down": "page_down", "insert": "insert",
            "ctrl": "ctrl", "alt": "alt", "shift": "shift", "cmd": "cmd",
        }
        if name in special:
            return getattr(self._keyboard_mod.Key, special[name])
        if name.startswith("f") and name[1:].isdigit():
            return getattr(self._keyboard_mod.Key, name)
        punctuation = {
            "minus": "-", "equal": "=", "comma": ",", "period": ".", "slash": "/",
            "backslash": "\\", "semicolon": ";", "quote": "'",
            "bracket_left": "[", "bracket_right": "]", "grave": "`",
        }
        return punctuation.get(name, name)

    def _button(self, name: str):
        return getattr(self._mouse_mod.Button, name)

    def move(self, x, y): self._mouse.position = (x, y)
    def press_button(self, b): self._mouse.press(self._button(b))
    def release_button(self, b): self._mouse.release(self._button(b))
    def click(self, b, c): self._mouse.click(self._button(b), c)
    def scroll(self, dx, dy): self._mouse.scroll(dx, dy)
    def press_key(self, k): self._kb.press(self._key(k))
    def release_key(self, k): self._kb.release(self._key(k))
    def type_char(self, ch): self._kb.type(ch)
    def screen_size(self): return self._size


class InputExecutor:
    def __init__(self, session: SessionState, backend: InputBackend) -> None:
        self.session = session
        self.backend = backend
        self.held_keys: set[str] = set()
        self.held_buttons: set[str] = set()
        self.rejected = 0

    # ------------------------------------------------------------- dispatch
    def execute(self, action: str, params: dict[str, Any]) -> None:
        # INV-1: the gate is checked here, immediately before the syscall.
        if not self.session.is_active():
            self.rejected += 1
            raise NotActiveError(f"session is {self.session.state.value}")
        if action not in ALLOWED_ACTIONS:
            self.rejected += 1
            raise UnsupportedActionError(action)
        handler = getattr(self, f"_do_{action}")
        handler(params)

    # --------------------------------------------------------------- mouse
    def _abs(self, x: float, y: float) -> tuple[int, int]:
        w, h = self.backend.screen_size()
        cx = min(1.0, max(0.0, float(x)))
        cy = min(1.0, max(0.0, float(y)))
        return (round(cx * (w - 1)), round(cy * (h - 1)))

    def _do_mouse_move(self, p):
        self.backend.move(*self._abs(p["x"], p["y"]))

    def _do_mouse_down(self, p):
        if "x" in p and "y" in p and p["x"] is not None and p["y"] is not None:
            self.backend.move(*self._abs(p["x"], p["y"]))
        self.backend.press_button(p["button"])
        self.held_buttons.add(p["button"])

    def _do_mouse_up(self, p):
        if "x" in p and "y" in p and p["x"] is not None and p["y"] is not None:
            self.backend.move(*self._abs(p["x"], p["y"]))
        self.backend.release_button(p["button"])
        self.held_buttons.discard(p["button"])

    def _do_click(self, p):
        self.backend.click(p["button"], int(p.get("count", 1)))

    def _do_scroll(self, p):
        self.backend.scroll(float(p.get("dx", 0)), float(p.get("dy", 0)))

    # ------------------------------------------------------------ keyboard
    def _check_key(self, key: str) -> str:
        if key not in ALLOWED_KEYS:
            raise UnsupportedActionError(f"key not permitted: {key}")
        return key

    def _do_key_down(self, p):
        key = self._check_key(p["key"])
        self.backend.press_key(key)
        self.held_keys.add(key)

    def _do_key_up(self, p):
        key = self._check_key(p["key"])
        self.backend.release_key(key)
        self.held_keys.discard(key)

    def _do_key_tap(self, p):
        key = self._check_key(p["key"])
        mods = [self._check_key(m) for m in p.get("modifiers", [])]
        for m in mods:
            self.backend.press_key(m)
            self.held_keys.add(m)
        try:
            self.backend.press_key(key)
            self.backend.release_key(key)
        finally:
            # Modifiers are released even if the tap raises (INV-5).
            for m in reversed(mods):
                try:
                    self.backend.release_key(m)
                finally:
                    self.held_keys.discard(m)

    def _do_type_text(self, p):
        text = str(p["text"])[:MAX_TYPE_TEXT_LENGTH]
        for ch in text:
            self.type_char_unchecked(ch)

    def type_char_unchecked(self, ch: str) -> bool:
        """Emit one character. Used by the auto-type job, which gates itself."""
        try:
            if ch == "\n":
                self.backend.press_key("enter")
                self.backend.release_key("enter")
            elif ch == "\t":
                self.backend.press_key("tab")
                self.backend.release_key("tab")
            else:
                self.backend.type_char(ch)
            return True
        except Exception:
            log.debug("skipped unsupported character")
            return False

    # ------------------------------------------------------------- cleanup
    def release_all(self) -> None:
        """INV-5: no held key or button may survive a pause or stop."""
        for key in list(self.held_keys):
            try:
                self.backend.release_key(key)
            except Exception:
                pass
        self.held_keys.clear()
        for button in list(self.held_buttons):
            try:
                self.backend.release_button(button)
            except Exception:
                pass
        self.held_buttons.clear()
