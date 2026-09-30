# Target Agent

Run this on the computer that will be controlled. You start it yourself; it
never installs itself, never starts automatically, and stops completely when
you close it.

## Install and run

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python -m agent --server wss://your-server/ws/agent
```

A window appears showing a six-character pairing code. Read it out to the
operator. The window stays visible for the whole session and turns red whenever
remote control is active.

## Stopping

Any of these ends the session immediately:

- `Ctrl + Alt + F`
- The STOP button in the agent window
- Closing the agent window
- Quitting the process

## Useful flags

| Flag | Purpose |
|---|---|
| `--server URL` | Backend WebSocket URL |
| `--input-backend mock` | Record input instead of executing it (testing) |
| `--no-ui` | Console status instead of a window |
| `--no-hotkeys` | Skip hotkey registration (testing only) |
| `--verbose` | Debug logging. May include sensitive content; do not use in real sessions. |

## Logs

Written to `~/.remote-agent/agent.log`, rotating at 5 MB × 3 files. Text that
was auto-typed is **never** logged — only its length. Tokens are never logged.

## Wayland

Wayland blocks global hotkeys and synthetic input by design. The agent detects
this and refuses to start, rather than running without a working emergency stop.
Log in to an X11/Xorg session instead.
