from __future__ import annotations
import argparse
import os


def parse_args(argv=None):
    p = argparse.ArgumentParser(
        prog="remote-agent",
        description="Consent-based remote control agent. You launched this; "
                    "close the window or press Ctrl+Alt+F to end all control.",
    )
    p.add_argument("--server", default=os.environ.get("AGENT_SERVER_URL", "ws://localhost:3000/ws/agent"),
                   help="backend WebSocket URL (wss:// in production)")
    p.add_argument("--input-backend", choices=["pynput", "mock"],
                   default=os.environ.get("AGENT_INPUT_BACKEND", "pynput"),
                   help="'mock' records input instead of executing it (testing only)")
    p.add_argument("--no-ui", action="store_true", help="run headless (no GUI popup window)")
    p.add_argument("--quiet", "-q", action="store_true", help="suppress continuous console log printing")
    p.add_argument("--detach", "-d", action="store_true", help="detach from terminal (ignore SIGHUP)")
    p.add_argument("--keep-running-on-close", dest="stop_on_close", action="store_false",
                   default=True,
                   help="keep agent running in background when popup window is closed (default: stop session on close)")
    p.add_argument("--stop-on-close", dest="stop_on_close", action="store_true",
                   help="stop control session when popup window is closed (default)")
    p.add_argument("--no-hotkeys", action="store_true", help="skip global hotkey registration (testing only)")
    p.add_argument("--heartbeat", type=float, default=float(os.environ.get("AGENT_HEARTBEAT_S", "15")))
    p.add_argument("--log-level", default=os.environ.get("AGENT_LOG_LEVEL", "info"))
    p.add_argument("--allow-insecure-ws", action="store_true",
                   default=os.environ.get("AGENT_ALLOW_INSECURE_WS", "0") == "1")
    p.add_argument("--verbose", action="store_true",
                   help="DEBUG logging. May include sensitive content; do not use in real sessions.")
    return p.parse_args(argv)
