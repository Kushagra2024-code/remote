# Remote Control & Auto-Typing Platform

A lightweight, consent-based remote assistance and auto-typing tool for small
private environments — classrooms, training labs, personal multi-machine setups.

An operator opens a web dashboard. The person at the target computer **starts a
small agent themselves** and reads out a six-character code. Once paired, the
operator can move the mouse, send keystrokes, and push blocks of text that the
agent types into whichever window currently has focus.

## What this deliberately is not

The agent has no stealth mode, no persistence, no auto-start, no shell access
and no file access. It shows a permanently visible status window, registers four
global hotkeys, and ends every session after ten hours. **Local control always
wins over remote control.** `Ctrl+Alt+F` ends everything in under 200 ms without
touching the network.

The agent's entire remote-reachable surface is an 11-entry dispatch table. It is
enforced in CI by `scripts/check_agent_surface.py`, which fails the build if a
shell, eval, dynamic import, file write or persistence mechanism appears.

---

## Quick start

### 1. Backend + dashboard

```bash
cp .env.example .env
docker compose up --build
```

The dashboard is then on <http://localhost:8080>.

For local development without Docker:

```bash
cd backend  && npm install && npm run dev     # http://localhost:3000
cd frontend && npm install && npm run dev     # http://localhost:5173
```

### 2. Agent, on the target machine

The agent is **not** containerised: it needs the host's real keyboard, mouse and
global hotkeys, which a container cannot reach without disabling the very OS
boundaries this project promises not to touch.

```bash
cd agent
python -m venv .venv && source .venv/bin/activate    # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python -m agent --server ws://localhost:3000/ws/agent
```

Running from source is the recommended route, because you can read exactly what
you are running. A single-file build is available for convenience:

```bash
pyinstaller --onefile --windowed --name remote-agent agent/__main__.py
```

The agent window shows a six-character pairing code. Enter it in the dashboard.

---

## Keyboard controls (target machine)

| Shortcut | Action |
|---|---|
| `Ctrl + Alt + S` | Start / resume control |
| `Ctrl + Alt + P` | Pause control |
| `Ctrl + Alt + R` | Resume control |
| `Ctrl + Alt + F` | **End the session immediately** |

The STOP button in the agent window and closing that window do exactly the same
thing as `Ctrl+Alt+F`.

---

## Running the tests

```bash
./scripts/run-all-tests.sh
```

This runs the backend unit suite (Vitest), the agent unit suite (pytest), the
end-to-end suite (a real backend process plus the real agent over real sockets),
the agent attack-surface gate, and both typecheckers.

The end-to-end suite runs the agent with `--input-backend mock`, which records
what *would* have been sent to the OS instead of executing it. That makes the
whole control path testable headlessly and in CI.

### What the tests cannot cover

Two things need a real desktop and must be checked manually:

- **Actual keyboard and mouse injection.** The executor logic is fully tested
  through the recording backend, but `PynputBackend` needs a desktop session.
- **Global hotkey registration.** Tests call `dispatcher.stop()` — the exact
  function the hotkey invokes — but never register an OS-level hook.

---

## Platform support

| Platform | Status |
|---|---|
| Windows 10/11 | Supported. A non-elevated agent cannot send input to elevated windows; this is a Windows security boundary and is not worked around. |
| Linux / X11 | Supported. |
| Linux / Wayland | **Not supported.** Wayland blocks global hotkeys and synthetic input by design. The agent detects this and refuses to start rather than running without a working emergency stop. |
| macOS | Best effort. Requires Accessibility and Input Monitoring permissions, which the user must grant explicitly. |

---

## Configuration

All settings are environment variables; see `.env.example`. The ones that matter:

| Variable | Default | Purpose |
|---|---|---|
| `MAX_SESSION_HOURS` | `10` | Hard session cap. Cannot be extended at runtime. |
| `MAX_CPS` | `80` | Typing speed ceiling. Above this, applications drop characters. |
| `MAX_TEXT_LENGTH` | `10000` | Auto-type block limit. |
| `ALLOWED_ORIGINS` | *(empty)* | WebSocket origin allowlist. **Set this in production.** |
| `PAIR_ATTEMPTS_PER_MINUTE` | `10` | Per-IP pairing-code guess limit. |

### Production notes

- Put the stack behind TLS. The agent refuses plain `ws://` to a non-localhost
  host unless `AGENT_ALLOW_INSECURE_WS=1` is set explicitly.
- Set `ALLOWED_ORIGINS` to your dashboard's origin.
- Keep `proxy_read_timeout 3600s` in the nginx config. Its 60-second default
  silently kills idle control sessions — the single most common deployment bug
  in WebSocket projects.

---

## Repository layout

```
backend/    Node.js + TypeScript relay: sessions, validation, rate limits
frontend/   React + TypeScript dashboard (Vite, Tailwind)
agent/      Python target agent: input, hotkeys, status window, auto-type
shared/     The protocol contract, mirrored in TypeScript and Python
docker/     nginx config for production
scripts/    Test runner and the agent attack-surface gate
tests/      End-to-end suite
```

The three components share one protocol that changes together, which is why this
is a monorepo: a protocol change should be a single reviewable commit.

---

## Security model in one paragraph

Threats actually modelled: a stranger guessing a pairing code (1.07 billion
combinations, single-use, 10-minute expiry, rate-limited); a network eavesdropper
(TLS); a malformed or hostile message (schema validation on both sides, closed
action and key enums, three strikes and the socket closes); cross-session control
(session ID checked against the socket binding on both backend and agent); a
forgotten session (three independent 10-hour enforcers, auto-pause on operator
detach). Deliberately **not** modelled: a malicious operator who has been granted
control. The tool grants input control — that is the feature. Safety comes from
visibility and instant revocability, not from restricting what the operator can
click.

There is no authentication system, and that is a design decision, not an
oversight. Pairing codes plus ephemeral session tokens cover the actual threats
at a fraction of the complexity.
