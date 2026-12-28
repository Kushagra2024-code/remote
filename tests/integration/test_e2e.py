"""End-to-end tests: a real backend process, the real agent code, real sockets.

The agent runs with the recording input backend so assertions can inspect
exactly what would have been sent to the OS.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest
import websockets

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "shared"))
sys.path.insert(0, str(ROOT / "agent"))

from protocol import State, envelope          # noqa: E402
from agent.__main__ import build              # noqa: E402


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_port_free(port: int, timeout: float = 20) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket() as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
                return
            except OSError:
                time.sleep(0.25)
    raise RuntimeError(f"port {port} never freed")


class Backend:
    """A real backend process."""

    def __init__(self, **env_overrides):
        self.port = int(env_overrides.pop("PORT")) if "PORT" in env_overrides else free_port()
        env = {**os.environ, "PORT": str(self.port), "LOG_LEVEL": "warn",
               "PAIR_ATTEMPTS_PER_MINUTE": "1000", **env_overrides}
        self.proc = subprocess.Popen(
            ["./node_modules/.bin/tsx", "src/index.ts"], cwd=ROOT / "backend", env=env,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            start_new_session=True,          # own process group, so stop() kills children
        )
        self.base = f"http://127.0.0.1:{self.port}"
        self.ws_base = f"ws://127.0.0.1:{self.port}"
        self._wait_ready()

    def _wait_ready(self, timeout=60):
        deadline = time.time() + timeout
        while time.time() < deadline:
            if self.proc.poll() is not None:
                raise RuntimeError(f"backend exited: {self.proc.stderr.read().decode()[:500]}")
            try:
                with urllib.request.urlopen(f"{self.base}/health", timeout=1) as r:
                    if r.status == 200:
                        return
            except Exception:
                time.sleep(0.25)
        raise RuntimeError("backend did not become healthy")

    def get_json(self, path, headers=None):
        req = urllib.request.Request(f"{self.base}{path}", headers=headers or {})
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, json.loads(r.read())

    def post_json(self, path, body):
        req = urllib.request.Request(
            f"{self.base}{path}", data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"}, method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def stop(self):
        try:
            os.killpg(os.getpgid(self.proc.pid), signal.SIGTERM)
        except (ProcessLookupError, PermissionError):
            self.proc.terminate()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(os.getpgid(self.proc.pid), signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                self.proc.kill()
            self.proc.wait(timeout=5)


class Agent:
    """The real agent, running its real network loop in a thread."""

    def __init__(self, ws_base: str):
        args = argparse.Namespace(
            server=f"{ws_base}/ws/agent", input_backend="mock", no_ui=True,
            no_hotkeys=True, heartbeat=1.0, log_level="warning",
            allow_insecure_ws=True, verbose=False,
        )
        self.session, self.dispatcher, self.client, self.backend = build(args)
        self._thread = threading.Thread(
            target=lambda: asyncio.run(self.client.run()), daemon=True)
        self._thread.start()

    def wait_for(self, predicate, timeout=10, what="condition"):
        deadline = time.time() + timeout
        while time.time() < deadline:
            if predicate():
                return True
            time.sleep(0.02)
        raise AssertionError(f"timed out waiting for {what}; state={self.session.snapshot()}")

    def wait_ready(self, timeout=15):
        self.wait_for(lambda: self.session.pairing_code is not None, timeout, "pairing code")
        return self.session.pairing_code

    def stop(self):
        self.dispatcher.shutdown()
        self.client.request_shutdown()
        self._thread.join(timeout=3)


class Operator:
    """A minimal operator client speaking the real protocol."""

    def __init__(self, ws):
        self.ws = ws
        self.received: list[dict] = []

    @classmethod
    async def connect(cls, ws_base, session_id, token):
        url = f"{ws_base}/ws/operator"
        ws = await websockets.connect(url, open_timeout=10)
        await ws.send(json.dumps(envelope("operator_hello", {
            "sessionId": session_id,
            "operatorToken": token,
        })))
        op = cls(ws)
        op._task = asyncio.create_task(op._pump())
        await op.wait_for(lambda m: m.get("type") == "session_attached", what="session_attached")
        return op

    async def _pump(self):
        try:
            async for raw in self.ws:
                self.received.append(json.loads(raw))
        except Exception:
            pass

    async def send(self, mtype, payload=None, request_id=None, session_id=None):
        await self.ws.send(json.dumps(envelope(mtype, payload or {}, session_id, request_id)))

    def mark(self) -> int:
        """Marker so wait_for ignores messages already received."""
        return len(self.received)

    async def wait_for(self, predicate, timeout=5, what="message", since=0):
        deadline = time.time() + timeout
        while time.time() < deadline:
            for m in list(self.received[since:]):
                if predicate(m):
                    return m
            await asyncio.sleep(0.02)
        raise AssertionError(f"timed out waiting for {what}; got {self.received[-5:]}")

    def acks(self, request_id):
        return [m for m in self.received if m.get("type") == "ack" and m.get("requestId") == request_id]

    async def close(self):
        await self.ws.close()


@pytest.fixture(scope="module")
def backend():
    b = Backend()
    yield b
    b.stop()


def pair(backend, agent):
    code = agent.wait_ready()
    status, body = backend.post_json("/api/pair", {"code": code})
    assert status == 200, body
    return body


async def make_session(backend):
    """Agent + paired operator, in ACTIVE state."""
    agent = Agent(backend.ws_base)
    paired = pair(backend, agent)
    op = await Operator.connect(backend.ws_base, paired["sessionId"], paired["operatorToken"])
    await op.send("session_start", request_id="start-1")
    await op.wait_for(lambda m: m.get("type") == "state" and m["payload"]["state"] == "ACTIVE",
                      what="ACTIVE state")
    agent.wait_for(lambda: agent.session.is_active(), what="agent ACTIVE")
    return agent, op, paired


# ============================================================ basic plumbing

def test_health_endpoint(backend):
    status, body = backend.get_json("/health")
    assert status == 200
    assert body["status"] == "ok"
    assert "sessions" in body and "connections" in body


def test_agent_registers_and_receives_a_pairing_code(backend):
    agent = Agent(backend.ws_base)
    try:
        code = agent.wait_ready()
        assert len(code) == 6
        assert agent.session.state is State.READY
        assert agent.session.session_id
        assert agent.session.remaining_ms() > 9 * 3600 * 1000
    finally:
        agent.stop()


def test_pairing_code_is_single_use(backend):
    agent = Agent(backend.ws_base)
    try:
        code = agent.wait_ready()
        assert backend.post_json("/api/pair", {"code": code})[0] == 200
        status, body = backend.post_json("/api/pair", {"code": code})
        assert status == 404
        assert body["error"]["code"] == "CODE_NOT_FOUND"
    finally:
        agent.stop()


def test_pairing_rejects_bad_code_formats(backend):
    for code in ["", "ABC", "TOOLONGX", "abc!@#"]:
        status, _ = backend.post_json("/api/pair", {"code": code})
        assert status in (400, 404)


def test_session_lookup_requires_the_operator_token(backend):
    agent = Agent(backend.ws_base)
    try:
        paired = pair(backend, agent)
        sid = paired["sessionId"]
        with pytest.raises(urllib.error.HTTPError) as exc:
            backend.get_json(f"/api/session/{sid}", {"X-Operator-Token": "wrong"})
        assert exc.value.code == 401
        status, body = backend.get_json(f"/api/session/{sid}",
                                        {"X-Operator-Token": paired["operatorToken"]})
        assert status == 200 and body["state"] == "READY"
        assert "operatorToken" not in json.dumps(body)   # tokens never leak
    finally:
        agent.stop()


# =========================================================== full command flow

def test_full_control_flow_moves_the_mouse(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            await op.send("input", {"action": "mouse_move", "x": 0.5, "y": 0.5}, "m1")
            agent.wait_for(lambda: ("move", 959, 539) in agent.backend.events
                           or ("move", 960, 540) in agent.backend.events,
                           what="mouse move")
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_auto_type_delivers_the_exact_text(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        text = "Hello, welcome to today's training session."
        try:
            await op.send("auto_type", {"text": text, "charsPerSecond": 80}, "at-1")
            await op.wait_for(
                lambda m: m.get("type") == "auto_type_progress"
                and m["payload"]["status"] == "completed",
                timeout=15, what="auto_type completion")
            assert agent.backend.text == text
            progress = [m for m in op.received if m.get("type") == "auto_type_progress"]
            assert progress[-1]["payload"]["typed"] == len(text)
            assert progress[-1]["payload"]["skipped"] == 0
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_auto_type_pause_resume_preserves_exact_text(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        text = "".join(chr(0x61 + i % 26) for i in range(120))
        try:
            await op.send("auto_type", {"text": text, "charsPerSecond": 60}, "at-2")
            await asyncio.sleep(0.4)
            await op.send("auto_type_control", {"action": "pause"}, "ac-1")
            await asyncio.sleep(0.4)
            frozen = len(agent.backend.text)
            await asyncio.sleep(0.4)
            assert len(agent.backend.text) == frozen, "typing continued while paused"
            await op.send("auto_type_control", {"action": "resume"}, "ac-2")
            await op.wait_for(
                lambda m: m.get("type") == "auto_type_progress"
                and m["payload"]["status"] == "completed",
                timeout=20, what="completion after resume")
            assert agent.backend.text == text      # nothing lost, nothing duplicated
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_pause_blocks_input_and_resume_restores_it(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            mark = op.mark()
            await op.send("session_pause", request_id="p1")
            await op.wait_for(lambda m: m.get("type") == "state"
                              and m["payload"]["state"] == "PAUSED",
                              what="PAUSED", since=mark)
            agent.wait_for(lambda: not agent.session.is_active(), what="agent paused")
            before = len(agent.backend.events)
            await op.send("input", {"action": "mouse_move", "x": 0.9, "y": 0.9}, "m2")
            nack = await op.wait_for(
                lambda m: m.get("type") == "ack" and m.get("requestId") == "m2",
                what="input nack")
            assert nack["payload"]["ok"] is False
            assert nack["payload"]["code"] == "NOT_ACTIVE"
            assert len(agent.backend.events) == before   # nothing executed

            mark2 = op.mark()
            await op.send("session_resume", request_id="r1")
            await op.wait_for(lambda m: m.get("type") == "state"
                              and m["payload"]["state"] == "ACTIVE",
                              what="ACTIVE again", since=mark2)
            agent.wait_for(lambda: agent.session.is_active(), what="agent active again")
            await op.send("input", {"action": "mouse_move", "x": 0.1, "y": 0.1}, "m3")
            agent.wait_for(lambda: len(agent.backend.events) > before, what="input after resume")
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


# ================================================================ the kill switch

def test_local_force_stop_ends_control_immediately(backend):
    """Simulates Ctrl+Alt+F during an active auto-type job."""
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            await op.send("auto_type", {"text": "x" * 4000, "charsPerSecond": 40}, "at-3")
            await asyncio.sleep(0.5)
            assert len(agent.backend.text) > 0

            mark = op.mark()
            t0 = time.monotonic()
            agent.dispatcher.stop("local_hotkey")        # exactly what the hotkey calls
            elapsed_ms = (time.monotonic() - t0) * 1000
            assert elapsed_ms < 200, f"stop took {elapsed_ms:.1f} ms"

            assert agent.session.state is State.STOPPED
            assert not agent.session.is_active()
            typed_at_stop = len(agent.backend.text)
            await asyncio.sleep(0.5)
            assert len(agent.backend.text) - typed_at_stop <= 1, "typing continued after stop"

            msg = await op.wait_for(
                lambda m: m.get("type") == "state" and m["payload"]["state"] == "STOPPED",
                what="STOPPED notification", since=mark)
            assert msg["payload"]["reason"] == "local_hotkey"
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_input_is_refused_after_a_local_stop(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            agent.dispatcher.stop("local_hotkey")
            await asyncio.sleep(0.3)
            before = len(agent.backend.events)
            # The operator socket is closed with 4004 after a local stop, so the
            # send may fail outright. Either way, nothing may reach the OS.
            try:
                await op.send("input", {"action": "mouse_move", "x": 0.7, "y": 0.7}, "m9")
            except Exception:
                pass
            await asyncio.sleep(0.4)
            assert len(agent.backend.events) == before
            assert not agent.session.is_active()
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_operator_disconnect_auto_pauses_the_agent(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            assert agent.session.is_active()
            await op.close()
            agent.wait_for(lambda: agent.session.state is State.PAUSED,
                           what="auto-pause on operator detach")
            assert not agent.session.is_active()
        finally:
            agent.stop()
    asyncio.run(scenario())


# ==================================================================== security

def test_cross_session_commands_are_rejected(backend):
    async def scenario():
        agent_a, op_a, paired_a = await make_session(backend)
        agent_b, op_b, paired_b = await make_session(backend)
        try:
            before = len(agent_b.backend.events)
            # Operator A addresses B's session over A's socket.
            await op_a.send("input", {"action": "mouse_move", "x": 0.8, "y": 0.8},
                            "x1", session_id=paired_b["sessionId"])
            nack = await op_a.wait_for(
                lambda m: m.get("type") == "ack" and m.get("requestId") == "x1",
                what="cross-session nack")
            assert nack["payload"]["ok"] is False
            assert nack["payload"]["code"] == "SESSION_NOT_FOUND"
            await asyncio.sleep(0.3)
            assert len(agent_b.backend.events) == before
        finally:
            await op_a.close(); await op_b.close()
            agent_a.stop(); agent_b.stop()
    asyncio.run(scenario())


def test_operator_socket_rejects_a_bad_token(backend):
    async def scenario():
        agent = Agent(backend.ws_base)
        try:
            paired = pair(backend, agent)
            bad = "0" * 64
            ws = await websockets.connect(f"{backend.ws_base}/ws/operator", open_timeout=5)
            try:
                await ws.send(json.dumps(envelope("operator_hello", {
                    "sessionId": paired["sessionId"],
                    "operatorToken": bad,
                })))
                raw = await asyncio.wait_for(ws.recv(), timeout=5)
                msg = json.loads(raw)
                assert msg.get("type") == "error"
                assert msg["payload"]["code"] == "INVALID_TOKEN"
                with pytest.raises(websockets.exceptions.ConnectionClosed):
                    await asyncio.wait_for(ws.recv(), timeout=5)
            finally:
                await ws.close()
        finally:
            agent.stop()
    asyncio.run(scenario())


def test_operator_reconnect_replaces_stale_socket(backend):
    async def scenario():
        agent, op1, paired = await make_session(backend)
        try:
            op2 = await Operator.connect(
                backend.ws_base, paired["sessionId"], paired["operatorToken"]
            )
            try:
                await asyncio.sleep(0.2)
                assert getattr(op1.ws, "closed", False) or op1.ws.close_code == 1000
                await op2.send("session_pause", request_id="p-reconnect")
                await op2.wait_for(
                    lambda m: m.get("type") == "state" and m["payload"]["state"] == "PAUSED",
                    what="PAUSED from reconnected operator",
                )
            finally:
                await op2.close()
        finally:
            await op1.close(); agent.stop()
    asyncio.run(scenario())


def test_shell_style_commands_never_reach_the_agent(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            before = len(agent.backend.events)
            closed = False
            for i, (mtype, payload) in enumerate([
                ("run_shell", {"cmd": "whoami"}),
                ("exec", {"code": "print(1)"}),
                ("input", {"action": "run_command", "cmd": "ls"}),
                ("input", {"action": "read_file", "path": "/etc/passwd"}),
                ("input", {"action": "key_tap", "key": "scancode:0x1e"}),
            ]):
                try:
                    await op.send(mtype, payload, f"bad-{i}")
                except Exception:
                    closed = True      # three-strikes rule closed the socket
                    break
                await asyncio.sleep(0.15)
            await asyncio.sleep(0.3)
            assert len(agent.backend.events) == before
            errors = [m for m in op.received if m.get("type") in ("error", "ack")
                      and m.get("payload", {}).get("ok") is not True]
            assert errors or closed, "expected rejections"
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_oversized_text_is_rejected(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            await op.send("auto_type", {"text": "x" * 10_001, "charsPerSecond": 20}, "big-1")
            msg = await op.wait_for(
                lambda m: m.get("type") in ("error", "ack") and m.get("requestId") == "big-1",
                what="length rejection")
            payload = msg["payload"]
            assert payload.get("ok") is not True or payload.get("code")
            assert agent.backend.text == ""
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_excessive_typing_speed_is_rejected(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            await op.send("auto_type", {"text": "hello", "charsPerSecond": 5000}, "fast-1")
            await op.wait_for(
                lambda m: m.get("type") in ("error", "ack") and m.get("requestId") == "fast-1"
                and m["payload"].get("ok") is not True,
                what="speed rejection")
            assert agent.backend.text == ""
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_rate_limiting_caps_command_floods(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            for i in range(300):
                await op.send("input", {"action": "mouse_move", "x": 0.5, "y": 0.5}, f"f{i}")
            await asyncio.sleep(1.0)
            moves = [e for e in agent.backend.events if e[0] == "move"]
            assert len(moves) < 300, "rate limiter did not drop anything"
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_duplicate_request_ids_execute_once(backend):
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            msg = {"text": "abcde", "charsPerSecond": 80}
            await op.send("auto_type", msg, "dup-e2e")
            await op.wait_for(
                lambda m: m.get("type") == "auto_type_progress"
                and m["payload"]["status"] == "completed", timeout=10, what="first job")
            await asyncio.sleep(2.5)                 # clear the auto_type rate bucket
            await op.send("auto_type", msg, "dup-e2e")   # exact replay
            await asyncio.sleep(1.0)
            assert agent.backend.text == "abcde"     # executed exactly once
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


# ================================================================== lifecycle

def test_deleting_a_session_terminates_it(backend):
    async def scenario():
        agent, op, paired = await make_session(backend)
        try:
            req = urllib.request.Request(
                f"{backend.base}/api/session/{paired['sessionId']}",
                headers={"X-Operator-Token": paired["operatorToken"]}, method="DELETE")
            with urllib.request.urlopen(req, timeout=5) as r:
                assert r.status == 204
            agent.wait_for(lambda: not agent.session.is_active(), what="session end")
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_session_expiry_terminates_control():
    """Runs a dedicated backend with a 3-second cap."""
    short = Backend(MAX_SESSION_HOURS="0.00083", SWEEP_INTERVAL_MS="500")

    async def scenario():
        agent, op, _ = await make_session(short)
        try:
            assert agent.session.is_active()
            deadline = time.time() + 20
            while time.time() < deadline and agent.session.state not in (State.STOPPED, State.EXPIRED):
                await asyncio.sleep(0.1)
            assert agent.session.state in (State.STOPPED, State.EXPIRED), "session did not expire"
            assert not agent.session.is_active()
            assert agent.session.remaining_ms() == 0
        finally:
            await op.close(); agent.stop()

    try:
        asyncio.run(scenario())
    finally:
        short.stop()


def test_agent_reconnect_never_restores_active_control(backend):
    """After a network drop the session must come back PAUSED, not ACTIVE."""
    async def scenario():
        agent, op, _ = await make_session(backend)
        try:
            assert agent.session.is_active()
            # Kill the agent's socket underneath it.
            ws = agent.client._ws
            assert ws is not None
            fut = asyncio.run_coroutine_threadsafe(ws.close(), agent.client.loop)
            await asyncio.get_running_loop().run_in_executor(None, fut.result, 10)
            agent.wait_for(lambda: not agent.session.connected, what="disconnect")
            assert not agent.session.is_active()
            agent.wait_for(lambda: agent.session.connected, timeout=20, what="reconnect")
            assert agent.session.state is State.PAUSED, agent.session.state
            assert not agent.session.is_active()
        finally:
            await op.close(); agent.stop()
    asyncio.run(scenario())


def test_backend_restart_forces_a_fresh_pairing():
    b = Backend()
    agent = Agent(b.ws_base)
    try:
        first_code = agent.wait_ready()
        first_id = agent.session.session_id
        port = b.port
        b.stop()
        wait_port_free(port)
        b2 = Backend(PORT=str(port))
        try:
            b2.port = port
            agent.wait_for(lambda: agent.session.session_id not in (None, first_id),
                           timeout=45, what="new session after restart")
            assert agent.session.pairing_code != first_code
        finally:
            b2.stop()
    finally:
        agent.stop()
