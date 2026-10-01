"""Target agent entrypoint.

Thread layout:
  main      - Tk event loop (status window), or console status
  network   - asyncio WebSocket client, heartbeat, reconnect, expiry watchdog
  hotkey    - pynput global hotkey listener (never blocked by network I/O)
  executor  - input execution and the auto-type loop
"""
from __future__ import annotations

import asyncio
import logging
import sys
import threading
import time
from pathlib import Path

# Make shared/protocol.py importable when run from a source checkout.
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "shared"))

from protocol import State, envelope                         # noqa: E402
from .config import parse_args                               # noqa: E402
from .dispatcher import Dispatcher                           # noqa: E402
from .executor import InputExecutor, PynputBackend, RecordingBackend  # noqa: E402
from .hotkeys import HotkeyListener, HotkeyUnavailable       # noqa: E402
from . import logging_setup                                  # noqa: E402
from .network import AgentClient                             # noqa: E402
from .state import SessionState                              # noqa: E402
from .ui import ConsoleStatus, StatusWindow                  # noqa: E402

log = logging.getLogger("agent.main")


def build(args):
    """Wire the components together. Returns (session, dispatcher, client, backend)."""
    session = SessionState()
    backend = RecordingBackend() if args.input_backend == "mock" else PynputBackend()
    executor = InputExecutor(session, backend)

    holder: dict = {}

    def send(msg: dict) -> None:
        client = holder.get("client")
        if client:
            client.send_threadsafe(msg)

    dispatcher = Dispatcher(session, executor, send)
    client = AgentClient(
        url=args.server, session=session, dispatcher=dispatcher,
        screen=backend.screen_size(), heartbeat_s=args.heartbeat,
        allow_insecure=args.allow_insecure_ws,
    )
    holder["client"] = client
    return session, dispatcher, client, backend


def main(argv=None) -> int:
    args = parse_args(argv)
    level = "debug" if args.verbose else args.log_level
    log_path = logging_setup.setup(level)

    print("=" * 62)
    print(" Remote Control Agent - you started this program.")
    print(" While active, an operator can move your mouse and type.")
    print(" Press Ctrl+Alt+F at any time to end all control immediately.")
    if log_path:
        print(f" Log: {log_path}")
    print("=" * 62, flush=True)

    try:
        session, dispatcher, client, _backend = build(args)
    except Exception as exc:
        print(f"[agent] cannot start: {exc}", file=sys.stderr)
        return 2

    stopping = threading.Event()

    def stop(reason: str) -> None:
        dispatcher.stop(reason)
        stopping.set()
        # Give the stop frame a moment to flush, then tear the client down.
        threading.Timer(0.3, client.request_shutdown).start()

    # --- hotkeys: registered before any control is possible ------------------
    listener = None
    if not args.no_hotkeys:
        listener = HotkeyListener({
            "start": lambda: _safe_transition(session, dispatcher, State.ACTIVE, "local_hotkey"),
            "pause": lambda: _safe_transition(session, dispatcher, State.PAUSED, "local_hotkey"),
            "resume": lambda: _safe_transition(session, dispatcher, State.ACTIVE, "local_hotkey"),
            "force_stop": lambda: stop("local_hotkey"),
            "autotype_toggle": lambda: dispatcher.local_autotype_toggle(),
        })
        try:
            listener.start()
        except HotkeyUnavailable as exc:
            # No emergency stop means no session. We refuse to proceed.
            print(f"\n[agent] REFUSING TO START: {exc}\n"
                  f"[agent] The local emergency stop must work before any\n"
                  f"[agent] remote control is possible.\n", file=sys.stderr)
            return 3

    # Ignore SIGHUP if detaching or on POSIX so closing terminal won't kill agent process
    import signal
    if hasattr(signal, "SIGHUP") and (args.detach or args.no_ui or not sys.stdin.isatty()):
        try:
            signal.signal(signal.SIGHUP, signal.SIG_IGN)
        except Exception:
            pass

    # --- network thread ------------------------------------------------------
    def run_network() -> None:
        try:
            asyncio.run(client.run())
        except Exception:
            log.exception("network loop ended")
        finally:
            stopping.set()

    net = threading.Thread(target=run_network, name="network", daemon=True)
    net.start()

    # --- main thread: status indicator --------------------------------------
    exit_code = 0
    if args.no_ui:
        console = ConsoleStatus(session, quiet=args.quiet)
        try:
            while not stopping.is_set():
                console.render()
                time.sleep(0.5)
            console.render()
        except KeyboardInterrupt:
            stop("local_interrupt")
    else:
        try:
            window = StatusWindow(session, stop, stop_on_close=args.stop_on_close)
            root = window.build()

            def poll() -> None:
                if stopping.is_set():
                    window.close()
                    return
                if window.root:
                    root.after(300, poll)

            root.after(300, poll)
            root.mainloop()

            # If window was closed by user without stopping session, continue running in background
            if not stopping.is_set():
                console = ConsoleStatus(session, quiet=args.quiet)
                while not stopping.is_set():
                    console.render()
                    time.sleep(0.5)
        except Exception as exc:
            log.warning("no GUI available (%s); falling back to console status", exc)
            console = ConsoleStatus(session, quiet=args.quiet)
            try:
                while not stopping.is_set():
                    console.render()
                    time.sleep(0.5)
            except KeyboardInterrupt:
                stop("local_interrupt")

    dispatcher.shutdown()
    if listener:
        listener.stop()
    net.join(timeout=3)
    print("[agent] stopped. No remote control is possible now.", flush=True)
    return exit_code


def _safe_transition(session: SessionState, dispatcher: Dispatcher, dst: State, reason: str) -> None:
    """Hotkey path: no network I/O, never raises."""
    try:
        if session.transition(dst, reason):
            dispatcher.send(envelope(
                "state",
                {"state": session.state.value, "reason": reason,
                 "remainingMs": session.remaining_ms()},
                session.session_id,
            ))
    except Exception:
        log.warning("hotkey transition refused: %s -> %s", session.state.value, dst.value)


if __name__ == "__main__":
    raise SystemExit(main())
