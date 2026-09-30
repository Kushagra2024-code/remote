import threading
import time

import pytest

from protocol import State, envelope
from agent.autotype import AutoTypeJob
from agent.dispatcher import Dispatcher
from agent.executor import (
    InputExecutor, NotActiveError, RecordingBackend, UnsupportedActionError,
)
from agent.state import IllegalTransition, SessionState, can_transition

ALL_STATES = list(State)

LEGAL = {
    ("IDLE", "CONNECTING"),
    ("CONNECTING", "READY"), ("CONNECTING", "IDLE"), ("CONNECTING", "PAUSED"),
    ("READY", "ACTIVE"), ("READY", "STOPPED"), ("READY", "EXPIRED"), ("READY", "CONNECTING"),
    ("ACTIVE", "PAUSED"), ("ACTIVE", "STOPPED"), ("ACTIVE", "EXPIRED"), ("ACTIVE", "CONNECTING"),
    ("PAUSED", "ACTIVE"), ("PAUSED", "STOPPED"), ("PAUSED", "EXPIRED"), ("PAUSED", "CONNECTING"),
}


def make_active():
    """A session in ACTIVE with a live connection and plenty of time left."""
    s = SessionState()
    s.start_session("sid-1", "tok", "K7M2QX", duration_ms=3_600_000)
    s.transition(State.CONNECTING)
    s.transition(State.READY)
    s.connected = True
    s.transition(State.ACTIVE)
    return s


def make_pair(session=None):
    session = session or make_active()
    backend = RecordingBackend()
    ex = InputExecutor(session, backend)
    sent = []
    d = Dispatcher(session, ex, sent.append)
    return session, ex, backend, d, sent


# ------------------------------------------------------------- state machine

def test_full_transition_matrix():
    checked = 0
    for src in ALL_STATES:
        for dst in ALL_STATES:
            if src is dst:
                continue
            expected = (src.value, dst.value) in LEGAL
            assert can_transition(src, dst) is expected, f"{src.value} -> {dst.value}"
            checked += 1
    assert checked == 42


def test_terminal_states_are_absorbing():
    for src in (State.STOPPED, State.EXPIRED):
        for dst in ALL_STATES:
            if dst is not src:
                assert not can_transition(src, dst)


def test_illegal_transition_raises_and_preserves_state():
    s = SessionState()
    s.transition(State.CONNECTING)
    s.transition(State.READY)
    with pytest.raises(IllegalTransition):
        s.transition(State.PAUSED)
    assert s.state is State.READY


# --------------------------------------------------- the is_active() gate

def test_is_active_false_in_every_non_active_state():
    for st in ALL_STATES:
        s = SessionState()
        s.start_session("i", "t", "C", duration_ms=10_000)
        s.state = st
        s.connected = True
        assert s.is_active() is (st is State.ACTIVE), st


def test_is_active_false_when_disconnected():
    s = make_active()
    assert s.is_active()
    s.set_connected(False)
    assert not s.is_active()
    assert s.state is State.PAUSED   # disconnection is treated as a pause


def test_is_active_false_when_expired():
    s = SessionState()
    s.start_session("i", "t", "C", duration_ms=0)
    s.state = State.ACTIVE
    s.connected = True
    time.sleep(0.01)
    assert s.is_expired()
    assert not s.is_active()


def test_force_stop_works_from_every_state_and_never_raises():
    for st in ALL_STATES:
        s = SessionState()
        s.state = st
        changed = s.force_stop("local_hotkey")
        if st in (State.STOPPED, State.EXPIRED):
            assert changed is False
        else:
            assert changed is True
            assert s.state is State.STOPPED
        assert not s.is_active()


def test_state_is_thread_safe_under_concurrent_access():
    s = make_active()
    errors = []

    def reader():
        try:
            for _ in range(3000):
                s.is_active()
                s.remaining_ms()
        except Exception as exc:
            errors.append(exc)

    def writer():
        try:
            for _ in range(300):
                s.force_stop("x")
                s.state = State.ACTIVE
        except Exception as exc:
            errors.append(exc)

    threads = [threading.Thread(target=reader) for _ in range(4)] + [threading.Thread(target=writer)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert errors == []


# ----------------------------------------------------------------- executor

@pytest.mark.parametrize("state", [s for s in ALL_STATES if s is not State.ACTIVE])
def test_executor_rejects_all_input_when_not_active(state):
    """The single most important test in the project."""
    s = SessionState()
    s.start_session("i", "t", "C", duration_ms=10_000)
    s.state = state
    s.connected = True
    backend = RecordingBackend()
    ex = InputExecutor(s, backend)
    for action, params in [
        ("mouse_move", {"x": 0.5, "y": 0.5}),
        ("click", {"button": "left", "count": 1}),
        ("key_tap", {"key": "enter", "modifiers": []}),
        ("type_text", {"text": "hello"}),
        ("scroll", {"dx": 0, "dy": 1}),
    ]:
        with pytest.raises(NotActiveError):
            ex.execute(action, params)
    assert backend.events == []


def test_executor_rejects_unsupported_actions():
    s, ex, backend, *_ = make_pair()
    for action in ["run_command", "shell", "read_file", "download", "screenshot_save"]:
        with pytest.raises(UnsupportedActionError):
            ex.execute(action, {})
    assert backend.events == []


def test_executor_rejects_keys_outside_the_enum():
    s, ex, backend, *_ = make_pair()
    for key in ["ctrl+c", "scancode:30", "F13", "power", ""]:
        with pytest.raises(UnsupportedActionError):
            ex.execute("key_tap", {"key": key, "modifiers": []})
    assert backend.events == []


@pytest.mark.parametrize("w,h,x,y,ex_x,ex_y", [
    (1920, 1080, 0.0, 0.0, 0, 0),
    (1920, 1080, 1.0, 1.0, 1919, 1079),
    (1920, 1080, 0.5, 0.5, 960, 540),
    (1366, 768, 0.5, 0.5, 682, 384),
    (3840, 2160, 0.25, 0.75, 960, 1619),
])
def test_coordinates_map_to_target_resolution(w, h, x, y, ex_x, ex_y):
    s = make_active()
    backend = RecordingBackend(w, h)
    ex = InputExecutor(s, backend)
    ex.execute("mouse_move", {"x": x, "y": y})
    assert backend.events == [("move", ex_x, ex_y)]


def test_release_all_clears_held_keys_and_buttons():
    s, ex, backend, *_ = make_pair()
    ex.execute("key_down", {"key": "shift"})
    ex.execute("key_down", {"key": "ctrl"})
    ex.execute("mouse_down", {"button": "left"})
    assert ex.held_keys == {"shift", "ctrl"}
    assert ex.held_buttons == {"left"}
    ex.release_all()
    assert ex.held_keys == set() and ex.held_buttons == set()
    assert ("release_key", "shift") in backend.events
    assert ("release_button", "left") in backend.events


def test_key_tap_releases_modifiers_even_if_the_tap_fails():
    s = make_active()

    class Failing(RecordingBackend):
        def press_key(self, k):
            if k == "c":
                raise RuntimeError("boom")
            super().press_key(k)

    backend = Failing()
    ex = InputExecutor(s, backend)
    with pytest.raises(RuntimeError):
        ex.execute("key_tap", {"key": "c", "modifiers": ["ctrl"]})
    assert ex.held_keys == set()
    assert ("release_key", "ctrl") in backend.events


def test_pause_releases_everything_via_dispatcher():
    s, ex, backend, d, _ = make_pair()
    ex.execute("key_down", {"key": "shift"})
    ex.execute("mouse_down", {"button": "left"})
    s.transition(State.PAUSED, "operator")
    assert ex.held_keys == set() and ex.held_buttons == set()


# ---------------------------------------------------------------- auto-type

def _job(session, text, cps=1000, **kw):
    backend = RecordingBackend()
    ex = InputExecutor(session, backend)
    reports = []
    job = AutoTypeJob("req-1", text, cps, 0, ex, reports.append, sleep=lambda _: None,
                      jitter=False, **kw)
    return job, backend, reports


def test_autotype_types_the_exact_text():
    s = make_active()
    text = "Hello, welcome to today's training session."
    job, backend, reports = _job(s, text)
    job.run()
    assert backend.text == text
    assert job.status == "completed"
    assert reports[-1]["status"] == "completed"
    assert reports[-1]["typed"] == len(text)


def test_autotype_maps_newline_and_tab_to_keys():
    s = make_active()
    job, backend, _ = _job(s, "a\nb\tc")
    job.run()
    assert ("press_key", "enter") in backend.events
    assert ("press_key", "tab") in backend.events
    assert backend.text == "abc"


def test_autotype_pause_preserves_index_and_resume_continues():
    s = make_active()
    text = "abcdefghij"
    job, backend, _ = _job(s, text, cps=200)
    done = threading.Event()

    def run():
        job.run()
        done.set()

    t = threading.Thread(target=run)
    original = job.executor.type_char_unchecked
    typed = []

    def counting(ch):
        typed.append(ch)
        if len(typed) == 4:
            job.pause()
        return original(ch)

    job.executor.type_char_unchecked = counting
    t.start()
    time.sleep(0.25)
    assert job.status == "paused"
    at_pause = job.index
    assert at_pause == 4
    time.sleep(0.15)
    assert job.index == at_pause          # nothing typed while paused
    job.resume()
    done.wait(timeout=3)
    assert job.status == "completed"
    assert backend.text == text           # no duplicates, nothing lost


def test_autotype_stop_discards_the_remainder():
    s = make_active()
    job, backend, reports = _job(s, "abcdefghij", cps=200)
    original = job.executor.type_char_unchecked

    def stopping(ch):
        if len(backend.typed) == 3:
            job.stop()
        return original(ch)

    job.executor.type_char_unchecked = stopping
    job.run()
    assert job.status == "stopped"
    assert len(backend.text) < 10
    assert reports[-1]["status"] == "stopped"


def test_autotype_aborts_when_control_is_revoked_mid_job():
    s = make_active()
    job, backend, reports = _job(s, "x" * 50, cps=200)
    original = job.executor.type_char_unchecked

    def revoke(ch):
        if len(backend.typed) == 5:
            s.force_stop("local_hotkey")     # simulates Ctrl+Alt+F
        return original(ch)

    job.executor.type_char_unchecked = revoke
    job.run()
    assert job.status == "aborted"
    assert reports[-1]["reason"] == "session_not_active"
    assert len(backend.text) <= 6


def test_autotype_clamps_speed_to_the_ceiling():
    s = make_active()
    job, _, _ = _job(s, "abc", cps=100_000)
    assert job.base_delay >= 1 / 80


def test_autotype_start_index_resumes_from_offset():
    s = make_active()
    job, backend, _ = _job(s, "abcdefghij", start_index=5)
    job.run()
    assert backend.text == "fghij"


def test_autotype_accuracy_on_a_5000_character_block():
    s = make_active()
    text = "".join(chr(0x61 + (i % 26)) for i in range(5000))
    job, backend, _ = _job(s, text)
    job.run()
    assert backend.text == text
    assert job.skipped == 0


# --------------------------------------------------------------- dispatcher

def test_dispatcher_rejects_unknown_message_types():
    s, ex, backend, d, sent = make_pair()
    for bad in ["run_shell", "exec", "read_file", "install_service", "persist"]:
        d.handle(envelope(bad, {"cmd": "rm -rf /"}, s.session_id, "r1"))
    assert backend.events == []
    assert all(m["payload"]["ok"] is False for m in sent)
    assert all(m["payload"]["code"] == "UNKNOWN_TYPE" for m in sent)


def test_dispatcher_rejects_cross_session_messages():
    s, ex, backend, d, sent = make_pair()
    d.handle(envelope("input", {"action": "mouse_move", "x": 0.5, "y": 0.5},
                      "someone-elses-session", "r9"))
    d.drain()
    assert backend.events == []
    assert sent[-1]["payload"]["code"] == "SESSION_NOT_FOUND"


def test_dispatcher_suppresses_duplicate_request_ids():
    s, ex, backend, d, sent = make_pair()
    msg = envelope("auto_type", {"text": "ab", "charsPerSecond": 80}, s.session_id, "dup-1")
    d.handle(msg)
    time.sleep(0.2)
    d.handle(msg)          # exact replay
    time.sleep(0.2)
    acks = [m for m in sent if m["type"] == "ack" and m.get("requestId") == "dup-1"]
    assert len(acks) == 2
    assert backend.text == "ab"      # executed exactly once


def test_dispatcher_nacks_input_when_paused():
    s, ex, backend, d, sent = make_pair()
    s.transition(State.PAUSED, "operator")
    d.handle(envelope("input", {"action": "mouse_move", "x": 0.1, "y": 0.1}, s.session_id, "r2"))
    d.drain()
    assert backend.events == []
    assert sent[-1]["payload"] == {"ok": False, "code": "NOT_ACTIVE",
                                   "message": "session is PAUSED"}


def test_dispatcher_executes_input_when_active():
    s, ex, backend, d, sent = make_pair()
    d.handle(envelope("input", {"action": "mouse_move", "x": 0.5, "y": 0.5}, s.session_id, "r3"))
    d.drain()
    assert ("move", 960, 540) in backend.events


def test_dispatcher_stop_is_terminal_and_releases_input():
    s, ex, backend, d, sent = make_pair()
    ex.execute("key_down", {"key": "shift"})
    d.stop("local_hotkey")
    assert s.state is State.STOPPED
    assert ex.held_keys == set()
    d.handle(envelope("input", {"action": "mouse_move", "x": 0.9, "y": 0.9}, s.session_id, "r4"))
    d.drain()
    assert ("move", 1727, 971) not in backend.events


def test_operator_detach_auto_pauses():
    s, ex, backend, d, sent = make_pair()
    d.handle(envelope("operator_detached", {}, s.session_id))
    assert s.state is State.PAUSED
    assert not s.is_active()
