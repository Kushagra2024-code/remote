"""Global hotkey registration.

Callbacks run on the OS hook thread. They must complete in single-digit
milliseconds, perform no network I/O, and never raise: a crashed listener
means no emergency stop.
"""
from __future__ import annotations

import logging
import os
from typing import Callable

log = logging.getLogger("agent.hotkeys")

COMBINATIONS = {
    "<ctrl>+<alt>+s": "start",
    "<ctrl>+<alt>+p": "pause",
    "<ctrl>+<alt>+r": "resume",
    "<ctrl>+<alt>+f": "force_stop",
    "<ctrl>+<alt>+t": "autotype_toggle",
}


class HotkeyUnavailable(Exception):
    """Raised when the OS will not provide global hotkeys."""


def detect_environment_problem() -> str | None:
    """Wayland blocks global key grabs by design; we refuse rather than work around it."""
    if os.environ.get("XDG_SESSION_TYPE", "").lower() == "wayland":
        return ("Wayland does not permit global hotkeys or synthetic input. "
                "Log in to an X11/Xorg session and start the agent again.")
    if os.name == "posix" and not os.environ.get("DISPLAY") and os.uname().sysname == "Linux":
        return "No X11 DISPLAY found. A desktop session is required."
    return None


class HotkeyListener:
    def __init__(self, handlers: dict[str, Callable[[], None]]) -> None:
        self.handlers = handlers
        self._listener = None

    def _wrap(self, name: str) -> Callable[[], None]:
        def run() -> None:
            try:
                log.info("hotkey", extra={"key": name})
                self.handlers[name]()
            except Exception:
                log.exception("hotkey handler failed")
                if name == "force_stop":
                    # Last resort: killing the process also ends all control.
                    os._exit(1)
        return run

    def start(self) -> None:
        problem = detect_environment_problem()
        if problem:
            raise HotkeyUnavailable(problem)
        try:
            from pynput import keyboard
        except Exception as exc:
            raise HotkeyUnavailable(f"pynput unavailable: {exc}") from exc
        mapping = {combo: self._wrap(name) for combo, name in COMBINATIONS.items()}
        try:
            self._listener = keyboard.GlobalHotKeys(mapping)
            self._listener.daemon = True
            self._listener.start()
        except Exception as exc:
            raise HotkeyUnavailable(f"could not register global hotkeys: {exc}") from exc
        log.info("hotkeys_registered", extra={"combos": list(COMBINATIONS)})

    def stop(self) -> None:
        if self._listener is not None:
            try:
                self._listener.stop()
            except Exception:
                pass
