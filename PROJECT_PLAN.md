# Lightweight Remote Control & Auto-Typing Web Platform

**Project Plan — 4-Year B.Tech (Computer Science) Academic Project**

Document version: 1.0
Status: Planning / Design baseline
Target reader: a developer who will implement this directly from this document.

---

## Table of Contents

1. [Abstract](#1-abstract)
2. [Problem Statement](#2-problem-statement)
3. [Objectives](#3-objectives)
4. [Scope](#4-scope)
5. [Functional Requirements](#5-functional-requirements)
6. [Non-Functional Requirements](#6-non-functional-requirements)
7. [System Architecture](#7-system-architecture)
8. [Architecture Diagram](#8-architecture-diagram)
9. [Component Descriptions](#9-component-descriptions)
10. [Technology Stack](#10-technology-stack)
11. [Communication Protocol](#11-communication-protocol)
12. [Session State Machine](#12-session-state-machine)
13. [REST API Specification](#13-rest-api-specification)
14. [WebSocket Events](#14-websocket-events)
15. [Target Agent Design](#15-target-agent-design)
16. [Auto-Typing Design](#16-auto-typing-design)
17. [Keyboard Shortcut Design](#17-keyboard-shortcut-design)
18. [Screen-Sharing Evaluation](#18-screen-sharing-evaluation)
19. [Security Model](#19-security-model)
20. [Error Handling](#20-error-handling)
21. [Logging](#21-logging)
22. [Docker Architecture](#22-docker-architecture)
23. [Repository Structure](#23-repository-structure)
24. [Testing Strategy](#24-testing-strategy)
25. [Performance Benchmarks & Metrics](#25-performance-benchmarks--metrics)
26. [Scalability Plan](#26-scalability-plan)
27. [4-Year Roadmap](#27-4-year-roadmap)
28. [Academic Deliverables](#28-academic-deliverables)
29. [Future Scope](#29-future-scope)
30. [Risks and Limitations](#30-risks-and-limitations)
31. [Definition of Done — V1](#31-definition-of-done--v1)
32. [Step-by-Step Implementation Order](#32-step-by-step-implementation-order)
33. [Appendix: Design Principles](#33-appendix-design-principles)

---

## 1. Abstract

This project builds a **lightweight, consent-based remote assistance and auto-typing platform** for small private environments such as classrooms, training labs, and personal multi-machine setups.

An operator opens a web dashboard in a browser. A person sitting at a target computer **explicitly launches a small agent program**. The agent displays a short pairing code, which the operator enters in the dashboard. Once paired, the operator can send a restricted set of input events — mouse movement, clicks, scroll, key presses, and block text typing — to the target machine.

The system's defining feature is an **Auto Type panel**: the operator types or pastes text into the dashboard, and the agent reproduces it as keystrokes into whatever application currently holds keyboard focus on the target machine, at a configurable speed, with start/pause/resume/stop control.

The design is deliberately constrained. There is no stealth mode, no persistence, no arbitrary shell execution, and no file access. The agent shows a permanently visible status indicator while control is active, registers four global hotkeys for local control, and hard-terminates every session after ten hours. **Local control always wins over remote control.**

The stack is React + TypeScript on the frontend, Node.js + TypeScript + Express + `ws` on the backend, and Python on the agent. Session state is held in memory; no database is required for V1. Frontend and backend deploy via Docker Compose; the agent is installed separately on the host because it needs native input access.

---

## 2. Problem Statement

Existing remote-control software (TeamViewer, AnyDesk, VNC, RustDesk) is powerful but heavy for three specific situations:

1. **Repetitive text entry across many machines.** An instructor configuring 30 lab machines, or dictating a long command/config block to trainees, has no simple way to push identical text into an arbitrary focused application on each machine. Full remote-desktop sessions are overkill and must be done one machine at a time.
2. **Trust and visibility.** Commercial tools are closed source. A user at the target machine cannot verify what the remote side can and cannot do. Many tools can be configured for unattended, invisible access.
3. **Learning value.** These tools are not readable by a student. Their protocols, codecs, and session logic are not a usable teaching artifact.

There is therefore room for a **small, readable, auditable, consent-first remote input tool** with a first-class bulk-typing feature, simple enough that a single student can implement, explain, measure, and defend it, and small enough to run on a low-cost VPS.

**The problem to solve:** design and build a web-controlled remote input platform for fewer than 100 simultaneous target machines that is (a) auditable in a few thousand lines of code, (b) impossible to run without the target user's visible, ongoing consent, (c) capable of reliable auto-typing into a focused application, and (d) deployable by one command.

---

## 3. Objectives

| # | Objective | Success criterion |
|---|---|---|
| O1 | Build a browser dashboard that pairs with a target machine via a short code | Pairing completes in under 10 seconds |
| O2 | Build a lightweight cross-platform agent with native input control | Agent binary/script runs on Windows and Linux; < 80 MB RSS idle |
| O3 | Define a minimal, versioned WebSocket protocol | Complete protocol fits in one table; every message acknowledged or explicitly fire-and-forget |
| O4 | Implement reliable auto-typing with speed control | 500-character block typed accurately at 3 configurable speeds |
| O5 | Guarantee target-side control priority | `Ctrl+Alt+F` terminates control in < 200 ms under all tested conditions |
| O6 | Enforce hard session limits | 100% of sessions terminate at or before 10 hours |
| O7 | Keep the architecture single-process and stateless-ish | No database, no message broker, no microservices in V1 |
| O8 | Support 100 concurrent agents on a modest VPS | 2 vCPU / 2 GB RAM sustains 100 agents + 100 operators |
| O9 | Provide one-command Docker deployment | `docker compose up` yields a working system |
| O10 | Produce measurable performance data | Latency, CPU, RAM, bandwidth, reconnection time all measured and reported |

---

## 4. Scope

### 4.1 In scope

- Web dashboard (single-page React app).
- Backend relay server (Express + WebSocket).
- Target agent (Python) with native keyboard/mouse control.
- Pairing-code based session establishment.
- Remote input: mouse move, left/right/middle click, double click, scroll, key press/release, text typing.
- Auto Type panel with start / pause / resume / stop, speed, and inter-character delay.
- Four global hotkeys on the target machine.
- Visible session indicator on the target machine.
- 10-hour hard session cap with countdown on both ends.
- Heartbeat, reconnection, command acknowledgement.
- Docker Compose deployment (dev + prod).
- Lightweight structured logging.
- Optional Phase 2: low-frame-rate screen preview.

### 4.2 Explicitly out of scope

| Excluded | Reason |
|---|---|
| User accounts, passwords, roles | Constraint: no authentication system. Session tokens replace it. |
| Payments, billing, tenancy | Not an objective. |
| Arbitrary shell/command execution | Hard security boundary. The agent has no code path that executes shell commands. |
| File transfer, file browsing, clipboard read | Hard security boundary in V1. Listed under Future Scope. |
| Background service / auto-start / persistence | Constraint: agent must be explicitly launched every time. |
| Invisible or minimised-to-nothing operation | Constraint: status must always be visible. |
| Any antivirus, UAC, or OS-security bypass | Non-negotiable. The agent runs as a normal user process with normal permissions. |
| Microservices, Kubernetes, message brokers | Over-engineering for < 100 agents. |
| Audio, video call, chat | Not an objective. |
| Mobile agent (Android/iOS target) | OS input APIs are restricted; out of scope. |

### 4.3 Assumptions

- Operator and target are on networks that permit outbound HTTPS/WSS to the backend.
- The target user is physically present and cooperating.
- Deployment is to a single VPS or a machine on the local network.
- Fewer than 100 agents connect at once.

---

## 5. Functional Requirements

### 5.1 Web Dashboard

| ID | Requirement | Priority |
|---|---|---|
| FR-D1 | Display a pairing-code input field to attach to an agent session | Must |
| FR-D2 | Display connection status: `Disconnected / Connecting / Ready / Active / Paused / Stopped / Expired` | Must |
| FR-D3 | Display target machine info: hostname, OS, screen resolution, agent version | Must |
| FR-D4 | Provide Start and Stop controls for the control session | Must |
| FR-D5 | Provide Pause and Resume controls | Must |
| FR-D6 | Show elapsed session timer (HH:MM:SS) | Must |
| FR-D7 | Show remaining time until the 10-hour cap | Must |
| FR-D8 | Provide an Auto Type panel: multi-line textarea, speed selector, delay input, Start/Pause/Resume/Stop buttons, progress indicator | Must |
| FR-D9 | Show connection health: last heartbeat age and round-trip latency in ms | Must |
| FR-D10 | Show a live event log of the last ~50 events | Should |
| FR-D11 | Capture mouse and keyboard input over a control surface and forward it to the agent | Must |
| FR-D12 | Display a warning banner when the session is paused or stopped by the target | Must |
| FR-D13 | Manage multiple agent sessions from one dashboard (list + switch) | Could (Year 3) |
| FR-D14 | Display a low-frame-rate screen preview | Could (Year 3) |

### 5.2 Target Agent

| ID | Requirement | Priority |
|---|---|---|
| FR-A1 | Start only when explicitly launched by the user | Must |
| FR-A2 | Connect to the backend over WebSocket and register a session | Must |
| FR-A3 | Display a human-readable pairing code in its window and console | Must |
| FR-A4 | Show an always-visible status window indicating current state | Must |
| FR-A5 | Execute only whitelisted input commands, and only while state is `ACTIVE` | Must |
| FR-A6 | Register four global hotkeys: `Ctrl+Alt+S/P/R/F` | Must |
| FR-A7 | Terminate control and close the session within 200 ms of `Ctrl+Alt+F` | Must |
| FR-A8 | Buffer nothing across a pause — queued input is discarded, not replayed | Must |
| FR-A9 | Send a heartbeat every 15 seconds and respond to pings | Must |
| FR-A10 | Self-terminate the session at 10 hours from session creation even if the backend is unreachable | Must |
| FR-A11 | Reconnect automatically with exponential backoff, preserving the session ID within a grace window | Must |
| FR-A12 | Write a local log file of session events | Should |
| FR-A13 | Capture and send downscaled screenshots when requested | Could (Year 3) |

### 5.3 Backend

| ID | Requirement | Priority |
|---|---|---|
| FR-B1 | Accept agent WebSocket connections and create sessions | Must |
| FR-B2 | Issue a session ID, a pairing code, an agent token, and an operator token | Must |
| FR-B3 | Accept an operator WebSocket connection after successful pairing | Must |
| FR-B4 | Relay validated commands from operator to agent and events from agent to operator | Must |
| FR-B5 | Validate every message against a schema and reject malformed ones | Must |
| FR-B6 | Enforce the 10-hour cap and expire sessions server-side | Must |
| FR-B7 | Rate-limit commands per session | Must |
| FR-B8 | Maintain an in-memory session registry with a TTL sweeper | Must |
| FR-B9 | Expose a `/health` endpoint | Must |
| FR-B10 | Broadcast state changes to both parties | Must |
| FR-B11 | Reject a second operator attempting to attach to an occupied session | Must |

---

## 6. Non-Functional Requirements

| ID | Category | Requirement | Target |
|---|---|---|---|
| NFR-1 | Latency | Operator action → agent execution, same LAN | p95 < 60 ms |
| NFR-2 | Latency | Same, over internet (single region) | p95 < 200 ms |
| NFR-3 | Throughput | Mouse-move events | ≤ 30/s per session (throttled client-side) |
| NFR-4 | Capacity | Concurrent agents | 100 on 2 vCPU / 2 GB RAM |
| NFR-5 | Resource | Agent idle CPU | < 1% average |
| NFR-6 | Resource | Agent RSS | < 80 MB |
| NFR-7 | Resource | Backend RSS at 100 agents | < 350 MB |
| NFR-8 | Reliability | Automatic reconnection after network drop | < 10 s to restored session |
| NFR-9 | Safety | Emergency stop response time | < 200 ms, local, no network dependency |
| NFR-10 | Security | All production traffic | TLS 1.2+ (HTTPS/WSS) |
| NFR-11 | Portability | Agent OS support | Windows 10+, Ubuntu 22.04+ (X11); macOS best-effort |
| NFR-12 | Deployability | Full stack startup | One `docker compose up` command |
| NFR-13 | Maintainability | Total source, excluding tests and config | < 6,000 lines |
| NFR-14 | Usability | Time from agent launch to active control | < 30 s for a first-time user |
| NFR-15 | Observability | Every state transition | Logged with session ID and timestamp |

---

## 7. System Architecture

The system has **three participants and one server process**.

```
Operator's browser  <--WSS-->  Backend relay  <--WSS-->  Target agent  ---> OS input APIs
```

### 7.1 Architectural style

**Star topology with a central relay.** The browser never talks to the agent directly. Every message passes through the backend, which validates it, checks session state, applies rate limits, and forwards it.

### 7.2 Why a relay rather than peer-to-peer

| Aspect | Relay (chosen) | P2P / WebRTC data channel |
|---|---|---|
| NAT traversal | Not needed — both sides dial out | Needs STUN, often TURN |
| Implementation cost | Low | High (ICE, SDP, signalling still required) |
| Central validation | Natural — one enforcement point | Impossible; agent must self-police |
| Central session cap enforcement | Trivial | Hard |
| Latency | One extra hop (typically +10–40 ms) | Lower |
| Bandwidth cost | Server pays for all traffic | Server pays almost nothing |

For input events (tens of bytes, tens per second) the relay's bandwidth cost is negligible and its validation benefit is decisive. If screen streaming is added in Year 3, WebRTC becomes worth reconsidering *for the video path only*, keeping control on the relay.

### 7.3 Why one backend process

For < 100 agents, a single Node.js process holds ~200 WebSocket connections and relays a few hundred small messages per second. That is far below what one event loop handles. Splitting it into services would add network hops, serialisation, service discovery, and failure modes, while solving no real problem. **The backend is one process, one container.**

### 7.4 State location

All session state lives in a single `Map<sessionId, Session>` in backend memory. Consequences, accepted deliberately:

- Backend restart drops all sessions. Agents reconnect and create new sessions; operators re-pair. This is acceptable for a training tool.
- Horizontal scaling would require sticky routing or shared state. Not needed below 100 agents (see §26).

---

## 8. Architecture Diagram

```mermaid
flowchart TD
    subgraph Operator["Operator Side"]
        B["Browser Dashboard<br/>React + TypeScript + Vite"]
        B1["Control Surface<br/>mouse/keyboard capture"]
        B2["Auto Type Panel"]
        B3["Status & Timer UI"]
        B --- B1
        B --- B2
        B --- B3
    end

    subgraph Server["Backend Server (single Node.js process)"]
        N["Nginx<br/>TLS termination + static files"]
        E["Express HTTP API<br/>/health /api/session /api/pair"]
        W["WebSocket Server (ws)<br/>/ws/agent  /ws/operator"]
        SM["Session Manager<br/>in-memory Map"]
        V["Message Validator<br/>zod schemas"]
        R["Rate Limiter"]
        T["Expiry Sweeper<br/>10-hour cap"]
        L["Logger (pino)"]
        N --> E
        N --> W
        W --> V --> R --> SM
        E --> SM
        T --> SM
        SM --> L
    end

    subgraph Target["Target Computer"]
        A["Target Agent (Python)"]
        A1["WebSocket Client<br/>reconnect + heartbeat"]
        A2["Session Manager<br/>state machine + 10h timer"]
        A3["Global Hotkey Listener<br/>Ctrl+Alt+S/P/R/F"]
        A4["Command Dispatcher<br/>whitelist only"]
        A5["Input Executor<br/>pynput"]
        A6["Auto-Type Engine<br/>speed + pause"]
        A7["Status Window (Tk)<br/>always visible"]
        A8["Local Log File"]
        A --- A1
        A --- A2
        A --- A3
        A --- A4
        A4 --> A5
        A4 --> A6
        A6 --> A5
        A --- A7
        A --- A8
    end

    B -->|"HTTPS + WSS"| N
    A1 -->|"WSS (outbound only)"| N
    A5 -->|"OS input APIs"| OS["Operating System<br/>keyboard & mouse"]
    A3 -.->|"overrides remote commands"| A2
```

### 8.1 Control-flow sequence

```mermaid
sequenceDiagram
    participant U as Target User
    participant A as Agent
    participant S as Backend
    participant O as Operator Browser

    U->>A: launches agent manually
    A->>S: WS connect /ws/agent
    A->>S: agent_hello {hostname, os, screen}
    S->>S: create session, generate pairingCode + tokens
    S-->>A: session_created {sessionId, pairingCode, agentToken, expiresAt}
    A->>U: shows pairing code in status window
    U->>O: shares code out-of-band
    O->>S: POST /api/pair {code}
    S-->>O: {sessionId, operatorToken, expiresAt}
    O->>S: WS connect /ws/operator?token=...
    S-->>O: state {state:"READY", target:{...}}
    S-->>A: operator_attached
    O->>S: control_start
    S-->>A: control_start
    A->>A: state = ACTIVE, indicator turns red
    A-->>S: ack + state {ACTIVE}
    S-->>O: state {ACTIVE}
    loop while ACTIVE
        O->>S: input / auto_type
        S->>S: validate + rate-limit
        S->>A: forward
        A->>A: execute via pynput
        A-->>S: ack
        S-->>O: ack
    end
    U->>A: presses Ctrl+Alt+F
    A->>A: state = STOPPED, input executor disabled
    A-->>S: state {STOPPED, reason:"local_hotkey"}
    S-->>O: state {STOPPED} + session closed
```

---

## 9. Component Descriptions

### 9.1 Browser Dashboard

A single-page React application. Responsibilities:

- **Pairing view** — a code entry field; calls `POST /api/pair`; on success stores the operator token in `sessionStorage` (not `localStorage`, so it dies with the tab) and opens the operator WebSocket.
- **Control surface** — a `<div>` that captures `mousemove`, `mousedown`, `mouseup`, `wheel`, `keydown`, `keyup`. Coordinates are normalised to `0.0–1.0` of the surface so the agent can map them to its own resolution independently. Mouse moves are throttled to 30 Hz with `requestAnimationFrame` coalescing.
- **Auto Type panel** — textarea (max 10,000 chars, enforced client- and server-side), speed preset (Slow 5 cps / Normal 20 cps / Fast 60 cps), optional extra per-character delay in ms, and four buttons.
- **Status/telemetry** — elapsed timer, remaining timer, last-heartbeat age, measured RTT from `ping`/`pong`, current state badge.
- **Event log** — a bounded ring buffer of the last 50 protocol events for debugging and demo purposes.

The dashboard holds no business logic beyond input capture and display. All authority lives on the backend and agent.

### 9.2 Nginx (optional but recommended in production)

Terminates TLS, serves the built static frontend, and reverse-proxies `/api` and `/ws` to the backend container. Also sets `proxy_read_timeout 3600s` so idle WebSockets are not killed. In development it is omitted; Vite's dev server proxies directly to the backend.

### 9.3 Backend — Express HTTP API

Handles four things only: health, pairing, session lookup, and session deletion. Everything time-sensitive happens over WebSocket.

### 9.4 Backend — WebSocket Server

Two upgrade paths:

- `/ws/agent` — an agent connects with no token initially and sends `agent_hello`; the server creates the session. On reconnect, the agent supplies `sessionId` + `agentToken` to resume.
- `/ws/operator?sessionId=...&token=...` — requires a valid operator token obtained from `POST /api/pair`.

The server holds `session.agentSocket` and `session.operatorSocket`. Relaying is a simple typed switch on `message.type`.

### 9.5 Backend — Session Manager

Owns the `Map<sessionId, Session>`:

```ts
interface Session {
  id: string;                 // uuid v4
  pairingCode: string;        // 6 chars, Crockford base32, single-use
  agentToken: string;         // 32 bytes hex
  operatorToken: string | null;
  state: SessionState;        // IDLE|CONNECTING|READY|ACTIVE|PAUSED|STOPPED|EXPIRED
  createdAt: number;
  expiresAt: number;          // createdAt + 10h
  lastAgentHeartbeat: number;
  lastOperatorHeartbeat: number;
  target: { hostname: string; os: string; screen: {w:number;h:number}; agentVersion: string };
  agentSocket: WebSocket | null;
  operatorSocket: WebSocket | null;
  seenRequestIds: Set<string>; // bounded to 500, for idempotency
  commandBudget: TokenBucket;
}
```

It exposes `create`, `get`, `attachOperator`, `transition`, `destroy`, and a `sweep()` called every 10 seconds that expires timed-out and over-age sessions.

### 9.6 Backend — Message Validator

A `zod` schema per message type. Any message failing validation is answered with an `error` frame and logged; three consecutive invalid messages close the socket. This is the single most important defensive layer: the agent trusts only what the backend forwards, and the backend forwards only what parses.

### 9.7 Backend — Rate Limiter

A token bucket per session:

| Message class | Rate | Burst |
|---|---|---|
| `input.mouse_move` | 40/s | 60 |
| `input.*` (other) | 25/s | 40 |
| `auto_type` | 1 per 2 s | 3 |
| Control (`start/pause/resume/stop`) | 5/s | 10 |
| Heartbeat | 1 per 10 s | 3 |

Exceeding a bucket drops the message and returns `error {code:"RATE_LIMITED"}`. Mouse moves are dropped silently to avoid feedback storms.

### 9.8 Target Agent

Six cooperating parts in one process (detailed in §15):

| Part | Responsibility |
|---|---|
| WebSocket client | Connect, heartbeat, reconnect with backoff |
| Session manager | Holds the state machine, the 10-hour deadline, and the authoritative `is_active` flag |
| Hotkey listener | OS-level global hotkeys, runs on its own thread, never blocked by network I/O |
| Command dispatcher | Maps message types to handlers; refuses anything not whitelisted |
| Input executor | The only code that touches `pynput`; checks `is_active` before every single action |
| Status window | Tkinter window, always-on-top, colour-coded, with a large STOP button |

---

## 10. Technology Stack

### 10.1 Selected stack

| Layer | Choice | Version target |
|---|---|---|
| Frontend framework | React | 18.x |
| Language | TypeScript | 5.x |
| Build tool | Vite | 5.x |
| Styling | Tailwind CSS | 3.x |
| Frontend WS | Native `WebSocket` API | — |
| Backend runtime | Node.js | 20 LTS |
| Backend language | TypeScript | 5.x |
| HTTP framework | Express | 4.x |
| WebSocket library | `ws` | 8.x |
| Validation | `zod` | 3.x |
| Logging | `pino` + `pino-pretty` | 9.x |
| Agent language | **Python** | 3.11+ |
| Agent input control | `pynput` | 1.7.x |
| Agent WS client | `websockets` | 12.x |
| Agent UI | `tkinter` (stdlib) | — |
| Agent packaging | `PyInstaller` | 6.x |
| Container | Docker + Docker Compose | — |
| Reverse proxy | Nginx (prod only) | 1.25 |
| Testing (TS) | Vitest | 1.x |
| Testing (Python) | pytest | 8.x |
| Database | **None in V1** | — |

### 10.2 Agent language: why Python

This is the most consequential technical choice in the project. Full comparison:

| Criterion | **Python** | Node.js | Go | Rust |
|---|---|---|---|---|
| Native input control library | `pynput` — mature, cross-platform, one API for keyboard + mouse | `robotjs` (unmaintained, native build pain), `nut.js` (better, but heavier) | `robotgo` — works but needs cgo + C toolchain per platform | `enigo` — good, but ecosystem is thinner |
| Global hotkeys | `pynput.keyboard.GlobalHotKeys` — built in, ~5 lines | Needs `iohook`/`uiohook-napi`, fragile native builds | `robotgo` hook, cgo-dependent | `rdev` / `global-hotkey`, workable |
| Screen capture (Phase 2) | `mss` — very fast, pure ctypes | `screenshot-desktop` (shells out) | `kbinani/screenshot` | `scrap`/`xcap` |
| GUI status window | `tkinter` in stdlib — zero extra deps | Electron (100 MB+) or nothing | needs `fyne`/`walk` | needs `egui`/`tauri` |
| Lines of code for this agent | ~600 | ~700 | ~900 | ~1,200 |
| Single-file distributable | PyInstaller, ~35 MB | pkg/nexe, ~45 MB | `go build`, ~8 MB ✅ | `cargo build`, ~4 MB ✅ |
| Idle RAM | 45–70 MB | 50–80 MB | 12–20 MB ✅ | 5–12 MB ✅ |
| Build toolchain complexity | Lowest ✅ | Medium | Medium (cgo) | Highest |
| Student debuggability | Highest ✅ | High | Medium | Low |
| Concurrency model fit | `asyncio` + threads — adequate | `async` native — good | goroutines — excellent | `tokio` — excellent |

**Decision: Python.**

Reasoning for a 4-year academic project:

1. **`pynput` solves three problems with one dependency** — keyboard control, mouse control, and global hotkeys. In every other language these are two or three separate, less-mature libraries. Since input control *is* the project, the quality of this library outweighs runtime performance.
2. **`tkinter` gives a free, dependency-free always-visible status window.** The visible-indicator requirement is a hard constraint, and this makes it trivial.
3. **The agent is I/O-bound, not CPU-bound.** It waits on a socket and issues occasional syscalls. Python's slowness is irrelevant; the bottleneck is network latency and the OS input queue. The 10 ms inter-keystroke delay in auto-typing dwarfs any interpreter overhead.
4. **Iteration speed matters more than binary size over four years.** Editing a `.py` file and re-running beats a compile cycle when you are experimenting weekly.

**Accepted trade-offs:**

- **RAM**: 45–70 MB vs Go's 15 MB. Irrelevant on any machine running a browser.
- **Distribution**: PyInstaller produces a ~35 MB single file and occasionally trips heuristic antivirus scanners. Mitigation: document running from source (`pip install -r requirements.txt && python -m agent`) as the primary path; treat the bundled executable as a convenience. Never attempt to evade scanners — if a scanner flags it, the correct response is to whitelist it explicitly with the user's knowledge, which is consistent with the project's consent-first design.
- **Performance ceiling**: if screen streaming in Year 3 proves too slow in Python, the capture-and-encode path alone can be moved to a small Go or Rust helper while the control agent stays in Python. This is a documented Year 4 research option, and a good comparison chapter for the final report.

### 10.3 Database: not required for V1

**Decision: no database.** Justification:

| Question | Answer |
|---|---|
| Does any data need to survive a backend restart? | No. Sessions are ephemeral by design and capped at 10 hours. After a restart, agents re-register and operators re-pair. |
| Are there user accounts to store? | No — authentication is explicitly out of scope. |
| Is there reporting or history to query? | Not in V1. Logs go to stdout/files. |
| Is state shared across processes? | No — one backend process. |
| Is the working set large? | 100 sessions × ~2 KB ≈ 200 KB. Trivially in-memory. |

Adding Postgres or Mongo would introduce a container, a connection pool, a schema, migrations, and a failure mode — in exchange for nothing V1 needs. That is textbook over-engineering.

**When a database would become justified** (document this reasoning in the report):

1. **Audit logging** (Year 3/4) — "who controlled which machine, when, for how long" must survive restarts. → **SQLite** file, via `better-sqlite3`. One file, no container, no server.
2. **Multiple backend instances** (> 200 agents) — shared session state needed. → **Redis** for session registry and pub/sub between instances.
3. **Named persistent agents** — remembering machines across sessions by a stable agent ID. → SQLite.

The V1 rule: **in-memory first; SQLite when persistence is genuinely needed; Redis only if the process count exceeds one.**

---

## 11. Communication Protocol

### 11.1 Why WebSocket

| Requirement | WebSocket | HTTP polling | SSE | Long-polling |
|---|---|---|---|---|
| Server → agent push (commands) | Native ✅ | Needs polling (latency = interval) | Native, but one-way | Awkward |
| Agent → server push (acks, status) | Native ✅ | Separate POST per event | Requires separate channel | Separate POST |
| Per-message overhead | 2–6 bytes framing ✅ | ~500–800 bytes of headers | ~10 bytes | High |
| Latency for a 20-byte mouse event | ~1 RTT ✅ | ≥ poll interval | ~1 RTT | ~1 RTT |
| Connection liveness detection | Built-in ping/pong ✅ | None | Reconnect only | Timeout-based |
| Suitability for 30 msg/s bidirectional | Excellent ✅ | Unusable | Half-solution | Poor |

Mouse movement at 30 events/second over HTTP POST would mean 30 requests/second/agent, each with full headers — roughly 20 KB/s of pure overhead per agent, 2 MB/s at 100 agents, for 600 bytes/s of payload. WebSocket reduces that to about 700 bytes/s of real traffic.

**WebSocket is used for everything that is per-session and time-sensitive. REST is used only for setup and health.**

### 11.2 Message envelope

Every frame is JSON with a common envelope:

```json
{
  "v": 1,
  "type": "auto_type",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "requestId": "req_01H9Z4K2M",
  "ts": "2026-03-14T09:21:33.482Z",
  "payload": { }
}
```

| Field | Type | Required | Notes |
|---|---|---|---|
| `v` | int | yes | Protocol version. Mismatch → `error {code:"VERSION_MISMATCH"}` and close. |
| `type` | string | yes | Must be in the type whitelist. |
| `sessionId` | uuid | yes, except `agent_hello` | Must match the socket's bound session. |
| `requestId` | string | on commands | Used for acks and duplicate suppression. |
| `ts` | ISO-8601 | yes | Used for latency measurement and log correlation. |
| `payload` | object | type-dependent | Validated by a per-type zod schema. |

**Hard limits:** frame ≤ 64 KB (except `screen_frame`, ≤ 512 KB); `auto_type.text` ≤ 10,000 characters; `input.key` `key` field must be in a fixed enum.

### 11.3 Example messages

**Session creation (agent → server):**

```json
{
  "v": 1,
  "type": "agent_hello",
  "ts": "2026-03-14T09:20:00.000Z",
  "payload": {
    "agentVersion": "1.0.0",
    "hostname": "lab-pc-14",
    "os": "Windows 11 22H2",
    "screen": { "width": 1920, "height": 1080 },
    "capabilities": ["mouse", "keyboard", "auto_type"]
  }
}
```

**Session created (server → agent):**

```json
{
  "v": 1,
  "type": "session_created",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "ts": "2026-03-14T09:20:00.120Z",
  "payload": {
    "pairingCode": "K7M2QX",
    "agentToken": "9a3f...c21e",
    "createdAt": "2026-03-14T09:20:00.100Z",
    "expiresAt": "2026-03-14T19:20:00.100Z",
    "heartbeatIntervalMs": 15000
  }
}
```

**Session start / control activation (operator → server → agent):**

```json
{
  "v": 1,
  "type": "session_start",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "requestId": "req_a1",
  "ts": "2026-03-14T09:21:05.000Z",
  "payload": {}
}
```

**Auto-type request (operator → server → agent):**

```json
{
  "v": 1,
  "type": "auto_type",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "requestId": "req_7c2",
  "ts": "2026-03-14T09:22:10.900Z",
  "payload": {
    "text": "Hello, welcome to today's training session.",
    "charsPerSecond": 20,
    "extraDelayMs": 0,
    "startIndex": 0
  }
}
```

**Mouse input (operator → server → agent):**

```json
{
  "v": 1,
  "type": "input",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "requestId": "req_7c3",
  "ts": "2026-03-14T09:22:11.010Z",
  "payload": {
    "action": "mouse_move",
    "x": 0.4312,
    "y": 0.7189
  }
}
```

**Acknowledgement (agent → server → operator):**

```json
{
  "v": 1,
  "type": "ack",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "requestId": "req_7c2",
  "ts": "2026-03-14T09:22:10.955Z",
  "payload": {
    "ok": true,
    "executedAt": "2026-03-14T09:22:10.950Z"
  }
}
```

**Negative acknowledgement:**

```json
{
  "v": 1,
  "type": "ack",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "requestId": "req_7c4",
  "ts": "2026-03-14T09:22:12.000Z",
  "payload": {
    "ok": false,
    "code": "NOT_ACTIVE",
    "message": "Session is PAUSED; input rejected."
  }
}
```

**Auto-type progress (agent → server → operator), sent every 250 ms while typing:**

```json
{
  "v": 1,
  "type": "auto_type_progress",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "requestId": "req_7c2",
  "ts": "2026-03-14T09:22:11.200Z",
  "payload": {
    "typed": 240,
    "total": 1024,
    "status": "typing"
  }
}
```

**State change (agent → server → operator):**

```json
{
  "v": 1,
  "type": "state",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "ts": "2026-03-14T09:40:02.000Z",
  "payload": {
    "state": "STOPPED",
    "reason": "local_hotkey",
    "remainingMs": 0
  }
}
```

**Heartbeat (both directions):**

```json
{
  "v": 1,
  "type": "heartbeat",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "ts": "2026-03-14T09:22:25.000Z",
  "payload": { "remainingMs": 35_505_000 }
}
```

**Error (server → either side):**

```json
{
  "v": 1,
  "type": "error",
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "requestId": "req_7c9",
  "ts": "2026-03-14T09:23:00.000Z",
  "payload": {
    "code": "INVALID_PAYLOAD",
    "message": "payload.text exceeds 10000 characters",
    "fatal": false
  }
}
```

### 11.4 Heartbeat, ping/pong, and liveness

Two independent mechanisms, deliberately:

1. **Protocol-level ping/pong** (WebSocket control frames). The backend pings every 20 s; a socket that fails to pong within 10 s is terminated. This catches dead TCP connections that the OS has not yet noticed.
2. **Application-level heartbeat** (`type:"heartbeat"`). Sent every 15 s by both agent and operator. Carries `remainingMs` so both UIs stay synchronised on the expiry countdown without polling. A session whose agent heartbeat is older than 45 s is marked `agent_lost`; after 120 s the session is destroyed.

Round-trip latency shown in the dashboard is measured from the operator's own heartbeat: the operator stamps `ts`, the server echoes it back in the heartbeat ack, and the difference is the RTT.

### 11.5 Reconnection

| Party | Behaviour |
|---|---|
| Agent | Reconnects with exponential backoff: 1 s, 2 s, 4 s, 8 s, 15 s, 30 s, then 30 s forever, each with ±20% jitter. On reconnect it sends `agent_resume {sessionId, agentToken}`. If the session still exists and is not expired, it resumes in its prior state — **except that `ACTIVE` is downgraded to `PAUSED`**, so control never silently resumes across a network gap. If the session is gone, the agent starts a fresh session with a new pairing code. |
| Operator | Reconnects with the same backoff using the operator token. If the session is gone, the dashboard returns to the pairing screen with a clear message. |
| Agent during disconnect | Enters `PAUSED` immediately on socket loss. The 10-hour timer keeps running locally. Hotkeys keep working. The status window shows "Disconnected — control suspended". |

**Rule: a disconnected agent is never a controllable agent.** Loss of the control channel is treated exactly like a pause.

### 11.6 Acknowledgements and idempotency

- Control commands (`session_start`, `pause`, `resume`, `stop`, `auto_type`, `auto_type_control`) **must** be acknowledged.
- `input` events are **fire-and-forget by default** — acking 30 mouse moves per second would double traffic for no benefit. The dashboard infers health from heartbeats. Exception: `input` with `action` in `{key_press, key_release, click}` **is** acked when the dashboard has "confirm keystrokes" enabled (a debug/demo mode).
- The agent keeps the last 500 `requestId`s in a bounded set. A repeat `requestId` is answered with the cached ack and **not re-executed**. This makes retries safe after a reconnect — critical for `auto_type`, where double execution would duplicate a paragraph of text.

---

## 12. Session State Machine

```mermaid
stateDiagram-v2
    [*] --> IDLE: agent process launched
    IDLE --> CONNECTING: user clicks Connect / auto-connect
    CONNECTING --> IDLE: connection failed, retries exhausted by user
    CONNECTING --> READY: session_created received
    READY --> ACTIVE: session_start (operator) OR Ctrl+Alt+S (local)
    READY --> STOPPED: Ctrl+Alt+F OR operator closes session
    READY --> EXPIRED: 10h cap reached
    ACTIVE --> PAUSED: pause (operator) OR Ctrl+Alt+P (local) OR socket lost
    PAUSED --> ACTIVE: resume (operator) OR Ctrl+Alt+R (local), only if connected
    ACTIVE --> STOPPED: stop (operator) OR Ctrl+Alt+F (local)
    PAUSED --> STOPPED: stop (operator) OR Ctrl+Alt+F (local)
    ACTIVE --> EXPIRED: 10h cap reached
    PAUSED --> EXPIRED: 10h cap reached
    STOPPED --> IDLE: agent resets, may start a new session
    EXPIRED --> IDLE: agent resets, may start a new session
    STOPPED --> [*]: user quits the agent
    EXPIRED --> [*]: user quits the agent
```

### 12.1 State definitions

| State | Meaning | Input executed? | Indicator colour |
|---|---|---|---|
| `IDLE` | Agent running, not connected, no session | No | Grey |
| `CONNECTING` | TCP/WS handshake or retry backoff in progress | No | Amber, pulsing |
| `READY` | Session exists, pairing code displayed; operator may or may not be attached | No | Blue |
| `ACTIVE` | Control authorised and live | **Yes** | **Red, with border flash** |
| `PAUSED` | Session alive, control suspended | No | Orange |
| `STOPPED` | Session ended deliberately (either side) | No | Grey |
| `EXPIRED` | Session ended by the 10-hour cap | No | Grey |

### 12.2 Transition table

| # | From | To | Trigger | Side effects |
|---|---|---|---|---|
| T1 | `IDLE` | `CONNECTING` | Agent starts, or user clicks Connect | Start WS dial; start backoff timer |
| T2 | `CONNECTING` | `READY` | `session_created` received | Store sessionId/token; start 10 h deadline; display pairing code; start heartbeat loop |
| T3 | `CONNECTING` | `IDLE` | User cancels, or backoff abandoned | Clear partial state |
| T4 | `READY` | `ACTIVE` | `session_start` from operator, **or** `Ctrl+Alt+S` | Set `is_active = True`; indicator red; emit `state` event; log |
| T5 | `ACTIVE` | `PAUSED` | `pause` from operator, `Ctrl+Alt+P`, or socket loss | Set `is_active = False`; **release all held modifier keys**; abort any in-flight auto-type at its current index; indicator orange |
| T6 | `PAUSED` | `ACTIVE` | `resume` from operator or `Ctrl+Alt+R` | Only permitted if the socket is connected and not expired. Re-enable execution. Auto-type does **not** auto-resume; the operator must press Resume in the panel. |
| T7 | `ACTIVE`/`PAUSED`/`READY` | `STOPPED` | `Ctrl+Alt+F`, or `session_stop` from operator, or operator socket closed with `endOnDetach=true` | Set `is_active = False`; release all keys/buttons; cancel auto-type; send `state{STOPPED}`; close WS; invalidate tokens server-side |
| T8 | any active state | `EXPIRED` | `now >= expiresAt` (checked by both agent and backend) | Same as T7 but `reason:"expired"`. Backend closes the socket with code 4003. |
| T9 | `STOPPED`/`EXPIRED` | `IDLE` | Agent's 3-second reset timer, or user clicks "New session" | Discard sessionId and tokens; clear pairing code |
| T10 | `READY`/`ACTIVE`/`PAUSED` | `CONNECTING` | Socket lost while session still valid | Enter `PAUSED` semantics for safety, then attempt resume; on success return to `PAUSED`, never directly to `ACTIVE` |

### 12.3 Critical invariants

These must hold in every implementation and should each have a dedicated unit test:

1. **INV-1:** Input is executed if and only if `state == ACTIVE`. The check happens inside the input executor, immediately before the syscall — not at the dispatcher, not in the network layer. Defence in depth.
2. **INV-2:** `Ctrl+Alt+F` moves the agent to `STOPPED` regardless of current state, regardless of network status, without waiting for any network operation.
3. **INV-3:** No transition into `ACTIVE` is possible without either an operator command over a live socket or a local `Ctrl+Alt+S`.
4. **INV-4:** `expiresAt` is fixed at session creation and can never be extended. There is no renew endpoint.
5. **INV-5:** Every transition out of `ACTIVE` releases all currently-held keys and mouse buttons, so a stuck `Shift` or held left-button cannot survive a pause.
6. **INV-6:** A session has at most one attached operator socket at a time.

---

## 13. REST API Specification

Base path: `/api`. All responses are JSON. All errors use `{ "error": { "code": "...", "message": "..." } }`.

### 13.1 Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/health` | none | Liveness + basic stats |
| `POST` | `/api/pair` | pairing code | Exchange a pairing code for a session ID and operator token |
| `GET` | `/api/session/:id` | operator token | Read session status |
| `DELETE` | `/api/session/:id` | operator token | End the session |
| `GET` | `/api/sessions` | admin key (optional, dev only) | List active sessions — Year 3, multi-target dashboard |

### 13.2 `GET /health`

```json
{
  "status": "ok",
  "uptimeSeconds": 84231,
  "version": "1.0.0",
  "sessions": { "total": 14, "active": 6, "paused": 2, "ready": 6 },
  "connections": { "agents": 14, "operators": 8 }
}
```

Returns `200` when healthy, `503` when shutting down. Used by Docker's `HEALTHCHECK` and by the load test harness.

### 13.3 `POST /api/pair`

Request:

```json
{ "code": "K7M2QX" }
```

Success `200`:

```json
{
  "sessionId": "8f14e45f-ea2b-4f0e-9c5a-1d3b7e2a9c04",
  "operatorToken": "4c8b...9f12",
  "state": "READY",
  "expiresAt": "2026-03-14T19:20:00.100Z",
  "target": {
    "hostname": "lab-pc-14",
    "os": "Windows 11 22H2",
    "screen": { "width": 1920, "height": 1080 },
    "agentVersion": "1.0.0"
  }
}
```

Errors:

| Status | Code | Condition |
|---|---|---|
| 400 | `INVALID_CODE_FORMAT` | Not 6 chars of the allowed alphabet |
| 404 | `CODE_NOT_FOUND` | Unknown or already-consumed code |
| 409 | `ALREADY_PAIRED` | An operator is already attached |
| 410 | `SESSION_EXPIRED` | Session past `expiresAt` |
| 429 | `TOO_MANY_ATTEMPTS` | > 10 attempts/minute from one IP |

**The pairing code is single-use and is invalidated the moment it is redeemed.** It also expires 10 minutes after session creation if unused; the agent then displays a freshly generated code.

### 13.4 `GET /api/session/:id`

Requires header `X-Operator-Token`. Returns state, timers, and target info — never tokens.

```json
{
  "sessionId": "8f14e45f-...",
  "state": "ACTIVE",
  "createdAt": "2026-03-14T09:20:00.100Z",
  "expiresAt": "2026-03-14T19:20:00.100Z",
  "remainingMs": 34_512_000,
  "agentConnected": true,
  "operatorConnected": true,
  "lastAgentHeartbeatMs": 3120,
  "target": { "hostname": "lab-pc-14", "os": "Windows 11 22H2" }
}
```

### 13.5 `DELETE /api/session/:id`

Requires `X-Operator-Token`. Transitions the session to `STOPPED`, notifies the agent, closes both sockets, and removes the session. Returns `204`. Idempotent — deleting an unknown session also returns `204`.

---

## 14. WebSocket Events

**Endpoints:** `/ws/agent` and `/ws/operator?sessionId=<id>&token=<operatorToken>`

**Direction key:** `O` = Operator browser, `S` = Server, `A` = Agent.

| Event | Direction | Purpose |
|---|---|---|
| `agent_hello` | A → S | Agent registers; sends hostname, OS, screen size, version, capabilities |
| `session_created` | S → A | Server returns sessionId, pairingCode, agentToken, expiresAt, heartbeat interval |
| `agent_resume` | A → S | Reconnecting agent presents sessionId + agentToken to resume an existing session |
| `session_resumed` | S → A | Confirms resume; returns current state (never `ACTIVE`) and `remainingMs` |
| `operator_hello` | O → S | Operator socket announces itself after token validation in the query string |
| `session_attached` | S → O | Confirms attach; returns full session snapshot |
| `operator_attached` | S → A | Notifies the agent that an operator is now watching; status window updates |
| `operator_detached` | S → A | Operator socket closed; agent auto-pauses if it was `ACTIVE` |
| `heartbeat` | O ↔ S ↔ A | Liveness + `remainingMs` sync, every 15 s |
| `ping` / `pong` | S ↔ A, S ↔ O | Protocol-level control frames for RTT and dead-socket detection |
| `session_start` | O → S → A | Request transition `READY → ACTIVE` |
| `session_pause` | O → S → A | Request transition `ACTIVE → PAUSED` |
| `session_resume` | O → S → A | Request transition `PAUSED → ACTIVE` |
| `session_stop` | O → S → A | Request transition to `STOPPED` |
| `auto_type` | O → S → A | Send a text block to be typed, with speed and delay |
| `auto_type_control` | O → S → A | `{action: "pause" \| "resume" \| "stop"}` for an in-flight auto-type job |
| `auto_type_progress` | A → S → O | Periodic `{typed, total, status}` during typing |
| `input` | O → S → A | A single mouse or keyboard event (see §17.6 for the payload enum) |
| `state` | A → S → O | Authoritative state change from the agent, with `reason` |
| `target_info` | A → S → O | Updated screen resolution or capability change |
| `ack` | A → S → O | `{ok, code?, message?, executedAt?}` keyed by `requestId` |
| `error` | S → O, S → A | Validation failure, rate limit, protocol violation; carries `fatal` flag |
| `session_expired` | S → A, S → O | 10-hour cap reached; both sockets close with code `4003` |
| `screen_request` | O → S → A | *(Year 3)* Ask the agent to begin/stop sending frames, with fps and quality |
| `screen_frame` | A → S → O | *(Year 3)* Base64 JPEG frame with sequence number and capture timestamp |

### 14.1 Close codes

| Code | Meaning |
|---|---|
| 1000 | Normal closure (user ended session) |
| 4001 | Invalid or missing token |
| 4002 | Session not found |
| 4003 | Session expired (10-hour cap) |
| 4004 | Session stopped by the target machine |
| 4005 | Protocol violation (repeated invalid messages) |
| 4006 | Another operator already attached |
| 4009 | Server shutting down — clients should retry with backoff |

---

## 15. Target Agent Design

### 15.1 Process and thread layout

The agent is one process with four threads. This split exists for one reason: **the hotkey listener must never be blocked by network I/O.**

```mermaid
flowchart LR
    MT["Main thread<br/>Tkinter event loop<br/>status window + STOP button"]
    NT["Network thread<br/>asyncio loop<br/>WS client, heartbeat, reconnect"]
    HT["Hotkey thread<br/>pynput GlobalHotKeys listener"]
    XT["Executor thread<br/>input execution + auto-type loop"]

    NT -->|"command queue"| XT
    HT -->|"state events (direct, synchronous)"| SS["SessionState<br/>thread-safe, Lock-guarded"]
    XT --> SS
    NT --> SS
    SS --> MT
    XT -->|"pynput Controller"| OS["OS input APIs"]
```

| Thread | Blocking? | Why separate |
|---|---|---|
| Main (Tk) | Yes, on the GUI loop | Tkinter requires the main thread; polls `SessionState` every 100 ms to refresh the indicator and timers |
| Network (asyncio) | Yes, on socket reads | A slow or dead socket must not stall anything else |
| Hotkey | Yes, on the OS hook | **Must** be independent — this is the safety path |
| Executor | Yes, on `time.sleep` during auto-type | Auto-typing a 10,000-char block at 5 cps takes 33 minutes; it cannot occupy the network thread |

### 15.2 Shared state object

```python
@dataclass
class SessionState:
    _lock: threading.RLock
    state: State = State.IDLE
    session_id: str | None = None
    agent_token: str | None = None
    expires_at: float | None = None      # monotonic-adjusted epoch
    connected: bool = False
    operator_attached: bool = False

    def is_active(self) -> bool:
        with self._lock:
            return (
                self.state is State.ACTIVE
                and self.connected
                and self.expires_at is not None
                and time.time() < self.expires_at
            )
```

`is_active()` is the single gate. Every input action calls it immediately before acting. Note it checks three independent conditions — state, connectivity, and expiry — so a bug in any one of them cannot alone enable unauthorised control.

### 15.3 Command dispatcher

```python
HANDLERS = {
    "session_start":     handle_start,
    "session_pause":     handle_pause,
    "session_resume":    handle_resume,
    "session_stop":      handle_stop,
    "input":             handle_input,
    "auto_type":         handle_auto_type,
    "auto_type_control": handle_auto_type_control,
    "heartbeat":         handle_heartbeat,
    "operator_attached": handle_operator_attached,
    "operator_detached": handle_operator_detached,
    "session_expired":   handle_expired,
}

def dispatch(msg: dict) -> None:
    handler = HANDLERS.get(msg.get("type"))
    if handler is None:
        send_error(msg.get("requestId"), "UNKNOWN_TYPE")
        log.warning("rejected unknown message type", type=msg.get("type"))
        return
    handler(msg)
```

**This dictionary is the agent's entire attack surface.** There is no `eval`, no `exec`, no `subprocess`, no `os.system`, no file read/write outside the agent's own log, and no dynamic import. A code review can verify this in minutes — which is the point of keeping the agent small.

### 15.4 Input executor

```python
class InputExecutor:
    def __init__(self, session: SessionState):
        self.session = session
        self.kb = pynput.keyboard.Controller()
        self.mouse = pynput.mouse.Controller()
        self.held_keys: set = set()
        self.held_buttons: set = set()

    def execute(self, action: str, params: dict) -> None:
        if not self.session.is_active():        # INV-1
            raise NotActiveError()
        fn = self.ACTIONS.get(action)           # whitelist lookup
        if fn is None:
            raise UnsupportedActionError(action)
        fn(self, params)

    def release_all(self) -> None:
        """Called on every exit from ACTIVE. INV-5."""
        for key in list(self.held_keys):
            with suppress(Exception):
                self.kb.release(key)
        self.held_keys.clear()
        for button in list(self.held_buttons):
            with suppress(Exception):
                self.mouse.release(button)
        self.held_buttons.clear()
```

### 15.5 Status window

A Tkinter window, `topmost=True`, roughly 320×180 px, positioned bottom-right. Contents:

```
┌──────────────────────────────────────┐
│  ●  REMOTE CONTROL ACTIVE            │   <- large, red, blinking border
│                                      │
│  Session  8f14e45f…                  │
│  Code     K7M2QX                     │
│  Elapsed  00:42:17                    │
│  Remaining 09:17:43                   │
│  Operator  connected · 38 ms          │
│                                      │
│  Ctrl+Alt+P pause   Ctrl+Alt+F stop  │
│  [       STOP CONTROL (F)        ]   │   <- large button, same action as the hotkey
└──────────────────────────────────────┘
```

Design rules:

- The window **cannot be closed** without stopping the session — the WM close handler calls the same stop path as `Ctrl+Alt+F`.
- When `ACTIVE`, the window border flashes between two shades of red at 1 Hz. Motion is far more noticeable in peripheral vision than colour alone.
- Optional stretch goal: a 4-pixel red border drawn around the whole screen edge while `ACTIVE`, using a click-through transparent overlay window. This is unmissable. Implement in Year 2 if time allows.
- The window is deliberately not minimisable to the tray. The requirement is *visible* indication, and a tray icon is not visible enough.

### 15.6 The 10-hour deadline

Three independent enforcers, because a single timer is a single point of failure:

1. **Agent-side:** the executor thread checks `time.time() >= expires_at` in its main loop (at least every 500 ms) and on every `is_active()` call. Works even with the network down.
2. **Backend sweeper:** a 10-second interval task scans the session map and closes anything past `expiresAt` with close code 4003.
3. **Backend per-session timer:** a `setTimeout` armed at creation for the exact remaining duration, as a precise backstop between sweeps.

Clock-change resistance: the agent stores both `time.time()` and `time.monotonic()` at session start and uses the **monotonic** elapsed value for enforcement, so changing the system clock cannot extend a session.

---

## 16. Auto-Typing Design

### 16.1 How text travels from browser to keystroke

```mermaid
sequenceDiagram
    participant U as Operator
    participant B as Browser (React)
    participant S as Backend
    participant A as Agent (executor thread)
    participant OS as Focused Application

    U->>B: pastes text, picks 20 cps, clicks Start
    B->>B: validate length ≤ 10000, generate requestId
    B->>S: WS auto_type {text, charsPerSecond, extraDelayMs, startIndex:0}
    S->>S: zod validate, rate-limit (1 per 2s), check state == ACTIVE
    S->>A: forward auto_type
    A->>A: check is_active(); reject duplicate requestId
    A-->>S: ack {ok:true}
    S-->>B: ack {ok:true}
    A->>A: start AutoTypeJob on executor thread
    loop per character
        A->>A: check is_active() and job.status == RUNNING
        A->>OS: kb.type(char)
        A->>A: sleep(1/cps + extraDelayMs)
    end
    A-->>S: auto_type_progress every 250ms
    S-->>B: auto_type_progress
    A-->>S: auto_type_progress {status:"completed", typed:N, total:N}
    S-->>B: progress → UI shows Done
```

**Key point:** the text travels as a normal, validated JSON field over the already-open WebSocket. There is no separate upload, no file, and no shell involvement. The agent treats the string as literal characters to emit — it is never interpreted, parsed, or executed by the agent.

### 16.2 The auto-type job

```python
class AutoTypeJob:
    def __init__(self, request_id, text, cps, extra_delay_ms, session, executor):
        self.request_id = request_id
        self.text = text
        self.index = 0
        self.base_delay = 1.0 / max(1, min(cps, MAX_CPS))   # clamped
        self.extra_delay = min(extra_delay_ms, 1000) / 1000.0
        self.status = "running"     # running | paused | stopped | completed | aborted
        self._resume = threading.Event()
        self._resume.set()

    def run(self):
        while self.index < len(self.text):
            if not self.session.is_active():
                self.status = "aborted"
                self._report("aborted", reason="session_not_active")
                return
            if self.status == "stopped":
                self._report("stopped")
                return
            self._resume.wait(timeout=0.25)      # handles pause without busy-waiting
            if not self._resume.is_set():
                continue
            ch = self.text[self.index]
            self._emit(ch)
            self.index += 1
            time.sleep(self.base_delay + self.extra_delay + self._jitter())
        self.status = "completed"
        self._report("completed")
```

### 16.3 Character handling

| Character class | Handling |
|---|---|
| Printable ASCII and Unicode | `keyboard.Controller.type(ch)` — pynput selects the right platform mechanism |
| `\n` | Emit `Key.enter`. Configurable: some editors auto-indent, so a "send newlines as Enter" toggle is offered |
| `\t` | Emit `Key.tab` — but warn the operator, since Tab often changes focus in forms |
| `\r\n` | Normalised to `\n` at the backend before forwarding |
| Control characters (< 0x20, except `\n`, `\t`) | **Stripped at the backend.** They cannot be meaningfully typed and are a common injection vector |
| Emoji / non-BMP | Attempted; on `ValueError` the character is skipped and counted in a `skipped` field in the progress message |

### 16.4 Speed model

| Preset | Chars/sec | Per-char delay | Feel |
|---|---|---|---|
| Slow | 5 | 200 ms | Demonstration / dictation pace |
| Normal | 20 | 50 ms | Comfortable human-fast |
| Fast | 60 | 16.7 ms | Bulk entry |
| *(hard ceiling)* | **80** | 12.5 ms | Above this, applications drop characters |

Two refinements that materially improve reliability:

1. **Jitter.** A uniform random ±15% is added to each delay. Perfectly uniform timing can overwhelm input queues in some applications; slight variance also makes the behaviour more robust in Electron apps and browsers with debounced handlers.
2. **Ceiling enforcement.** `MAX_CPS = 80` is enforced on the backend (rejecting the message) *and* clamped in the agent. Beyond this, character loss becomes common and the tool appears broken. It also limits the damage from a runaway loop.

### 16.5 Panel controls

| Control | Message | Agent behaviour |
|---|---|---|
| **Start** | `auto_type` with `startIndex: 0` | Creates the job; rejects if a job is already running |
| **Pause** | `auto_type_control {action:"pause"}` | Clears the resume `Event`; the loop parks; `index` is preserved |
| **Resume** | `auto_type_control {action:"resume"}` | Sets the `Event`; typing continues from `index` |
| **Stop** | `auto_type_control {action:"stop"}` | Sets `status = "stopped"`; releases modifiers; job discarded |
| **Retry from here** | `auto_type` with `startIndex: N` | Useful when the target application lost focus partway; the dashboard knows `N` from the last progress message |

### 16.6 Status display in the dashboard

```
Auto Type
┌──────────────────────────────────────────────┐
│ Hello, welcome to today's training session.  │
│                                              │
└──────────────────────────────────────────────┘
Speed: ( ) Slow  (•) Normal  ( ) Fast    Extra delay: [0] ms
[ Start ] [ Pause ] [ Resume ] [ Stop ]

Status: typing…  ████████████░░░░░░░░  247 / 512 chars   ETA 13 s
Chars/sec (measured): 19.4        Skipped: 0
```

`Chars/sec (measured)` compares requested against actual throughput, derived from progress timestamps. It is a useful, easily-graphed metric for the final report and immediately reveals when the target machine is struggling.

### 16.7 Interaction with pause and stop

- Session pause (`Ctrl+Alt+P` or operator) → auto-type job pauses at the current index. On resume, the job stays paused; the operator must click Resume in the panel. **Typing never restarts by itself** — the focused window may have changed.
- Session stop (`Ctrl+Alt+F`) → job aborted, buffer discarded. Nothing is replayed on a subsequent session.
- Disconnection → the agent enters `PAUSED`, so the job pauses. If the session resumes within the grace window the job is still in memory and can be resumed manually; otherwise it is discarded.

---

## 17. Keyboard Shortcut Design

### 17.1 The four hotkeys

| Combination | Action | Permitted from | Result |
|---|---|---|---|
| `Ctrl + Alt + S` | Start / resume control | `READY`, `PAUSED` | → `ACTIVE` |
| `Ctrl + Alt + P` | Pause control | `ACTIVE` | → `PAUSED` |
| `Ctrl + Alt + R` | Resume control | `PAUSED` | → `ACTIVE` |
| `Ctrl + Alt + F` | Force stop / end session | **any state** | → `STOPPED`, socket closed |

`S` and `R` overlap intentionally — a user under pressure should not have to remember which one applies.

### 17.2 How global hotkeys work

A global (system-wide) hotkey is one the OS delivers to a program even when that program has no window focus. Each OS provides a different mechanism, and `pynput` abstracts all three:

| OS | Mechanism | Notes |
|---|---|---|
| Windows | A low-level keyboard hook via `SetWindowsHookEx(WH_KEYBOARD_LL, …)` in a dedicated message-pump thread | Works for normal user processes. Will **not** fire over an elevated (admin) window unless the agent is also elevated — a documented limitation, not something to work around |
| Linux (X11) | `XGrabKey` / XRecord extension through `python-xlib` | Requires an X display. Wayland blocks global key grabs by design; document Wayland as unsupported and instruct users to use an X11 session |
| macOS | `CGEventTap` via Quartz | Requires the user to grant Accessibility permission in System Settings. The agent must detect the missing permission and tell the user how to grant it — never attempt to bypass it |

### 17.3 Detection code

```python
from pynput import keyboard

def build_hotkeys(controller):
    return keyboard.GlobalHotKeys({
        '<ctrl>+<alt>+s': controller.on_start,
        '<ctrl>+<alt>+p': controller.on_pause,
        '<ctrl>+<alt>+r': controller.on_resume,
        '<ctrl>+<alt>+f': controller.on_force_stop,
    })

listener = build_hotkeys(controller)
listener.daemon = True
listener.start()     # runs its own thread; do not join
```

**Rules for the hotkey callbacks:**

1. They must complete in **single-digit milliseconds**. `pynput` invokes them on the hook thread, and a slow callback delays the user's actual keystrokes system-wide.
2. They must perform **no network I/O**. A callback sets state and drops a message on a queue; the network thread sends it later.
3. They must **never raise**. A wrapper catches everything, logs it, and continues — a crashed listener means no emergency stop.

```python
def on_force_stop(self):
    try:
        self.session.force_stop(reason="local_hotkey")   # sets state synchronously
        self.executor.release_all()                      # immediate, no I/O
        self.outbox.put_nowait(make_state_msg("STOPPED", "local_hotkey"))
    except Exception:
        log.exception("force_stop failed")
        os._exit(1)   # last-resort: killing the process also stops all control
```

The `os._exit(1)` fallback is deliberate. If the clean stop path somehow fails, terminating the process is guaranteed to end all remote control. **Failing safe means failing loud and dead, not failing quietly and still controllable.**

### 17.4 Pause state maintenance

Pause is not a queue-drain or a flag on the network layer — it is a property of `SessionState`, guarded by an `RLock`, and checked by the executor at the last possible moment. Specifically:

- Incoming `input` messages during `PAUSED` are **rejected with a nack, not buffered.** Replaying a queue of stale mouse events on resume would be both surprising and dangerous.
- An in-flight auto-type job parks on a `threading.Event`, preserving its index.
- All held keys and mouse buttons are released on entering `PAUSED` (INV-5).
- The status window flips to orange within 100 ms.

### 17.5 Failure scenarios

| Scenario | Agent behaviour | Operator experience |
|---|---|---|
| **Browser tab closed or refreshed** | Backend detects operator socket close → sends `operator_detached` → agent auto-pauses from `ACTIVE`. Session survives for a 60-second grace window so a refresh can re-attach with the same token. | After refresh, the token in `sessionStorage` is gone, so the pairing screen appears. *(Year 3 refinement: keep the token to allow seamless re-attach.)* |
| **Browser network loss** | Same as above, after the ping timeout (~30 s). | Dashboard shows "Reconnecting…" and retries with backoff. |
| **Agent network loss** | Socket error → `PAUSED` immediately → reconnect backoff → on success, `agent_resume`. State returns as `PAUSED`, never `ACTIVE`. 10-hour timer keeps running locally. Hotkeys fully functional. | Dashboard shows "Target disconnected — control suspended" with a red banner. |
| **Backend restarts** | All sockets close with 4009. Agent reconnects; `agent_resume` fails with `SESSION_NOT_FOUND`; agent creates a new session and shows a **new pairing code**. | Dashboard shows "Session lost — re-pair required" and returns to the pairing screen. |
| **Backend unreachable for a long time** | Agent stays `PAUSED`, keeps retrying at 30 s intervals. At the 10-hour mark it expires itself locally and returns to `IDLE`. | Not applicable. |
| **Hotkey registration fails at startup** (Wayland, missing macOS permission) | Agent **refuses to proceed to `READY`**, shows a blocking dialog explaining the problem and the fix. No session is created. | Cannot pair — no code is shown. |
| **Operator sends commands during `PAUSED`** | Each is nacked with `{ok:false, code:"NOT_ACTIVE"}`. | Dashboard shows a toast and disables control inputs. |

**The overriding rule: local always wins.** The order of authority is (1) `Ctrl+Alt+F` and the STOP button, (2) local pause, (3) the 10-hour cap, (4) operator commands. A lower level can never override a higher one.

### 17.6 Allowed remote input operations

This enum is the complete, closed set. Anything else is rejected.

| `action` | Payload | Agent call |
|---|---|---|
| `mouse_move` | `{x: 0..1, y: 0..1}` | `mouse.position = (x*W, y*H)` |
| `mouse_down` | `{button: "left"\|"right"\|"middle", x?, y?}` | `mouse.press(btn)` |
| `mouse_up` | `{button, x?, y?}` | `mouse.release(btn)` |
| `click` | `{button, count: 1\|2}` | `mouse.click(btn, count)` |
| `scroll` | `{dx: -10..10, dy: -10..10}` | `mouse.scroll(dx, dy)` |
| `key_down` | `{key: <enum>}` | `kb.press(key)`; adds to `held_keys` |
| `key_up` | `{key: <enum>}` | `kb.release(key)`; removes from `held_keys` |
| `key_tap` | `{key: <enum>, modifiers: [<enum>]}` | Press modifiers → tap → release, in a `finally` block |
| `type_text` | `{text: string ≤ 500}` | `kb.type(text)` — for short interactive typing, distinct from bulk `auto_type` |

The `key` enum is an explicit list of about 100 entries: `a`–`z`, `0`–`9`, `f1`–`f12`, arrows, `enter`, `tab`, `space`, `backspace`, `delete`, `escape`, `home`, `end`, `page_up`, `page_down`, `insert`, and the modifiers `ctrl`, `alt`, `shift`, `cmd`. **Any string not in this list is rejected.** There is no "raw scancode" or "arbitrary key name" path.

Coordinates are normalised to `0.0–1.0` so that a 2560×1440 operator display controls a 1366×768 target correctly without either side hard-coding the other's resolution.

---

## 18. Screen-Sharing Evaluation

### 18.1 Options compared

| Approach | Implementation effort | Latency | Bandwidth (1080p) | CPU (agent) | Verdict |
|---|---|---|---|---|---|
| **Screenshot polling over HTTP** | Very low (~100 LOC) | 500–2000 ms | Very high (full JPEG per request + HTTP overhead) | Low–medium | Rejected — worst latency for high cost |
| **JPEG frames over the existing WebSocket** | Low (~250 LOC) | 150–400 ms | 1.5–3 Mbps at 3 fps, q60, downscaled to 1280×720 | 8–15% of one core | **Recommended Phase 2** |
| **Tile/delta encoding over WebSocket** (VNC-style dirty rectangles) | Medium (~600 LOC) | 100–250 ms | 100–600 kbps typical desktop | 10–20% | Good Year 3/4 optimisation |
| **WebRTC with VP8/H.264** | High (~1,200 LOC + signalling + ICE + possibly TURN) | 50–150 ms ✅ | 300 kbps–2 Mbps, adaptive ✅ | 15–30% (or ~2% with hardware encode) | Best quality; Year 3 research goal |
| **Embed an existing VNC server** (TigerVNC + noVNC) | Low to integrate, but out of the project's spirit | 100–200 ms | Moderate | Low | Rejected — outsources the interesting part and adds a second remote-control channel that bypasses the session/hotkey model entirely, breaking the safety design |

### 18.2 Bandwidth arithmetic

For JPEG-over-WebSocket, downscaled to 1280×720 at quality 60:

| Content type | Frame size | 1 fps | 3 fps | 5 fps |
|---|---|---|---|---|
| Static text/code editor | ~45 KB | 0.36 Mbps | 1.1 Mbps | 1.8 Mbps |
| Mixed desktop | ~90 KB | 0.72 Mbps | 2.2 Mbps | 3.6 Mbps |
| Photo / video content | ~180 KB | 1.4 Mbps | 4.3 Mbps | 7.2 Mbps |

At 3 fps mixed content, **each viewed agent costs ~2.2 Mbps in and ~2.2 Mbps out of the backend — 4.4 Mbps of total server bandwidth per viewer.** Ten simultaneous viewers would saturate a 50 Mbps VPS link. Compare to control-only traffic: about **6 kbps per agent**, three orders of magnitude cheaper.

This drives a hard architectural rule:

> **Frames are sent only while an operator has that specific agent's preview panel open, and the agent stops capturing the instant `screen_request {enabled:false}` arrives or the operator detaches.**

Combined with a default of 2 fps and a manual "Full quality snapshot" button for when detail is actually needed, this keeps a 100-agent deployment well within a modest VPS's capacity, because in practice only one or two previews are open at a time.

### 18.3 Recommendation

**V1 (Year 2): no screen sharing.** The operator works with the target user, who describes what is on screen. This keeps V1 achievable and the protocol small.

**Phase 2 (Year 3, first half): JPEG-over-WebSocket preview.**

- `mss` for capture (a full-screen grab takes 5–15 ms).
- Pillow to downscale to a 1280-px width and encode JPEG at quality 60.
- A dedicated capture thread, capped at 3 fps, that skips a frame if the previous one has not finished sending (back-pressure).
- A cheap frame-difference check: compute a fast hash of the downscaled frame and skip transmission if unchanged. On a static screen this drops bandwidth to nearly zero.
- Transmitted as `screen_frame` with base64 payload. Base64 costs 33% overhead; if that proves significant, switch to binary WebSocket frames with a small header — a good, contained optimisation exercise.

**Phase 3 (Year 3, second half / Year 4): WebRTC as a research comparison.** Implement it as a second, optional video path, keeping control on the relay. Then benchmark JPEG-polling vs WebRTC on latency, bandwidth, and CPU. **This comparison is the single strongest candidate for the research-paper component of the final year**, because it produces real, original, measurable data.

---

## 19. Security Model

### 19.1 Realistic threat model

This is a private academic tool. Modelling it against nation-state adversaries would be dishonest and would distort the design. The genuine threats are:

| # | Threat | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| T1 | A stranger who finds the public URL guesses a pairing code and takes control of a machine | Medium | **High** | 6-char code from a 32-symbol alphabet = 1.07 billion combinations; single-use; 10-minute expiry; 10 attempts/minute/IP rate limit; codes consumed on first success. Expected time to guess one live code ≫ its lifetime. |
| T2 | Passive network eavesdropper reads typed text (which may include credentials the operator dictates) | Medium | High | TLS mandatory in production. The agent refuses plain `ws://` unless the host is `localhost` or `ANY_INSECURE_WS=1` is explicitly set for development. |
| T3 | The operator is malicious or careless and does something harmful on the target | **High** | Medium–High | Cannot be solved technically — the target user has consented to input control. Mitigated by: always-visible indicator, instant `Ctrl+Alt+F`, no file access, no shell, no clipboard read, no persistence, and local session logs. This is the same trust model as handing someone your keyboard. |
| T4 | A malformed or hostile message crashes or subverts the agent | Low | High | Schema validation at the backend *and* the agent; closed action enums; no `eval`/`exec`/`subprocess` anywhere in the agent; three strikes and the socket closes. |
| T5 | Cross-session control — operator A sends commands into session B | Low | High | Every frame carries `sessionId`, which must match the socket's bound session; the token is bound to the socket at upgrade time; the agent additionally verifies `sessionId` on every inbound message and drops mismatches. |
| T6 | A forgotten session stays controllable indefinitely | Medium | Medium | Hard 10-hour cap with three independent enforcers; auto-pause on operator detach; heartbeat timeout destroys abandoned sessions after 120 s. |
| T7 | Denial of service — flooding the backend with sockets or messages | Low | Low | Per-IP connection limit (20); per-session token buckets; max frame size; max 200 concurrent sessions configurable. |
| T8 | A user is tricked into running the agent (social engineering) | Medium | High | The agent shows what it does on first launch, displays a permanent indicator, never persists, never auto-starts, and never hides. It cannot be used as a stealth RAT without modifying the source — and the source is small enough to audit. |

### 19.2 Explicit non-goals

Stated plainly in the report:

- **No protection against a malicious operator who has been granted control.** The design grants input control; that is the feature. Safety comes from visibility and revocability, not from restricting what the operator can click.
- **No protection against a compromised target OS.** If malware is already on the target, this agent is irrelevant.
- **No multi-user access control.** One operator per session; identity is not modelled.

### 19.3 Controls implemented

| Control | Where | Detail |
|---|---|---|
| **Explicit agent launch** | Agent | No service install, no registry Run key, no launchd/systemd unit, no auto-start. Documented and enforced by having no such code. |
| **Session IDs** | Backend | UUID v4 (122 bits). Not guessable, not sequential, never in a URL that could leak through a referrer. |
| **Pairing codes** | Backend | 6 chars from Crockford base32 (excludes I/L/O/U to avoid transcription errors). `crypto.randomBytes`. Single-use, 10-minute TTL. |
| **Session tokens** | Backend | 32 random bytes, hex-encoded, generated with `crypto.randomBytes`. Separate tokens for agent and operator. Compared with `crypto.timingSafeEqual`. Never logged. |
| **TLS** | Nginx | TLS 1.2+, HSTS in production. Let's Encrypt or a self-signed cert for a lab deployment. |
| **WebSocket origin validation** | Backend | `Origin` header checked against an allowlist from `ALLOWED_ORIGINS`. Blocks cross-site WebSocket hijacking from a malicious page in the operator's browser. |
| **Message validation** | Backend + Agent | zod schema per type; unknown fields stripped; unknown types rejected; three violations close the socket. |
| **Input validation** | Backend | Coordinates clamped to `[0,1]`; scroll clamped to `[-10,10]`; `key` must be in the enum; text length ≤ 10,000; control characters stripped. |
| **Rate limiting** | Backend | Token buckets per session (§9.7); per-IP limits on `/api/pair` and on WS upgrades. |
| **Max typing speed** | Backend + Agent | Hard ceiling of 80 cps, enforced in both places. |
| **Session expiry** | Agent + Backend ×2 | Three independent enforcers; monotonic clock; no renewal endpoint. |
| **Local emergency stop** | Agent | `Ctrl+Alt+F`, the STOP button, and the window close handler all reach the same synchronous stop path. Zero network dependency. |
| **No shell execution** | Agent | No `subprocess`, `os.system`, `eval`, `exec`, `compile`, or `__import__` in the agent. Enforced in CI by a grep-based lint rule that fails the build. |
| **No file access** | Agent | The agent opens exactly one file for writing — its own rotating log — at a fixed path. No file-read or file-write commands exist in the protocol. |
| **No hidden persistence** | Agent | No installer, no auto-start, no background mode, no tray-only mode. |
| **Cross-session isolation** | Backend + Agent | §19.1 T5. |
| **Secrets hygiene** | All | Tokens never appear in logs, URLs shown to users, or error messages. Logs record only the first 8 characters of a session ID. |

### 19.4 What is deliberately *not* built

No password hashing, no OAuth, no JWT refresh rotation, no RBAC, no CSRF token machinery (there are no cookie-authenticated state-changing endpoints), no secrets manager, no WAF, no SIEM integration. Each of these would be justified in a product with user accounts. In a consent-paired, ephemeral, single-operator tool they add complexity without reducing any threat in the table above. **The report should state this reasoning explicitly** — knowing what security *not* to build, and being able to defend that, is a stronger result than bolting on unused enterprise controls.

---

## 20. Error Handling

Philosophy: **every error resolves to one of four outcomes** — retry, nack, pause, or terminate. There is no diagnostic framework, no error-code taxonomy beyond one flat enum, and no self-healing logic.

| Scenario | Detection | Backend action | Agent action | Operator sees |
|---|---|---|---|---|
| **Agent disconnected** | Socket close, or heartbeat > 45 s | Mark `agentConnected = false`; notify operator; keep session for 120 s | Auto-pause; reconnect with backoff | Red banner: "Target disconnected — control suspended". Controls disabled |
| **Browser disconnected** | Socket close, or heartbeat > 45 s | Mark `operatorConnected = false`; send `operator_detached`; keep session for 60 s | Auto-pause from `ACTIVE`; keep hotkeys live | Reconnect spinner; after 60 s, back to pairing screen |
| **Backend restarted** | Both sides see close code 4009 or a connection error | — | `agent_resume` → `SESSION_NOT_FOUND` → new session + new pairing code | "Session lost — please re-pair" |
| **WebSocket timeout** | Missing pong within 10 s of a ping | Terminate the socket (do not `close()` — a half-open socket may never complete a handshake) | Treat as disconnect | Same as disconnect |
| **Invalid session** | `sessionId` unknown, or token mismatch | Close with 4002/4001; log | Agent starts a fresh session | "Invalid session" → pairing screen |
| **Session expired** | `now >= expiresAt` | `session_expired` → close 4003 → delete | `STOPPED`, release keys, reset to `IDLE` after 3 s | Modal: "Session reached the 10-hour limit" |
| **Target stopped control** | `state {STOPPED, reason:"local_hotkey"}` | Forward; close both sockets with 4004; delete | Already stopped | Modal: "Control ended by the target computer" — deliberately distinct from other endings so the operator knows a human intervened |
| **Duplicate command** | `requestId` already in the agent's bounded set | Forwarded normally | Return the cached ack; **do not re-execute** | Normal ack |
| **Invalid command payload** | zod validation failure | `error {INVALID_PAYLOAD, fatal:false}`; increment strike counter; close at 3 strikes | Never sees it | Toast with the field name |
| **Network interruption (brief)** | Socket error | — | Pause, backoff-reconnect, `agent_resume` succeeds, state returns as `PAUSED` | "Reconnected — click Resume to continue" |
| **Rate limit exceeded** | Token bucket empty | Drop; `error {RATE_LIMITED}` (throttled to 1 per 5 s so the error itself is not a flood) | Never sees it | Subtle warning indicator |
| **Second operator attempts to attach** | Session already has an operator socket | Reject with 4006 | — | "Another operator is already connected to this machine" |
| **Input rejected because not active** | `is_active()` false in the executor | Forward the nack | Nack, log, do nothing | Toast: "Session is paused" |
| **Agent hotkey registration fails** | Exception at startup | — | Block at startup with an explanatory dialog; no session created | No pairing code is ever generated |
| **Screen capture fails** (Year 3) | Exception in the capture thread | — | Send `error`, disable capture, continue control normally | Preview panel shows "Preview unavailable"; control is unaffected |

### 20.1 Error code enum

`INVALID_PAYLOAD`, `UNKNOWN_TYPE`, `VERSION_MISMATCH`, `SESSION_NOT_FOUND`, `SESSION_EXPIRED`, `INVALID_TOKEN`, `ALREADY_PAIRED`, `NOT_ACTIVE`, `RATE_LIMITED`, `UNSUPPORTED_ACTION`, `TEXT_TOO_LONG`, `SPEED_TOO_HIGH`, `AGENT_UNAVAILABLE`, `INTERNAL_ERROR`.

Fourteen codes. That is the entire taxonomy.

### 20.2 Degradation principle

When something breaks, **the system pauses; it does not guess.** Control never resumes automatically after any failure. Every path back into `ACTIVE` requires a deliberate human action on one side or the other.

---

## 21. Logging

### 21.1 Format

Structured JSON via `pino` (backend) and `structlog` or the stdlib `logging` with a JSON formatter (agent). One line per event. Levels: `debug`, `info`, `warn`, `error`.

```json
{"level":"info","time":"2026-03-14T09:21:05.120Z","evt":"state_change","sid":"8f14e45f","from":"READY","to":"ACTIVE","by":"operator"}
```

### 21.2 Agent log events

| Event | Level | Fields |
|---|---|---|
| `agent_start` | info | version, os, hostname, screen |
| `connected` | info | url, attempt number |
| `disconnected` | warn | code, reason, wasClean |
| `session_created` | info | sid (first 8 chars), expiresAt |
| `session_resumed` | info | sid, priorState |
| `state_change` | info | from, to, by (`operator` \| `hotkey` \| `system`) |
| `session_started` | info | sid, by |
| `session_paused` | info | sid, by |
| `session_resumed_control` | info | sid, by |
| `session_stopped` | info | sid, reason |
| `session_expired` | info | sid, durationMs |
| `hotkey` | info | key (`S`/`P`/`R`/`F`) |
| `command_rejected` | warn | type, code, reason |
| `auto_type_started` | info | requestId, length, cps — **length only, never the text** |
| `auto_type_finished` | info | requestId, typed, skipped, durationMs, measuredCps |
| `reconnect_attempt` | debug | attempt, delayMs |
| `error` | error | message, traceback |

### 21.3 Backend log events

| Event | Level | Fields |
|---|---|---|
| `server_start` | info | port, version, config summary |
| `session_created` | info | sid, hostname, os |
| `agent_connected` | info | sid, remoteIp |
| `agent_disconnected` | info | sid, code, sessionDurationMs |
| `operator_paired` | info | sid, remoteIp |
| `operator_connected` | info | sid |
| `operator_disconnected` | info | sid, code |
| `session_terminated` | info | sid, reason, durationMs, commandCount |
| `invalid_message` | warn | sid, type, zodError summary, strikeCount |
| `rate_limited` | warn | sid, bucket, droppedCount |
| `pair_failed` | warn | code prefix, remoteIp, reason |
| `sweep` | debug | expired, cleaned, remaining |

### 21.4 Privacy rules — non-negotiable

1. **Auto-typed text is never logged.** Only its length. It may contain passwords or personal data.
2. **`input` events are not logged individually at `info`.** At `debug` only, and only their action type — never coordinates that could reconstruct behaviour, and never key identities.
3. **Tokens are never logged.** Session IDs are truncated to 8 characters.
4. **The agent log is local and rotating** (5 MB × 3 files) at a documented path (`~/.remote-agent/agent.log`). The user is told where it is and can delete it.
5. **A `--verbose` flag exists** for development and prints far more. The README states clearly that it may include sensitive content and should not be used in real sessions.

### 21.5 Destinations

Backend logs to stdout, so Docker captures them (`docker compose logs -f backend`). No log shipping, no aggregator, no rotation config — Docker's `json-file` driver with `max-size: 10m, max-file: 3` handles it. That is the entire logging infrastructure.

---

## 22. Docker Architecture

### 22.1 Topology

```mermaid
flowchart LR
    subgraph Host["Docker Host (VPS or laptop)"]
        NG["nginx:alpine<br/>:80 :443<br/>TLS + static + proxy"]
        BE["backend<br/>node:20-alpine<br/>:3000 internal"]
        VOL[("certs volume")]
        NG --> BE
        VOL --> NG
    end
    FEB["frontend build<br/>(build stage only)"] -.->|"static assets copied in"| NG
    Browser["Operator browser"] -->|"HTTPS/WSS"| NG
    Agent["Target agent<br/>(NOT in Docker)"] -->|"WSS"| NG
```

**Two running containers in production: `nginx` and `backend`.** The frontend has no runtime container — it is a static build baked into the nginx image at build time.

### 22.2 `frontend/Dockerfile`

```dockerfile
# ---- build ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_WS_URL=/ws
ARG VITE_API_URL=/api
RUN npm run build

# ---- serve ----
FROM nginx:1.25-alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY ../docker/nginx/default.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
HEALTHCHECK CMD wget -qO- http://localhost/ >/dev/null || exit 1
```

### 22.3 `backend/Dockerfile`

```dockerfile
# ---- build ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- run ----
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://localhost:3000/health >/dev/null || exit 1
CMD ["node", "dist/index.js"]
```

Notes: multi-stage keeps the final image near 130 MB; `USER node` avoids running as root; the healthcheck feeds Compose's `depends_on: condition: service_healthy`.

### 22.4 `docker-compose.yml` (production)

```yaml
services:
  backend:
    build:
      context: ./backend
    restart: unless-stopped
    environment:
      NODE_ENV: production
      PORT: 3000
      MAX_SESSION_HOURS: ${MAX_SESSION_HOURS:-10}
      MAX_SESSIONS: ${MAX_SESSIONS:-200}
      MAX_TEXT_LENGTH: ${MAX_TEXT_LENGTH:-10000}
      MAX_CPS: ${MAX_CPS:-80}
      HEARTBEAT_INTERVAL_MS: ${HEARTBEAT_INTERVAL_MS:-15000}
      ALLOWED_ORIGINS: ${ALLOWED_ORIGINS}
      LOG_LEVEL: ${LOG_LEVEL:-info}
    expose:
      - "3000"
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }

  frontend:
    build:
      context: ./frontend
      args:
        VITE_API_URL: /api
        VITE_WS_URL: /ws
    restart: unless-stopped
    depends_on:
      backend:
        condition: service_healthy
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./docker/nginx/certs:/etc/nginx/certs:ro
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
```

### 22.5 `docker-compose.dev.yml`

```yaml
services:
  backend:
    build:
      context: ./backend
      target: build
    command: npm run dev          # tsx watch
    environment:
      NODE_ENV: development
      LOG_LEVEL: debug
      ALLOWED_ORIGINS: http://localhost:5173
      ALLOW_INSECURE_WS: "1"
    volumes:
      - ./backend/src:/app/src
    ports:
      - "3000:3000"

  frontend:
    build:
      context: ./frontend
      target: build
    command: npm run dev -- --host
    volumes:
      - ./frontend/src:/app/src
    ports:
      - "5173:5173"
```

Run with `docker compose -f docker-compose.yml -f docker-compose.dev.yml up`. Vite's dev server proxies `/api` and `/ws` to `backend:3000`, so no nginx is needed in development.

### 22.6 Nginx configuration essentials

```nginx
location /ws/ {
    proxy_pass http://backend:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_read_timeout 3600s;     # critical: idle WS must not be killed
    proxy_send_timeout 3600s;
}
```

Without `proxy_read_timeout`, nginx's 60-second default silently kills idle sessions. This is the single most common deployment bug in WebSocket projects and should be called out in the README.

### 22.7 `.env.example`

```bash
# Backend
PORT=3000
MAX_SESSION_HOURS=10
MAX_SESSIONS=200
MAX_TEXT_LENGTH=10000
MAX_CPS=80
HEARTBEAT_INTERVAL_MS=15000
PAIRING_CODE_TTL_MINUTES=10
ALLOWED_ORIGINS=https://control.example.edu
LOG_LEVEL=info

# Frontend (build-time)
VITE_API_URL=/api
VITE_WS_URL=/ws

# Agent (agent/.env on the target machine)
AGENT_SERVER_URL=wss://control.example.edu/ws/agent
AGENT_LOG_LEVEL=info
AGENT_ALLOW_INSECURE_WS=0
```

### 22.8 Why the agent is not containerised

The agent needs:

- **Access to the host's input subsystem** — `/dev/uinput` on Linux, or the Win32 message queue on Windows. A container would need `--privileged` and device mounts, and on Windows it is simply impossible.
- **Global keyboard hooks** — these operate on the host's input event stream, which a container does not see.
- **An X display / desktop session** — containers have no desktop session by default.
- **A visible GUI window** — the core safety requirement. Rendering a container's GUI on the host requires X socket forwarding and works only on Linux.

Containerising it would require disabling exactly the OS security boundaries this project promises not to touch. **The agent is therefore installed natively**, by one of two documented routes:

```bash
# Route A — from source (recommended, auditable)
git clone <repo> && cd remote-control-platform/agent
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python -m agent --server wss://control.example.edu/ws/agent

# Route B — single-file build (convenience)
pyinstaller --onefile --windowed --name remote-agent agent/__main__.py
./dist/remote-agent --server wss://control.example.edu/ws/agent
```

The README must state that Route A is preferred precisely because the user can read what they are running — which is consistent with the project's consent-first premise.

---

## 23. Repository Structure

```text
remote-control-platform/
│
├── frontend/                       # React dashboard (Vite + TS + Tailwind)
│   ├── src/
│   │   ├── components/
│   │   │   ├── PairingPanel.tsx
│   │   │   ├── StatusBar.tsx
│   │   │   ├── SessionTimer.tsx
│   │   │   ├── ControlSurface.tsx      # mouse/keyboard capture
│   │   │   ├── AutoTypePanel.tsx
│   │   │   ├── ConnectionHealth.tsx
│   │   │   ├── EventLog.tsx
│   │   │   └── ScreenPreview.tsx       # Year 3
│   │   ├── hooks/
│   │   │   ├── useWebSocket.ts         # connect, backoff, heartbeat
│   │   │   ├── useSession.ts           # state machine mirror
│   │   │   └── useInputCapture.ts      # throttling + normalisation
│   │   ├── lib/
│   │   │   ├── protocol.ts             # imported from shared/
│   │   │   └── api.ts                  # REST client
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── index.html
│   ├── tailwind.config.js
│   ├── vite.config.ts
│   ├── package.json
│   └── Dockerfile
│
├── backend/                        # Node.js relay server
│   ├── src/
│   │   ├── index.ts                    # bootstrap, graceful shutdown
│   │   ├── http/
│   │   │   ├── routes.ts                # /health /api/pair /api/session
│   │   │   └── middleware.ts            # rate limit, error handler
│   │   ├── ws/
│   │   │   ├── server.ts                # upgrade handling, origin check
│   │   │   ├── agentSocket.ts
│   │   │   ├── operatorSocket.ts
│   │   │   └── relay.ts                 # the message switch
│   │   ├── session/
│   │   │   ├── SessionManager.ts
│   │   │   ├── Session.ts
│   │   │   ├── stateMachine.ts          # legal transitions table
│   │   │   └── sweeper.ts               # expiry + heartbeat timeouts
│   │   ├── protocol/
│   │   │   ├── schemas.ts               # zod, one per message type
│   │   │   └── validate.ts
│   │   ├── security/
│   │   │   ├── tokens.ts                # generation + timingSafeEqual
│   │   │   ├── pairingCode.ts
│   │   │   └── rateLimiter.ts           # token buckets
│   │   ├── config.ts                    # env parsing with defaults
│   │   └── logger.ts
│   ├── tsconfig.json
│   ├── package.json
│   └── Dockerfile
│
├── agent/                          # Python target agent
│   ├── agent/
│   │   ├── __main__.py                  # CLI entry, arg parsing
│   │   ├── config.py
│   │   ├── state.py                     # SessionState + State enum
│   │   ├── network.py                   # asyncio WS client, backoff, heartbeat
│   │   ├── dispatcher.py                # the HANDLERS table
│   │   ├── executor.py                  # pynput input execution
│   │   ├── autotype.py                  # AutoTypeJob
│   │   ├── hotkeys.py                   # GlobalHotKeys registration
│   │   ├── ui.py                        # Tkinter status window
│   │   ├── capture.py                   # Year 3: mss screen capture
│   │   └── logging_setup.py
│   ├── requirements.txt
│   ├── pyproject.toml
│   └── README.md
│
├── shared/                         # Contract shared by all three parties
│   ├── protocol.md                      # human-readable spec (source of truth)
│   ├── protocol.ts                      # TS types for frontend + backend
│   ├── protocol.py                      # mirrored constants for the agent
│   └── VERSION                          # protocol version integer
│
├── docker/
│   ├── nginx/
│   │   ├── default.conf
│   │   └── certs/                       # .gitignored
│   └── scripts/
│       ├── gen-selfsigned-cert.sh
│       └── wait-for-healthy.sh
│
├── docs/
│   ├── architecture.md
│   ├── protocol-reference.md
│   ├── security-model.md
│   ├── deployment.md
│   ├── agent-setup-windows.md
│   ├── agent-setup-linux.md
│   ├── benchmarks/                      # raw measurement data + plots
│   └── diagrams/                        # .mmd sources
│
├── tests/
│   ├── backend/                         # Vitest unit + integration
│   ├── agent/                           # pytest
│   ├── e2e/                             # Playwright + a headless mock agent
│   ├── load/                            # k6 / custom agent-swarm harness
│   └── manual/
│       └── checklist.md                 # the manual test matrix (§24.3)
│
├── docker-compose.yml
├── docker-compose.dev.yml
├── .env.example
├── .gitignore
├── README.md
└── PROJECT_PLAN.md
```

### 23.1 Directory purposes

| Directory | Purpose | Why it is separate |
|---|---|---|
| `frontend/` | The operator dashboard SPA | Independent build toolchain and Docker image |
| `backend/` | The relay server | The only component holding authority over sessions |
| `agent/` | The target-side program | Different language and runtime; never containerised; distributed separately |
| `shared/` | The protocol contract in three forms | **Prevents drift.** The three implementations must agree; `protocol.md` is the source of truth and the TS/Py files are generated or hand-mirrored from it. Protocol bugs are the most expensive bugs in this project. |
| `docker/` | Deployment glue: nginx config, cert scripts | Keeps infrastructure out of application directories |
| `docs/` | Architecture, protocol reference, security model, benchmark data | Doubles as the raw material for the final report and the research-paper component |
| `tests/` | Unit, integration, e2e, load, and the manual checklist | Cross-cutting; the e2e and load suites exercise all three components together and belong to none of them |

**Monorepo rather than three repos**, because the three components share one protocol that changes together. A protocol change should be one commit touching all three, reviewable as a unit. Separate repos would require version negotiation between components that always deploy together — pure overhead at this scale.

---

## 24. Testing Strategy

### 24.1 Unit tests

**Backend (Vitest):**

| Target | Cases |
|---|---|
| `SessionManager` | create returns unique IDs and codes; `get` on unknown ID; pairing consumes the code exactly once; second pair attempt fails with `ALREADY_PAIRED`; destroy is idempotent; `MAX_SESSIONS` enforced |
| `stateMachine` | every legal transition succeeds; **every illegal transition is rejected** (a full 7×7 matrix test); `STOPPED` and `EXPIRED` are terminal |
| `schemas` (validator) | each message type accepts a valid sample; rejects missing `type`, wrong `v`, coordinates out of range, text over 10,000, `key` outside the enum, unknown `action`, extra unknown fields, oversized frame |
| `tokens` | 32-byte length; two calls never collide across 100k samples; comparison is constant-time |
| `pairingCode` | correct alphabet; 6 chars; uniform-ish distribution across 100k samples; collision handling regenerates |
| `rateLimiter` | bucket refills at the stated rate; burst is allowed then blocked; buckets are per-session, not global |
| `sweeper` | expires a session exactly at `expiresAt`; destroys a session whose heartbeat is 121 s old; leaves healthy sessions alone |
| Timer arithmetic | `remainingMs` never negative; monotonic clock used; a system-clock change of −5 h does not extend the session |

**Agent (pytest):**

| Target | Cases |
|---|---|
| `SessionState` | `is_active()` is false in each of the six non-`ACTIVE` states; false when `connected` is false; false when past expiry; thread-safe under 1,000 concurrent reads/writes |
| `dispatcher` | unknown type is rejected and logged; every whitelisted type routes to the right handler; a handler raising does not kill the thread |
| `executor` | rejects every action when not active (**the single most important test in the project**); unknown action raises; coordinates map correctly for 1920×1080 and 1366×768; `release_all` empties both held sets; `key_tap` releases modifiers even when the tap raises |
| `AutoTypeJob` | completes a 100-char string; pause preserves index; resume continues from index; stop aborts; `is_active()` going false mid-job aborts it; newline and tab mapping; control characters skipped; `cps` clamped to `MAX_CPS`; measured throughput within ±20% of requested |
| `hotkeys` | each of the four callbacks produces the right transition from each permitted source state; `F` works from all seven states; a callback that raises is caught; callbacks complete in < 5 ms (timed assertion) |
| Reconnect logic | backoff sequence is correct with jitter bounds; resume downgrades `ACTIVE` to `PAUSED`; a failed resume creates a new session |
| Idempotency | a repeated `requestId` returns the cached ack and does not re-execute; the set is bounded at 500 |

Coverage target: **85% on `backend/src/session`, `backend/src/protocol`, `agent/agent/state.py`, `agent/agent/executor.py`, and `agent/agent/autotype.py`.** Other modules are best-effort. Chasing coverage on UI code is not a good use of time.

### 24.2 Integration tests

| Test | Setup | Assertion |
|---|---|---|
| Browser ↔ Backend | Real backend, `ws` client acting as an operator | Pair → attach → receive snapshot → heartbeat → detach cleanly |
| Backend ↔ Agent | Real backend, a **mock agent** (Python, same network layer, executor replaced by a recording stub) | `agent_hello` → `session_created` → commands arrive intact → acks return |
| Full command flow | Real backend + mock agent + mock operator | Operator sends `auto_type`; the mock executor records the exact string, speed, and per-character timing; verify no mutation in transit |
| Session expiry | Backend with `MAX_SESSION_HOURS=0.001` (3.6 s) | Both sockets close with 4003 within 500 ms of the deadline |
| Cross-session isolation | Two sessions A and B | Operator A sending `sessionId: B` gets an error and does **not** reach agent B |
| Duplicate suppression | Same `requestId` twice | Mock executor records exactly one execution |
| Rate limiting | 200 mouse moves in 1 s | ≤ 60 forwarded; no crash; session survives |
| Reconnect | Kill the agent socket mid-session | Agent reconnects within 5 s; state is `PAUSED`, not `ACTIVE` |
| Backend restart | Restart the backend process | Agent obtains a new session with a new pairing code; operator is told to re-pair |
| Origin rejection | WS upgrade with a disallowed `Origin` | Connection refused |

The **mock agent** is the most valuable piece of test infrastructure in this project. It shares the agent's real network and state code but stubs out `pynput`, so integration and load tests can run headlessly in CI without moving a real cursor. Build it in Year 1.

### 24.3 Manual test checklist

Run before every milestone demo. Record pass/fail and notes in `tests/manual/checklist.md`.

| # | Test | Expected |
|---|---|---|
| M1 | Launch agent, read the pairing code, pair from the browser | Paired in < 10 s; target info correct |
| M2 | Click Start | Indicator turns red and flashes; state `ACTIVE` on both ends |
| M3 | Move the mouse on the control surface | Target cursor tracks; no drift at the screen edges |
| M4 | Left, right, double click; scroll up/down | All register in the target application |
| M5 | Type into the control surface | Characters appear; modifiers (Shift, Ctrl) behave |
| M6 | Auto Type 500 chars at Normal | Text appears exactly, in order, no missing characters; progress bar tracks |
| M7 | Auto Type at Fast into a slow app (e.g. an IDE) | Either complete, or the character loss is documented; never a crash |
| M8 | Auto Type, then Pause mid-way | Typing halts within ~1 char; index preserved |
| M9 | Resume the auto-type | Continues from the exact stopping point; no duplicated characters |
| M10 | Stop the auto-type | Halts; remaining text discarded |
| M11 | `Ctrl+Alt+P` on the target | Control stops within 200 ms; indicator orange; dashboard shows Paused |
| M12 | Send input while paused | Nothing happens on the target; dashboard shows a "paused" toast |
| M13 | `Ctrl+Alt+R` on the target | Control resumes |
| M14 | `Ctrl+Alt+S` from `READY` | Control starts without an operator command |
| M15 | **`Ctrl+Alt+F` during active auto-typing** | **Typing halts within 200 ms; session ends; operator sees "ended by target"** |
| M16 | `Ctrl+Alt+F` while a modifier key is held by the remote side | No stuck modifier on the target afterwards |
| M17 | Click the STOP button in the status window | Identical to M15 |
| M18 | Try to close the status window with the X | Session stops; window closes; no orphaned control |
| M19 | Unplug the target's network mid-session | Agent pauses in < 30 s; hotkeys still work; reconnects on replug; comes back `PAUSED` |
| M20 | Refresh the browser | Control auto-pauses; re-pairing works |
| M21 | Close the browser tab entirely | Agent pauses within 60 s |
| M22 | Restart the backend container | Both sides recover to a usable state with a clear message |
| M23 | Restart the agent | Old session is cleaned up; a new code is issued |
| M24 | **10-hour expiry** (run with `MAX_SESSION_HOURS=0.02` for a 72-second test, then once for real overnight) | Session ends exactly at the cap; both sides show "expired" |
| M25 | Pair with an already-used code | Rejected with a clear message |
| M26 | Two browsers pairing with the same session | Second is rejected with 4006 |
| M27 | Run the agent on Windows and on Ubuntu/X11 | Feature parity; note any differences |
| M28 | Run the agent on Wayland | Blocked at startup with a clear explanatory message — not a silent failure |

### 24.4 Load testing (Year 4)

A harness in `tests/load/` spawns *N* mock agents in a single process (asyncio, no `pynput`) plus *N* mock operators, drives a realistic message mix, and records latency percentiles, backend CPU/RSS, and bandwidth at N = 10, 25, 50, 100, 150. This produces the data for §26 and for the performance chapter of the report.

---

## 25. Performance Benchmarks & Metrics

| # | Metric | Definition | How to measure | Target |
|---|---|---|---|---|
| P1 | **Command latency** | Operator button press → agent executes | Operator stamps `ts` on send; agent stamps `executedAt` in the ack; latency = `executedAt − ts`. Clocks synced via NTP; report the RTT/2 estimate as a cross-check | LAN p95 < 60 ms; WAN p95 < 200 ms |
| P2 | **Auto-typing latency** | `auto_type` sent → first character appears | Ack `executedAt` for the first character; visually confirmed against a screen recording at 60 fps for a sample | < 150 ms LAN |
| P3 | **Auto-typing accuracy & throughput** | Characters delivered ÷ characters sent; measured cps | Type a known 5,000-char string into a text editor; diff the file against the source; derive cps from progress timestamps | ≥ 99.9% accuracy at 20 cps; ≥ 99% at 60 cps |
| P4 | **WebSocket stability** | Unintended disconnects per agent-hour | Count `disconnected` log events with `wasClean:false` over a 10-hour soak of 10 agents | < 0.1 per agent-hour |
| P5 | **Backend CPU** | % of one core at steady state | `docker stats --no-stream` sampled every 5 s during the load test; also `perf`/`clinic.js` flamegraph for the 100-agent case | < 25% of one core at 100 agents |
| P6 | **Backend RAM** | RSS | `docker stats`; plot RSS vs agent count to derive per-session cost; run 3 hours to check for leaks | < 350 MB at 100 agents; flat slope over time |
| P7 | **Agent CPU** | % of one core, idle and active | `psutil.Process().cpu_percent()` sampled internally every 5 s and logged | < 1% idle; < 5% during auto-typing |
| P8 | **Agent RAM** | RSS | `psutil.Process().memory_info().rss` | < 80 MB; stable over 10 hours |
| P9 | **Network bandwidth** | Bytes/s per session, both directions | Instrument the backend to count bytes per socket; also verify with `iftop`/`nethogs` on the host | Control-only: < 10 kbps per agent |
| P10 | **Max simultaneous agents** | Largest N where p95 latency stays < 200 ms and no socket is dropped for 30 min | Ramp the load harness: 10 → 25 → 50 → 100 → 150 → failure | ≥ 100 on 2 vCPU / 2 GB |
| P11 | **Reconnection time** | Socket loss → session usable again | Agent logs `disconnected` and `session_resumed`; take the delta. Induce loss with `iptables -A OUTPUT -p tcp --dport 443 -j DROP` for a fixed window | < 10 s for outages under 30 s |
| P12 | **Session startup time** | Agent launch → pairing code displayed; and code entered → `READY` on the dashboard | `performance.now()` in the browser; monotonic timestamps in the agent | < 3 s and < 2 s respectively |
| P13 | **Screen streaming FPS** *(Year 3)* | Frames/s actually received and rendered | Sequence numbers in `screen_frame`; count received vs sent per 10-second window; also count dropped frames | ≥ 2 fps sustained at 1280×720 |
| P14 | **Screen frame latency** *(Year 3)* | Capture timestamp → rendered in the browser | `capturedAt` in the frame vs `performance.now()` at paint; verify against a millisecond clock displayed on the target screen and photographed alongside the operator screen | < 400 ms |
| P15 | **Emergency stop latency** | `Ctrl+Alt+F` press → last input action executed | High-speed screen capture (240 fps phone camera) of the target during active auto-typing; count frames between keypress and last character | < 200 ms |

### 25.1 Benchmark methodology notes

- **Every figure is a distribution, not a single number.** Report p50, p95, p99, and max over at least 1,000 samples. A mean latency hides exactly the stalls that make a remote tool feel broken.
- **Three environments**, reported separately: (a) all on one machine (loopback), (b) LAN, (c) VPS over the internet. The loopback numbers isolate software cost from network cost.
- **Raw CSVs committed to `docs/benchmarks/`** with the harness that produced them, so results are reproducible. This is what elevates the final report from description to evidence.
- **P15 deserves special care.** It is the project's core safety claim, and measuring it with a high-frame-rate camera is both rigorous and demonstrable in a viva.

---

## 26. Scalability Plan

### 26.1 Traffic model per agent (control only)

| Message | Frequency | Size on the wire | Bytes/s |
|---|---|---|---|
| Heartbeat (agent→server→operator) | 1 per 15 s, both directions | ~140 B | ~19 |
| WS ping/pong | 1 per 20 s | ~8 B | ~1 |
| `input.mouse_move` during active use | 30/s (throttled), 20% duty cycle | ~130 B | ~780 |
| `input` other (clicks, keys) | ~2/s active | ~150 B | ~60 |
| `auto_type` + progress | occasional | ~1 KB + 200 B/250 ms | ~200 during a job |
| `state` / `ack` | low | ~180 B | ~50 |

**Steady-state estimate: ~1 KB/s per actively-controlled agent, and about 25 B/s for an idle `READY` agent.** Since a relay doubles traffic (in and out), budget **~2 KB/s of server bandwidth per active agent.**

### 26.2 Sizing table

| Agents | WS connections (agents + operators) | Peak msg/s (assume 30% actively controlled) | Backend CPU | Backend RAM | Bandwidth (control only) | Recommended server |
|---|---|---|---|---|---|---|
| **10** | 20 | ~100 | < 2% of one core | ~120 MB | ~60 kbps | Laptop, or 1 vCPU / 512 MB VPS |
| **25** | 50 | ~250 | ~4% | ~150 MB | ~150 kbps | 1 vCPU / 1 GB VPS |
| **50** | 100 | ~500 | ~9% | ~210 MB | ~300 kbps | 1 vCPU / 1 GB VPS |
| **100** | 200 | ~1,000 | ~18% | ~320 MB | ~600 kbps | **2 vCPU / 2 GB VPS** |
| *150 (beyond target)* | 300 | ~1,500 | ~28% | ~430 MB | ~900 kbps | 2 vCPU / 2 GB still adequate |

Basis for these numbers, all verifiable in the load test:

- Node's `ws` uses roughly **80–150 KB per connection** (socket buffers, per-connection objects, TLS state if terminated in Node; less when nginx terminates TLS).
- Session objects are ~2 KB each including the bounded `requestId` set.
- JSON parse + zod validate of a ~150-byte frame costs roughly **8–20 µs**. At 1,000 msg/s that is **~2% of one core** for parsing — the rest of the CPU budget is socket I/O and the event loop.
- Baseline Node process with dependencies: **~80 MB RSS**.

**Headroom conclusion: the 100-agent target is comfortably within a 2 vCPU / 2 GB VPS, using well under a quarter of one core.** The bottleneck at this scale is not the backend; it is the operator's ability to pay attention to more than a few machines.

### 26.3 With screen streaming enabled (Year 3)

Screen streaming changes the picture entirely and is the only real scaling risk.

| Concurrent previews (3 fps, 1280×720, q60) | Server bandwidth (in + out) | Verdict |
|---|---|---|
| 1 | ~4.4 Mbps | Fine anywhere |
| 3 | ~13 Mbps | Fine on most VPS plans |
| 10 | ~44 Mbps | Needs a good link; approaching the limit of a typical 100 Mbps shared port |
| 25 | ~110 Mbps | **Exceeds a typical VPS.** Not supported |

Mitigations, in order of implementation:

1. **Preview on demand only** — capture starts when a panel opens and stops when it closes (already an architectural rule, §18.2).
2. **Default 2 fps, quality 50, 960-px width.** Raise only on request.
3. **Skip unchanged frames** via a fast hash of the downscaled image. Idle desktops then cost almost nothing.
4. **Cap concurrent previews** with a config value (`MAX_CONCURRENT_PREVIEWS=5`), returning a clear error beyond it.
5. **Year 4: move video to WebRTC peer-to-peer**, so frames bypass the relay entirely and the server pays only signalling cost. This is the correct long-term answer and a strong research result.

### 26.4 Beyond 100 agents (documented, not implemented)

If the project ever needed 500+ agents, the migration path is: add Redis for the session registry and pub/sub, make the backend stateless with respect to session storage, run N backend replicas behind nginx with `ip_hash` or a sticky cookie, and route operator-to-agent messages through Redis pub/sub when the two sockets land on different instances. **Roughly 300 extra lines.** Documenting this path — and explaining why it is *not* built — is a better report section than building it.

---

## 27. 4-Year Roadmap

### Year 1 — Foundation

**Learning goals:** TCP/IP and HTTP fundamentals; the WebSocket handshake and framing; JavaScript/TypeScript; React and component state; Node.js and the event loop; Python threading and asyncio; Git branching and PRs; Docker images, layers, and Compose.

**Build goals — a working "hello, I'm connected" system:**

| Semester | Deliverable |
|---|---|
| S1 | Static React dashboard with a mock state. Express server with `/health`. Python script that opens a WebSocket and prints received messages. Git repo with the full directory structure. |
| S2 | Real end-to-end connection: agent connects, backend creates a session and returns a pairing code, browser pairs and sees live target info (hostname, OS, screen) and a heartbeat-driven "connected" indicator with a live RTT display. Tkinter status window showing state. Dockerfiles for frontend and backend; `docker compose up` works. `shared/protocol.md` v1 drafted. |

**Explicit non-goal for Year 1: no input control at all.** Getting the connection, session lifecycle, and pairing solid first is worth more than a premature demo of a moving mouse.

**Year 1 milestone demo:** launch the agent on one laptop, pair from a browser on another, watch the status window and dashboard stay in sync, unplug the network and watch both sides handle it correctly.

### Year 2 — Core Remote Control (the V1 system)

| Semester | Deliverable |
|---|---|
| S3 | Full protocol implemented with zod validation and acks. Session state machine on both sides with the transition table enforced. Mouse control (move, click, scroll) with normalised coordinates. Keyboard control with the closed key enum. Global hotkeys `Ctrl+Alt+S/P/R/F`. Pause/resume semantics including modifier release. |
| S4 | Auto Type panel end-to-end with speed control, pause/resume/stop, progress reporting, and the 80 cps ceiling. 10-hour expiry with all three enforcers. Reconnection with backoff and `agent_resume`. Rate limiting. Full unit + integration test suites. Mock agent harness. Production Docker Compose with nginx and TLS. README and setup docs for Windows and Linux. |

**Year 2 milestone: V1 is complete and meets every item in the Definition of Done (§31).** This is the version to demo, document, and, if desired, submit as a mini-project. Everything after this is enhancement and research.

### Year 3 — Advanced Features

| Semester | Deliverable |
|---|---|
| S5 | Screen preview via JPEG-over-WebSocket: `mss` capture thread, downscale + encode, frame-diff skipping, back-pressure, on-demand start/stop, preview panel in the dashboard. Multi-target dashboard: session list, switching, per-session status cards. |
| S6 | Reliability work: seamless operator re-attach after refresh (token survival), smarter backoff, optional command replay-safety improvements. Metrics endpoint (`/metrics`, Prometheus text format) exposing session counts, message rates, and latency histograms. Performance optimisation informed by profiling. Begin WebRTC spike as a parallel video path. |

**Year 3 milestone: control 5+ machines from one dashboard with live previews, and a measured comparison of JPEG streaming against a WebRTC prototype.**

### Year 4 — Research, Optimisation, Final Product

| Semester | Deliverable |
|---|---|
| S7 | Full benchmark campaign: P1–P15 across loopback, LAN, and WAN, at 10/25/50/100/150 agents, with raw data and plots in `docs/benchmarks/`. Load-test harness finalised. Failure testing: network partitions, backend kills, agent crashes, clock changes, resource exhaustion. Formal security analysis against the threat model, with a written justification of what was *not* built. |
| S8 | Final architecture documentation. Production deployment with TLS and a real domain. Final report. Research-paper-style write-up (strongest candidate topic: *"Latency and bandwidth trade-offs between relay-based JPEG streaming and peer-to-peer WebRTC for low-frame-rate remote assistance"*). Presentation and live demo. Optional: release the agent as a signed, documented build. |

**Year 4 milestone: a deployed, measured, documented system with original performance data and a defensible security analysis.**

### 27.1 Roadmap risk note

The most common failure mode for a multi-year student project is trying to build Year 3 features in Year 2. **Year 2's V1 must be finished, tested, and demoed before any screen-sharing code is written.** A complete small system beats a broken large one in every evaluation, and V1 is independently useful.

---

## 28. Academic Deliverables

| # | Deliverable | Contents | Due |
|---|---|---|---|
| 1 | **Problem statement** | §2 of this document, expanded with a survey of how lab instructors currently handle bulk text entry and remote help | Year 1 S1 |
| 2 | **Objectives** | §3, with measurable success criteria | Year 1 S1 |
| 3 | **Literature survey** | VNC/RFB protocol (RFC 6143), RDP architecture, WebRTC (RFC 8825 family), RustDesk and Apache Guacamole architectures, Rustdesk's relay model, academic work on remote input latency perception (the ~100 ms threshold), and WebSocket vs polling performance studies | Year 1 S2 |
| 4 | **Existing system analysis** | TeamViewer, AnyDesk, RustDesk, Guacamole, TightVNC, Chrome Remote Desktop — compared on architecture, consent model, transparency, footprint, and bulk-typing capability. Identify the specific gap this project fills | Year 1 S2 |
| 5 | **Proposed system** | §7–§9: relay architecture, three components, consent-first design, auto-typing as a first-class feature | Year 1 S2 |
| 6 | **Functional requirements** | §5, as numbered, traceable requirements | Year 2 S3 |
| 7 | **Non-functional requirements** | §6, with measurement methods linked to §25 | Year 2 S3 |
| 8 | **System architecture** | §7–§9 with all Mermaid diagrams rendered | Year 2 S3 |
| 9 | **Session/state design** | §12 state machine, §9.5 session object, plus the explicit "why no database" argument from §10.3 | Year 2 S3 |
| 10 | **Communication protocol** | §11 and §14 as a complete protocol reference document (`docs/protocol-reference.md`) | Year 2 S4 |
| 11 | **Security model** | §19 including the threat table and the explicit non-goals justification | Year 2 S4 |
| 12 | **Implementation** | Annotated walkthrough of the key modules: state machine, executor gate, hotkey path, auto-type job, relay switch | Year 2 S4 / Year 4 |
| 13 | **Testing report** | §24 results: coverage figures, the full 7×7 transition matrix result, the manual checklist with pass/fail, and defect log | Year 2 S4, updated Year 4 |
| 14 | **Performance analysis** | §25 raw data, distributions, plots, and interpretation across three network environments and five load levels | Year 4 S7 |
| 15 | **Limitations** | §30, stated honestly — Wayland, elevated windows, macOS permissions, single-process state, no persistence | Year 4 S7 |
| 16 | **Future scope** | §29 | Year 4 S8 |
| 17 | **Final report** | All of the above, formatted to institutional guidelines, typically 60–100 pages | Year 4 S8 |
| 18 | **Presentation** | 20–25 slides: problem, gap, architecture, safety design, results, demo, limitations | Year 4 S8 |
| 19 | **Live demo** | Two machines; pair, control, auto-type, emergency stop, expiry (with a shortened cap), reconnection. **Rehearse the failure cases — they demo better than the happy path** | Year 4 S8 |
| 20 | **Research-style paper** | 6–8 pages on the streaming comparison or on emergency-stop latency guarantees in consent-based remote control | Year 4 S8 |

---

## 29. Future Scope

Listed as possibilities, none mandatory. Each is scoped and its cost noted honestly.

| Feature | Description | Effort | Risk / caveat |
|---|---|---|---|
| **Authentication** | Operator accounts with password or OAuth, replacing pure pairing codes | Medium | Contradicts the current "no auth" constraint; only worth it if the deployment becomes multi-user |
| **Role-based access** | Viewer vs controller vs admin roles | Medium | Requires auth first |
| **Multiple operators per session** | One controller plus several read-only viewers | Medium | Needs an explicit control-token handoff protocol to avoid input conflicts |
| **Persistent sessions** | Sessions surviving a backend restart | Low–Medium | SQLite; tempting but conflicts with the ephemerality that makes the security model simple |
| **Audit logs** | Durable record of who controlled what, when, and for how long | Low | SQLite; genuinely valuable in an institutional deployment |
| **File transfer** | Send a file to the target | Medium | **Significantly widens the security surface.** Would need a strict allowlisted destination directory, size caps, and explicit per-transfer target-side confirmation |
| **Clipboard synchronisation** | Share clipboard contents both ways | Low | Privacy-sensitive — clipboards often hold passwords. Must be opt-in per session, with a visible indicator, and never automatic |
| **WebRTC screen sharing** | P2P video path | High | The strongest Year 4 research direction |
| **Remote audio** | One-way audio from the target | Medium | Rarely needed for this use case |
| **Mobile dashboard** | Responsive or native operator app | Medium | Control surface gestures on touch are genuinely hard; auto-typing works well on mobile though |
| **Cloud deployment** | Managed hosting with autoscaling | Medium | Needs the Redis migration from §26.4 first |
| **Team/organisation management** | Machine groups, shared inventories | High | Product territory, not academic |
| **End-to-end encryption** | Encrypt payloads so the relay cannot read typed text | Medium–High | Genuinely interesting: exchange keys during pairing (the code becomes a short-authenticated-string), encrypt payloads client-side, leave only routing metadata to the relay. **Would neutralise threat T2 even against a compromised server** and makes an excellent research topic |
| **Fine-grained permissions** | Target user allows typing but not mouse, or allows only specific applications | Medium | Application-scoping is hard to do reliably across OSes; a simple capability toggle (typing-only mode) is achievable and useful |
| **Session recording** | Record the event stream for later replay | Low–Medium | Privacy-sensitive; must be disclosed to the target and indicated visually |
| **Scheduled/unattended sessions** | Pre-authorised sessions | — | **Deliberately excluded permanently.** It would break the consent model that defines the project |

---

## 30. Risks and Limitations

### 30.1 Technical limitations (accepted and documented)

| # | Limitation | Impact | Mitigation / stance |
|---|---|---|---|
| L1 | **Wayland blocks global hotkeys and synthetic input** | The agent cannot run on Wayland desktops (default on Ubuntu 22.04+, Fedora) | Detect at startup and refuse with a clear message telling the user to log into an X11 session. **Do not attempt any workaround** — Wayland's restriction is a security feature. Document as a known limitation |
| L2 | **Windows UAC: a non-elevated agent cannot send input to elevated windows** | Control silently stops working over Task Manager, UAC prompts, etc. | Document clearly. The agent detects when its input has no effect over a foreground window and warns. Running the agent elevated is the user's explicit choice, not a default |
| L3 | **macOS requires Accessibility and Input Monitoring permissions** | Agent cannot function until granted | Detect the missing permission, show instructions, link to System Settings. Never bypass |
| L4 | **Backend restart loses all sessions** | Users must re-pair | Accepted by design. Documented. SQLite persistence listed under Future Scope |
| L5 | **Single backend process** | No HA; a crash ends every session | Accepted below 100 agents. `restart: unless-stopped` in Compose brings it back in ~2 s. Migration path documented in §26.4 |
| L6 | **No protection against a malicious operator** | An authorised operator can do anything a local user could | Inherent to the feature. Mitigated by visibility and instant revocation, not by restriction. Stated openly in the report |
| L7 | **Auto-typing depends on the focused window** | If focus changes mid-job, text lands in the wrong place | Mitigated by "Retry from index N", by visible progress, and by recommending Slow speed for unfamiliar applications. **The agent deliberately does not force or lock window focus** — that would be hostile to the local user |
| L8 | **Character loss at high typing speeds** | Some applications drop keystrokes above ~60 cps | 80 cps hard ceiling; jitter; accuracy measured and reported in P3 |
| L9 | **Antivirus may flag the PyInstaller build** | Users may be blocked from running the agent | Recommend running from source as the primary route. If flagged, instruct the user to inspect the source and whitelist explicitly. **Never attempt evasion** |
| L10 | **Relay adds a network hop** | +10–40 ms vs P2P | Accepted; justified in §7.2. Quantified in the Year 4 benchmarks |
| L11 | **No NAT traversal needed, but a public backend is required** | Both parties must reach the server | Fine for a lab or a small VPS deployment |
| L12 | **Clock skew between operator and agent** | One-way latency measurements are imprecise | Use NTP; report RTT/2 alongside one-way figures and state the uncertainty |

### 30.2 Project risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | **Scope creep — starting screen sharing before V1 is finished** | **High** | High | The roadmap gate in §27.1. V1 must pass the §31 Definition of Done before any Year 3 code is written |
| R2 | Protocol drift between the three components | Medium | High | `shared/` as the single source of truth; a `v` field with mismatch rejection; integration tests run in CI on every PR |
| R3 | Losing months to cross-platform input quirks | Medium | Medium | Target **Windows + Linux/X11 only** for V1. Declare macOS best-effort. Timebox any single platform bug to one week |
| R4 | Academic time pressure crowding out the project | High | Medium | The phased structure means each year ends at a demonstrable state. Even Year 1 alone is a presentable mini-project |
| R5 | Hotkey listener conflicts with another application's global hotkey | Low | Medium | Make the four combinations configurable via a config file; detect registration failure and report it |
| R6 | The tool is misused as a covert RAT | Low | **High (ethical)** | The design actively prevents it: no persistence, no hidden mode, permanent visible indicator, source-auditable agent, no shell, no file access. **Document this as a deliberate design constraint in the report** — it is a genuine contribution, not boilerplate |
| R7 | Benchmarks produce unimpressive or noisy numbers | Medium | Low | Honest negative results are valid results. Report distributions and explain the causes; a well-explained bottleneck is better than a flattering average |
| R8 | Dependency rot over four years (`pynput`, `ws`, React majors) | Medium | Medium | Pin versions in lockfiles; schedule one deliberate upgrade window per year; keep the dependency count small (currently under 15 direct dependencies across all three components) |
| R9 | Data loss / repo loss | Low | High | Git with a remote from day one; tag each milestone; back up `docs/benchmarks/` separately since raw measurement data is irreproducible |

---

## 31. Definition of Done — V1

V1 (end of Year 2) is complete when **every** statement below is verifiably true.

### Functional

- [ ] A user launches the agent manually and sees a status window with a 6-character pairing code within 3 seconds.
- [ ] An operator pairs from a browser using that code and sees the target's hostname, OS, and screen resolution.
- [ ] The pairing code cannot be reused and expires after 10 minutes.
- [ ] The operator can start, pause, resume, and stop the session, and every transition is reflected on both ends within 500 ms.
- [ ] Mouse move, left/right/middle click, double click, and scroll work on both Windows and Linux/X11.
- [ ] Keyboard key press, release, and modifier-combination tap work on both platforms.
- [ ] The Auto Type panel types a 5,000-character block with ≥ 99.9% accuracy at 20 cps.
- [ ] Auto-type pause preserves position; resume continues with no duplicated or lost characters; stop discards the remainder.
- [ ] Typing speed is selectable and hard-capped at 80 cps on both backend and agent.
- [ ] `Ctrl+Alt+S`, `Ctrl+Alt+P`, `Ctrl+Alt+R`, and `Ctrl+Alt+F` all work from every applicable state.
- [ ] `Ctrl+Alt+F` ends all control within 200 ms, **measured**, even during active auto-typing.
- [ ] The STOP button and the window close handler behave identically to `Ctrl+Alt+F`.
- [ ] The status window is always visible while the agent runs and is unmistakably red while `ACTIVE`.
- [ ] No held key or mouse button survives a pause or stop.
- [ ] The session terminates at exactly 10 hours, verified both with a shortened cap and once overnight for real.
- [ ] Dashboard shows elapsed time, remaining time, connection state, and RTT, all live.

### Safety and security

- [ ] `grep -rE "subprocess|os\.system|\beval\(|\bexec\(|__import__" agent/` returns nothing, and this check runs in CI.
- [ ] No protocol message exists that reads, writes, or lists a file.
- [ ] The agent has no installer, no auto-start, and no persistence mechanism of any kind.
- [ ] Every message is schema-validated; malformed messages are rejected and three violations close the socket.
- [ ] Operator A cannot send a command into session B (integration test proves it).
- [ ] Tokens never appear in logs; session IDs are truncated to 8 characters.
- [ ] Auto-typed text content is never written to any log.
- [ ] Rate limits are enforced and tested.
- [ ] Production deployment uses TLS; the agent refuses plain `ws://` to a non-localhost host unless explicitly overridden.
- [ ] WebSocket `Origin` is validated against an allowlist.

### Reliability

- [ ] Agent auto-pauses on socket loss and never returns to `ACTIVE` without a deliberate human action.
- [ ] Agent reconnects automatically and resumes its session within 10 seconds for outages under 30 seconds.
- [ ] Backend restart leaves both sides in a clearly explained, recoverable state.
- [ ] Browser refresh or tab close auto-pauses the target.
- [ ] A duplicate `requestId` is never executed twice.
- [ ] A 3-hour soak with 10 agents shows no memory growth and no unintended disconnects.

### Engineering

- [ ] `docker compose up` starts a working system from a clean checkout.
- [ ] `docker compose -f docker-compose.yml -f docker-compose.dev.yml up` gives hot-reloading development.
- [ ] Unit test coverage ≥ 85% on the session, protocol, state, executor, and autotype modules.
- [ ] The full 7×7 state-transition matrix is tested, including every illegal transition.
- [ ] Integration tests cover browser↔backend, backend↔agent, and the full command flow, and run in CI.
- [ ] The manual checklist (M1–M28) has been executed and recorded with all items passing or with documented, accepted exceptions.
- [ ] `shared/protocol.md` matches the implementation, and the TS and Python mirrors agree.
- [ ] README lets a new developer run the system locally in under 15 minutes.
- [ ] Agent setup guides exist for Windows and Linux, including the Wayland limitation.

---

## 32. Step-by-Step Implementation Order

Each step is independently testable. **Do not start a step until the previous one demonstrably works.** The order is chosen so that the riskiest unknowns (input control, hotkeys) are proven early on a small scale, while the safety-critical paths are built before the features that need them.

### Phase A — Skeleton (Year 1 S1)

1. Create the monorepo with the §23 directory structure, `.gitignore`, and a README stub. Initialise Git with a remote.
2. Backend: Express + TypeScript, `GET /health` returning the §13.2 shape. Add `config.ts` reading env vars with defaults.
3. Frontend: Vite + React + TS + Tailwind. A single page that fetches `/health` and displays it.
4. Agent: a Python script that prints its hostname, OS, and screen resolution and exits.
5. Write `shared/protocol.md` v1 — the envelope and the first four message types only (`agent_hello`, `session_created`, `heartbeat`, `error`). Mirror it in `protocol.ts` and `protocol.py`.

### Phase B — Connection (Year 1 S2)

6. Backend: add the `ws` server on `/ws/agent`. Log connect and disconnect. No sessions yet.
7. Agent: add the asyncio WebSocket client. Connect, send `agent_hello`, print whatever comes back.
8. Backend: implement `SessionManager.create()` — UUID, pairing code, both tokens, `expiresAt` — and reply with `session_created`.
9. Agent: store the session details; print the pairing code to the console.
10. Backend: add `POST /api/pair` and the `/ws/operator` endpoint with token validation and `Origin` checking.
11. Frontend: pairing screen → `POST /api/pair` → open the operator WebSocket → display the target info.
12. Both directions: implement the application heartbeat and WS ping/pong. Display RTT and last-heartbeat age in the dashboard.
13. Agent: build the Tkinter status window showing state, code, and connection status. **Get this working before any control code exists** — the indicator must never be an afterthought.
14. Backend: implement the expiry sweeper and per-session timer. Test with `MAX_SESSION_HOURS=0.001`.
15. Agent: reconnection with exponential backoff and `agent_resume`.
16. Write the Dockerfiles and both Compose files. Verify `docker compose up` end-to-end.

**Checkpoint:** Year 1 milestone demo. No input control yet, and that is correct.

### Phase C — Safety before capability (Year 2 S3, first half)

17. Agent: implement `SessionState` with the full enum, the `RLock`, and `is_active()`. Unit-test all seven states.
18. Backend: implement `stateMachine.ts` with the legal-transition table. Unit-test the full 7×7 matrix.
19. Agent: register the four global hotkeys. **Wire `Ctrl+Alt+F` first**, before `S`, `P`, or `R`. Verify the stop path works before anything exists that needs stopping.
20. Agent: implement `release_all()` and the STOP button, and wire the window-close handler to the same path.
21. Backend + frontend: `session_start`, `session_pause`, `session_resume`, `session_stop` messages, with acks and state broadcasting. Dashboard buttons and state badge.
22. Verify the full state machine end-to-end with **no input capability at all**. Pause, resume, stop, expire, and hotkey-stop must all be correct first.

### Phase D — Input control (Year 2 S3, second half)

23. Agent: `InputExecutor` with the `is_active()` gate, the closed action whitelist, and held-key tracking. **Write the "rejects everything when not active" test before the first action is implemented.**
24. Agent: implement `mouse_move` only. Verify coordinate normalisation on two different resolutions.
25. Agent: add clicks, scroll, key down/up, key tap.
26. Backend: zod schemas for `input`, coordinate clamping, key-enum validation, rate limiting.
27. Frontend: `ControlSurface` with capture, 30 Hz throttling, and normalisation.
28. End-to-end test of every allowed action. Verify that pausing mid-drag releases the button.

### Phase E — Auto-typing (Year 2 S4, first half)

29. Agent: `AutoTypeJob` as a pure class with an injected emit function. Unit-test start, pause, resume, stop, abort-on-inactive, and character mapping — all without touching a real keyboard.
30. Agent: wire the job to the real executor on the executor thread. Add progress reporting every 250 ms.
31. Backend: `auto_type` and `auto_type_control` schemas, length cap, control-character stripping, cps ceiling, rate limit.
32. Frontend: the Auto Type panel with all four buttons, speed presets, delay input, progress bar, and measured-cps display.
33. Implement `requestId` idempotency on the agent, with a bounded set.
34. Accuracy testing: type a known 5,000-character file into a text editor and diff it, at each speed preset.

### Phase F — Hardening and ship V1 (Year 2 S4, second half)

35. Implement the complete error-handling matrix from §20, including the strike counter and all close codes.
36. Implement the logging schema from §21, including the privacy rules.
37. Build the mock agent harness. Write all integration tests from §24.2. Wire CI to run unit + integration tests and the `grep` security check on every push.
38. Production Compose: nginx with TLS, `proxy_read_timeout`, cert generation script.
39. Write `docs/deployment.md`, `docs/agent-setup-windows.md`, `docs/agent-setup-linux.md`, `docs/protocol-reference.md`, `docs/security-model.md`, and finish the README.
40. Execute the full manual checklist M1–M28 and record results. Measure P15 (emergency stop latency) with a high-frame-rate camera.
41. Run a 3-hour, 10-agent soak test. Check for memory growth.
42. Verify every box in §31. **V1 is done.**

### Phase G — Year 3 and Year 4

43. Screen preview: `mss` capture thread → downscale → JPEG → frame-diff skip → `screen_frame` → preview panel, with on-demand start/stop and a concurrency cap.
44. Multi-target dashboard: session list, switching, per-session cards.
45. Metrics endpoint and profiling-driven optimisation.
46. WebRTC spike as a parallel video path; comparative benchmarking.
47. Full benchmark campaign (P1–P15) across three environments and five load levels; commit raw data.
48. Failure testing, security analysis, final documentation, deployment, report, paper, presentation, demo.

---

## 33. Appendix: Design Principles

Every decision in this document traces back to one of these. When a future choice is unclear, apply them in order.

1. **Simplicity.** If a feature can be removed without breaking the core use case, remove it. One backend process, no database, no broker, no microservices. Total source under 6,000 lines.
2. **Explicit consent.** The target user launches the agent, reads a code aloud, and can see at every moment that control is active. There is no path to control that a present human has not knowingly enabled.
3. **Local emergency stop.** `Ctrl+Alt+F` works in every state, with zero network dependency, in under 200 ms. Local authority always outranks remote authority. If the clean stop path ever fails, the process kills itself.
4. **Reliability.** When anything breaks, the system pauses rather than guessing. Control never resumes without a deliberate human action.
5. **Understandable architecture.** A reviewer should be able to read the agent's entire command surface in one screen and confirm that no shell, file, or persistence capability exists.
6. **Easy Docker deployment.** One command for a working system; one more for a hot-reloading development environment.
7. **Maintainability.** Fewer than 15 direct dependencies. One shared protocol definition. Pinned versions. One deliberate upgrade window per year.
8. **Measurable performance.** Every claim in this plan has a number and a stated method for producing it. Distributions, not averages. Raw data committed to the repository.

**And, equally, what this project refuses to build:** stealth control, hidden persistence, credential harvesting, arbitrary remote shell execution, antivirus or OS-security bypasses, and unattended pre-authorised access. These are not gaps to be filled later. They are the boundary that makes the rest of the design coherent, and the report should defend that boundary as a result in its own right.
