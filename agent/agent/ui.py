"""Always-visible status window. Required: the target user must always be able
to see whether remote control is active, and stop it in one click."""
from __future__ import annotations

import logging
from typing import Callable

from protocol import State

log = logging.getLogger("agent.ui")

COLORS = {
    State.IDLE:       ("#6b7280", "Idle"),
    State.CONNECTING: ("#d97706", "Connecting..."),
    State.READY:      ("#2563eb", "Ready - not controlled"),
    State.ACTIVE:     ("#dc2626", "REMOTE CONTROL ACTIVE"),
    State.PAUSED:     ("#ea580c", "Paused - control suspended"),
    State.STOPPED:    ("#6b7280", "Stopped"),
    State.EXPIRED:    ("#6b7280", "Expired (10-hour limit)"),
}


class StatusWindow:
    """Tkinter window, always on top. Closing it stops control by default."""

    def __init__(self, session, on_stop: Callable[[str], None], stop_on_close: bool = True) -> None:
        self.session = session
        self.on_stop = on_stop
        self.stop_on_close = stop_on_close
        self.root = None
        self._flash = False

    def build(self):
        import tkinter as tk
        self.root = tk.Tk()
        self.root.title("Remote Control Agent")
        self.root.attributes("-topmost", True)
        self.root.geometry("340x210")
        self.root.resizable(False, False)
        self.frame = tk.Frame(self.root, padx=14, pady=12, bd=4, relief="solid")
        self.frame.pack(fill="both", expand=True)

        self.lbl_state = tk.Label(self.frame, text="", font=("Helvetica", 13, "bold"))
        self.lbl_state.pack(anchor="w")
        self.lbl_code = tk.Label(self.frame, text="", font=("Courier", 16, "bold"))
        self.lbl_code.pack(anchor="w", pady=(6, 0))
        self.lbl_times = tk.Label(self.frame, text="", justify="left", font=("Helvetica", 9))
        self.lbl_times.pack(anchor="w", pady=(6, 0))
        tk.Label(self.frame, text="Ctrl+Alt+P pause   Ctrl+Alt+F stop",
                 font=("Helvetica", 8)).pack(anchor="w", pady=(6, 4))
        self.btn = tk.Button(self.frame, text="STOP CONTROL  (Ctrl+Alt+F)",
                             bg="#dc2626", fg="white", font=("Helvetica", 10, "bold"),
                             command=lambda: self.on_stop("local_button"))
        self.btn.pack(fill="x")

        def _on_window_delete():
            if self.stop_on_close:
                self.on_stop("local_window_close")
            else:
                log.info("Popup closed by user; agent remains active in background")
                print("[agent] Status window closed. Agent is still running in background. Use Ctrl+Alt+F to stop.", flush=True)
                self.close()

        self.root.protocol("WM_DELETE_WINDOW", _on_window_delete)
        self._tick()
        return self.root

    def _tick(self):
        if not self.root:
            return
        snap = self.session.snapshot()
        state = State(snap["state"])
        color, label = COLORS[state]
        self.lbl_state.config(text=("* " if self._flash else "  ") + label, fg=color)
        self.lbl_code.config(text=f"Code  {snap['pairingCode'] or '------'}")
        remaining = snap["remainingMs"] // 1000
        self.lbl_times.config(text=(
            f"Session   {(snap['sessionId'] or '-')[:8]}\n"
            f"Remaining {remaining // 3600:02d}:{remaining % 3600 // 60:02d}:{remaining % 60:02d}\n"
            f"Operator  {'connected' if snap['operatorAttached'] else 'not connected'}"
        ))
        # Motion is far more noticeable in peripheral vision than colour alone.
        if state is State.ACTIVE:
            self._flash = not self._flash
            self.frame.config(highlightbackground=color, bg="#fee2e2")
        else:
            self._flash = False
            self.frame.config(bg="#f3f4f6")
        for child in self.frame.winfo_children():
            if not isinstance(child, type(self.btn)):
                child.config(bg=self.frame["bg"])
        if self.root:
            self.root.after(500, self._tick)

    def close(self):
        if self.root:
            try:
                self.root.destroy()
            except Exception:
                pass
            self.root = None


class ConsoleStatus:
    """Fallback indicator when no GUI is available."""

    def __init__(self, session, quiet: bool = False) -> None:
        self.session = session
        self.quiet = quiet
        self._last = None

    def render(self) -> None:
        snap = self.session.snapshot()
        key = (snap["state"], snap["pairingCode"], snap["connected"], snap["operatorAttached"])
        if key == self._last:
            return
        self._last = key
        state = State(snap["state"])
        _, label = COLORS[state]
        remaining = snap["remainingMs"] // 1000
        if not self.quiet:
            print(f"[agent] {label}   code={snap['pairingCode'] or '------'}   "
                  f"remaining={remaining // 3600:02d}:{remaining % 3600 // 60:02d}:{remaining % 60:02d}",
                  flush=True)

