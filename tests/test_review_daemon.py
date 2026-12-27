# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The whole-branch review of the daemon and MCP server: one test per finding."""
import json
import os
import socket
import sys
import threading
import time

import anyio
import httpx
import pytest
from fixtures.runs import read_run, write_run
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from starlette.testclient import TestClient

from fixtures.toy import ToyBackend, render
from fixtures.workspace import incident_folder, toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.backends.replay import ReplayBackend
from playlikeme.clock import FakeClock
from playlikeme.daemon import serve, uidata
from playlikeme.daemon import host as host_mod
from playlikeme.daemon.app import create_app
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.host import RunnerHost
from playlikeme.engine.activity import FakeActivity
from playlikeme.engine.runner import Mode, Runner
from playlikeme.mcp import tools
from playlikeme.store.git import StoreError

from test_authoring_drafts import yaml_with
from test_daemon_api import BASE, PORT, TOKEN, Api
from test_daemon_host import endless_backend, ended, frames, make, wait_for
from test_daemon_serve import free_port

WAIT_S = 10


# -- 1. a stop request ends the daemon even with an MCP session open -------------

class _Recorded(RunnerHost):
    made: list = []

    def __init__(self, auth, bus, clock_factory, backend_factory, janitor=None):
        super().__init__(auth, bus, clock_factory, endless_backend, janitor=janitor)
        _Recorded.made.append(self)


def _mcp_session(url, token, connected, release):
    async def main():
        c = httpx.AsyncClient(headers={"Authorization": f"Bearer {token}"}, timeout=30)
        async with c, streamable_http_client(url, http_client=c) as (r, w, _):
            async with ClientSession(r, w) as s:
                await s.initialize()
                await s.list_tools()
                connected.set()
                while not release.is_set():
                    await anyio.sleep(0.05)
    try:
        anyio.run(main)
    except BaseException:
        pass


def test_exit_with_an_open_mcp_session_stops_runs_and_the_server(tmp_path, monkeypatch):
    monkeypatch.setattr(host_mod, "RunnerHost", _Recorded)
    _Recorded.made = []
    ws = toy_workspace(tmp_path)
    port = free_port()
    box, ready = {}, threading.Event()

    def started(server):
        box["server"] = server
        ready.set()
    t = threading.Thread(target=lambda: box.setdefault(
        "rc", serve.run(ws, port, 1, out=lambda s: None, started=started)))
    t.start()
    connected, release = threading.Event(), threading.Event()
    try:
        assert ready.wait(WAIT_S)
        deadline = time.monotonic() + WAIT_S
        while not box["server"].started:
            assert time.monotonic() < deadline
            time.sleep(0.05)
        token = json.loads((ws / "daemon.json").read_text())["token"]
        [host] = _Recorded.made
        sub = host.bus.subscribe(maxsize=10_000)
        r = httpx.post(f"http://127.0.0.1:{port}/api/runs", headers={"Authorization": f"Bearer {token}"},
                       json={"scenario": "toy", "target": "tab", "mode": "observe"}, timeout=WAIT_S)
        assert r.status_code == 200, r.text
        rid = r.json()["run"]
        wait_for(sub, lambda it: it["type"] == "step" and it["run"] == rid)
        threading.Thread(target=_mcp_session, daemon=True,
                         args=(f"http://127.0.0.1:{port}/mcp", token, connected, release)).start()
        assert connected.wait(WAIT_S)
        t0 = time.monotonic()
        box["server"].should_exit = True
        # The runs stop as soon as the exit is asked for, not after the connections drain.
        wait_for(sub, ended(rid), timeout=1.0)
        t.join(3.5)
        took = time.monotonic() - t0
        assert not t.is_alive(), f"still serving after {took:.1f}s"
    finally:
        release.set()
        if "server" in box:
            box["server"].should_exit = True
        t.join(WAIT_S)
    assert box["rc"] == 0
    assert not (ws / "daemon.json").exists()
    assert {r["status"] for r in host.runs()} == {"stopped"}


def test_handle_exit_stops_runs_at_once():
    import uvicorn
    from sse_starlette.sse import AppStatus
    calls = []
    server = serve._server_class()(uvicorn.Config(lambda *a: None, log_config=None),
                                   lambda: calls.append("stop"))
    try:
        server.handle_exit(2, None)   # uvicorn's own, as sse_starlette patches it
        deadline = time.monotonic() + WAIT_S
        while not calls:
            assert time.monotonic() < deadline
            time.sleep(0.01)
        assert server.should_exit and calls == ["stop"]
        server.handle_exit(2, None)
        time.sleep(0.05)
        assert calls == ["stop"]   # once
    finally:
        # sse_starlette's patched handle_exit sets this process-wide flag; left set, every
        # later in-process MCP stream in this test session closes at once and hangs its client.
        AppStatus.should_exit = False


# -- 2. a waiting run logs its span once, and /api/ui/run counts it as waiting --

def _toy_runner(auth, backend, clock, mode=Mode.OBSERVE, activity=None):
    run = auth.ws.new_run("toy")
    runner = Runner(auth.load_live("toy"), backend, clock, mode=mode,
                    incidents_dir=auth.ws.run_incidents_dir(run.id), run_log=run.log, frame_store=run.frames,
                    activity=activity)
    return run, runner


def _lines(auth, rid):
    return read_run(auth.ws.run_dir(rid))


def _ui(auth, rid):
    return uidata.ui_run(auth, "toy", rid, [])["run"]


def _sums(run):
    return sum(run["dwell_ms"].values()) + run["unknown_ms"] + run["waiting_ms"] == run["duration_ms"]


def test_a_held_run_logs_its_wait_once_and_counts_it_as_waiting(tmp_path):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    clock = FakeClock()
    run, runner = _toy_runner(auth, ToyBackend(clock, start="menu"), clock)
    for _ in range(3):
        runner.step()
    runner.hold()
    for _ in range(40):            # a poll every 250 ms for 10 s
        clock.advance(250)
        runner.step()
    runner.resume()
    for _ in range(2):
        runner.step()
    runner.stop("done")
    runner.step()
    run.log.close()
    lines = _lines(auth, run.id)
    assert sum(1 for ln in lines if ln["status"] == "held") <= 2
    doc = _ui(auth, run.id)
    assert doc["waiting_ms"] >= 9_500 and doc["unknown_ms"] == 0
    assert _sums(doc)
    assert not [s for s in doc["steps"] if s["state"] is None and s["status"] == "running"]


def test_a_paused_run_logs_its_wait_once(tmp_path):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    clock = FakeClock()
    backend = ToyBackend(clock, start="menu")
    run, runner = _toy_runner(auth, backend, clock, Mode.SAFE)      # (an observing run waits)
    for _ in range(2):
        runner.step()
    backend.fail = True
    runner.step()                  # the capture fails: an incident pause
    for _ in range(30):
        clock.advance(250)
        runner.step()
    runner.stop("done")
    runner.step()
    run.log.close()
    lines = _lines(auth, run.id)
    assert sum(1 for ln in lines if ln["status"] == "paused") == 1
    doc = _ui(auth, run.id)
    assert doc["waiting_ms"] >= 7_500 and doc["unknown_ms"] == 0 and _sums(doc)
    assert len(doc["incidents"]) == 1


def test_a_yielded_run_logs_its_wait_once(tmp_path):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    clock = FakeClock()
    active = {"idle": 0}
    run, runner = _toy_runner(auth, ToyBackend(clock, start="list"), clock, mode=Mode.LIVE,
                              activity=FakeActivity(lambda: active["idle"]))
    for _ in range(30):            # the user is busy: the run yields before any input
        clock.advance(250)
        runner.step()
    active["idle"] = 10**9
    for _ in range(2):
        runner.step()
    run.log.close()
    lines = _lines(auth, run.id)
    assert sum(1 for ln in lines if ln["status"] == "yielded") == 1, [ln["status"] for ln in lines]
    doc = _ui(auth, run.id)
    assert doc["waiting_ms"] >= 7_000 and doc["unknown_ms"] == 0 and _sums(doc)


def test_ui_run_reads_an_older_log_that_repeated_waiting_lines(tmp_path):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    d = auth.ws.run_dir("toy-0001")
    d.mkdir(parents=True)
    rows = [(0, "menu", "running"), (100, None, "held"), (350, None, "held"), (600, None, "held"),
            (1100, "menu", "running"), (1200, None, "running"), (1300, "menu", "stopped")]
    write_run(d, ({"t_ms": t, "seq": i, "state": state, "fired": [], "refused": [],
                   "status": status, "pause": None, "frame": None, "decisions": [],
                   "swapped": False, "values": {}, "version": None} for i, (t, state, status) in enumerate(rows)))
    doc = _ui(auth, "toy-0001")
    assert doc["waiting_ms"] == 1000 and doc["unknown_ms"] == 100
    assert doc["dwell_ms"]["menu"] == 200 and _sums(doc)


# -- 3. the agent's drafts reach the panel's pending count -----------------------

def test_mcp_propose_and_verify_publish_pending(tmp_path):
    import uvicorn
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen()
    port = sock.getsockname()[1]
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    bus = Bus()
    sub = bus.subscribe(maxsize=10_000)
    server = uvicorn.Server(uvicorn.Config(create_app(auth, TOKEN, port, None, bus), log_level="warning", log_config=None,
                                           timeout_graceful_shutdown=2))
    t = threading.Thread(target=server.run, kwargs={"sockets": [sock]})
    t.start()
    deadline = time.monotonic() + WAIT_S
    while not server.started:
        assert time.monotonic() < deadline
        time.sleep(0.02)

    async def talk():
        c = httpx.AsyncClient(headers={"Authorization": f"Bearer {TOKEN}"}, timeout=WAIT_S)
        async with c, streamable_http_client(f"http://127.0.0.1:{port}/mcp", http_client=c) as (r, w, _):
            async with ClientSession(r, w) as s:
                await s.initialize()
                await s.call_tool("propose_change", {
                    "scenario": "toy", "patch": {"toy.yaml": yaml_with(go_threshold=0.85)}, "reason": "tune"})
                await s.call_tool("verify", {"scenario": "toy", "draft": "draft/1"})
    try:
        anyio.run(talk)
    finally:
        server.should_exit = True
        t.join(WAIT_S)
        sock.close()
    items = []
    while (it := sub.get(timeout=0.5)) is not None:
        items.append(it)
    assert [it for it in items if it["type"] == "pending"] == [{"type": "pending", "count": 1}] * 2


# -- 4. the token is stable across starts ---------------------------------------

def test_two_starts_reuse_the_token(tmp_path):
    first = serve.lock(tmp_path, free_port())
    first.release()
    second = serve.lock(tmp_path, free_port())
    second.release()
    assert first.token == second.token
    assert (tmp_path / "token").read_text(encoding="utf-8").strip() == first.token


def test_a_stale_daemon_json_keeps_the_token(tmp_path):
    first = serve.lock(tmp_path, free_port())
    first.sock.close()               # the daemon died: its daemon.json stays behind
    second = serve.lock(tmp_path, free_port())
    second.release()
    assert second.token == first.token


def test_deleting_the_token_file_rotates_it(tmp_path):
    first = serve.lock(tmp_path, free_port())
    first.release()
    (tmp_path / "token").unlink()
    second = serve.lock(tmp_path, free_port())
    second.release()
    assert second.token != first.token and len(second.token) >= 40


@pytest.mark.skipif(sys.platform == "win32", reason="no POSIX file modes")
def test_token_file_is_private(tmp_path):
    serve.lock(tmp_path, free_port()).release()
    assert (tmp_path / "token").stat().st_mode & 0o777 == 0o600


# -- 5. a swap that repeats a seq is still news ---------------------------------

def test_swapped_report_with_a_repeated_seq_is_published(tmp_path):
    from playlikeme.engine.runner import StepReport
    _, bus, host = make(tmp_path)
    sub = bus.subscribe()
    h = host_mod._Hosted("toy-0001", "toy", "live", "observe", None, None, None, None)
    listener = host._listener(h)
    listener(StepReport(5, "menu"))
    listener(StepReport(5, None, swapped=True))
    steps = []
    while (it := sub.get(timeout=0.2)) is not None:
        steps.append(it)
    assert [(s["seq"], s["swapped"]) for s in steps] == [(5, False), (5, True)]
    host.shutdown()


# -- 6. a go-live still waiting when the run ends is announced ------------------

class _GoLiveThenStop(Bus):
    """Goes live while the run steps, then stops it before the swap's safe point."""
    def __init__(self):
        super().__init__()
        self.auth = self.host = self.ref = None
        self.done = False

    def publish(self, item):
        super().publish(item)
        if item["type"] == "step" and not self.done:
            self.done = True
            rt = self.auth._runtime("toy")
            rt.runner.hold()           # halted: the swap could apply at once, so block it
            real = rt.runner.request_swap
            rt.runner.request_swap = lambda loaded: None
            try:
                self.auth.go_live("toy", self.ref)
            finally:
                rt.runner.request_swap = real
            self.host.stop(item["run"])


def test_run_ending_with_a_go_live_waiting_publishes_live_and_pending(tmp_path):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    bus = _GoLiveThenStop()
    host = RunnerHost(auth, bus, FakeClock, endless_backend)
    bus.auth, bus.host = auth, host
    bus.ref = auth.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "tune", Author("agent", "a"))
    sub = bus.subscribe(maxsize=10_000)
    rid = host.start("toy", "tab", mode="observe")
    _, seen = wait_for(sub, ended(rid))
    more = []
    while (it := sub.get(timeout=0.5)) is not None:
        more.append(it)
    after = more + [it for it in seen if it["type"] in ("live", "pending")]
    live = [it for it in after if it["type"] == "live"]
    assert live and live[-1]["going_live"] is None and live[-1]["scenario"] == "toy"
    assert [it for it in after if it["type"] == "pending"] == [{"type": "pending", "count": 0}]
    host.shutdown()


# -- 7. the run names the tab it drives -----------------------------------------

class _TitledBackend(ReplayBackend):
    def __init__(self):
        super().__init__([render("menu")], FakeClock())
        self.title = ""

    def attach(self, target):
        self.title = f"Tab for {target}"


def test_live_run_names_its_tab(tmp_path):
    _, bus, host = make(tmp_path, lambda target: _TitledBackend())
    sub = bus.subscribe(maxsize=10_000)
    rid = host.start("toy", "game", mode="observe")
    item, _ = wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid and it["status"] == "running")
    assert item["title"] == "Tab for game"
    assert next(r for r in host.runs() if r["run"] == rid)["title"] == "Tab for game"
    host.shutdown()


# -- 8. the mode sentence lists the real modes ----------------------------------

def test_mode_sentence_lists_every_mode(tmp_path):
    a = Api(tmp_path)
    try:
        r = a.post("/api/runs", {"scenario": "toy", "target": "tab"})
        assert r.json() == {"error": "mode is required: observe, safe or live"}
    finally:
        a.host.shutdown()


# -- 9. MCP answers stay small ----------------------------------------------------

def test_get_marks_returns_at_most_16_crops(tmp_path):
    from playlikeme.store.marks import Mark
    from fixtures.toy import BUTTONS
    from playlikeme.imageio import write_image
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    d = incident_folder(auth.ws, "toy-000001-stuck")
    (d / "frames").mkdir(parents=True)
    (d / "incident.json").write_text(json.dumps({"scenario_id": "toy"}), encoding="utf-8")
    write_image(d / "frames" / "000001.png", render("list"))
    go = BUTTONS["list"]["go0"]
    for i in range(20):
        auth.mark("toy", Mark("incident/toy-000001-stuck/1", (go.x + i % 5, go.y + i // 5, go.w, go.h), "should_match", "go"))
    items = tools.get_marks(auth, "toy", "go", 100)
    assert sum(1 for i in items if i["type"] == "image") == 16
    # get_samples, its old name, still answers the same
    assert tools.get_samples(auth, "toy", "go", 100) == items
    assert (auth.ws.scenario_dir("toy") / ".plm" / "marks" / "go" / "labels.json").is_file()


def test_get_handoffs_cuts_a_long_context(tmp_path):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    auth.handoff(None, "big", [], context={"blob": "x" * 50_000})
    text = tools.get_handoffs(auth)[0]["text"]
    line = next(ln for ln in text.splitlines() if ln.startswith("context: "))
    assert len(line.encode("utf-8")) < 4_200 and line.endswith("(truncated)")
    auth.handoff(None, "small", [], context={"a": 1})
    assert 'context: {"a": 1}' in tools.get_handoffs(auth)[0]["text"]


# -- 10. the page hand-off keeps the other query parameters ----------------------

def test_page_handoff_keeps_other_query_parameters(tmp_path):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    c = TestClient(create_app(auth, TOKEN, PORT), base_url=BASE, follow_redirects=False)
    r = c.get(f"/?scenario=toy&token={TOKEN}&run=toy-0002")
    assert r.status_code == 303 and r.headers["location"] == "/?scenario=toy&run=toy-0002"
    assert c.get(f"/?token={TOKEN}").headers["location"] == "/"


# -- 11. a handoff can be withdrawn ---------------------------------------------

def test_withdraw_a_handoff(tmp_path):
    a = Api(tmp_path)
    try:
        sub = a.bus.subscribe(maxsize=10_000)
        hid = a.post("/api/handoffs", {"note": "look"}).json()["id"]
        keep = a.post("/api/handoffs", {"note": "keep"}).json()["id"]
        r = a.post(f"/api/handoffs/{hid}/withdraw")
        assert r.status_code == 200 and r.json() == {"ok": True}
        assert wait_for(sub, lambda it: it["type"] == "pending")[0] == {"type": "pending", "count": 0}
        states = {h["id"]: h["state"] for h in a.get("/api/handoffs").json()}
        assert states == {hid: "withdrawn", keep: "new"}
        text = tools.get_handoffs(a.auth, include_answered=True)[0]["text"]
        assert "look" not in text and "keep" in text
        assert a.post("/api/handoffs/999/withdraw").status_code == 404
        with pytest.raises(StoreError):
            a.auth.reply_handoff(hid, "too late")
    finally:
        a.host.shutdown()


def test_withdrawn_handoff_stays_withdrawn_when_seen(tmp_path):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    hid = auth.handoff(None, "x", [])
    auth.withdraw_handoff(hid)
    auth.handoffs(mark_seen=True)
    auth.mark_handoffs_seen([hid])
    assert auth.handoffs(mark_seen=False)[0].state == "withdrawn"


def test_withdrawing_an_incident_handoff_takes_its_note_off_the_incident(tmp_path):
    from playlikeme.store.feedback import read_feedback
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    d = incident_folder(auth.ws, "toy-000001-stuck")
    (d / "incident.json").write_text(json.dumps({"scenario_id": "toy"}), encoding="utf-8")
    keep = auth.handoff("toy-000001-stuck", "keep this", [])
    hid = auth.handoff("toy-000001-stuck", "take this back", [])
    assert [r["note"] for r in read_feedback(d)] == ["keep this", "take this back"]
    auth.withdraw_handoff(hid)
    # a withdrawn handoff leaves nothing behind on the incident; the other stays
    assert [r["note"] for r in read_feedback(d)] == ["keep this"]
    assert "take this back" not in "".join(r["note"] for r in auth.incident("toy-000001-stuck").feedback)
    assert {h.id: h.state for h in auth.handoffs(mark_seen=False)} == {hid: "withdrawn", keep: "new"}


def test_feedback_written_before_handoffs_were_linked_is_kept_on_withdraw(tmp_path):
    from playlikeme.store.feedback import add_feedback, read_feedback
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    d = incident_folder(auth.ws, "toy-000002-stuck")
    (d / "incident.json").write_text(json.dumps({"scenario_id": "toy"}), encoding="utf-8")
    add_feedback(d, "an older note", [], "author", "2026-01-01T00:00:00")
    hid = auth.handoff("toy-000002-stuck", "newer", [])
    auth.withdraw_handoff(hid)
    assert [r["note"] for r in read_feedback(d)] == ["an older note"]


# -- 12. a busy workspace says so in one sentence --------------------------------

def test_busy_mutex_prints_the_plain_sentence(tmp_path, monkeypatch):
    ws = toy_workspace(tmp_path)
    monkeypatch.setattr(serve, "MUTEX_WAIT_S", 0.1)
    (ws / serve.MUTEX_NAME).write_text("")
    out = []
    assert serve.run(ws, free_port(), 1, out=out.append) == 1
    assert out == [serve._BUSY]


# -- 13. a file the OS is still deleting is retried, not fatal --------------------

def test_permission_error_on_the_mutex_is_retried(tmp_path, monkeypatch):
    real_open, fails = os.open, {"n": 3}

    def flaky(path, flags, *a):
        if str(path).endswith(serve.MUTEX_NAME) and fails["n"]:
            fails["n"] -= 1
            raise PermissionError(13, "delete pending")
        return real_open(path, flags, *a)
    monkeypatch.setattr(serve.os, "open", flaky)
    held = serve.lock(tmp_path, free_port())
    held.release()
    assert fails["n"] == 0


def test_permission_error_on_the_token_and_lock_files_is_retried(tmp_path, monkeypatch):
    real_open, fails = os.open, {"n": 4}

    def flaky(path, flags, *a):
        name = os.path.basename(str(path))
        if name.endswith(".tmp") and fails["n"]:
            fails["n"] -= 1
            raise PermissionError(13, "delete pending")
        return real_open(path, flags, *a)
    monkeypatch.setattr(serve.os, "open", flaky)
    held = serve.lock(tmp_path, free_port())
    held.release()
    assert fails["n"] == 0 and held.token


# -- 14. an earlier run's incident shows the frames after it ---------------------

def test_incident_of_an_earlier_run_has_frames_after(tmp_path):
    from test_daemon_uidata import rich_doc
    auth = Authoring(toy_workspace(tmp_path, rich_doc()), FakeClock())
    bus = Bus()
    host = RunnerHost(auth, bus, FakeClock, endless_backend)
    sub = bus.subscribe(maxsize=10_000)
    shots = ("menu", "list", "result") + ("blank",) * 4 + ("menu", "list", "result")
    first = host.replay("toy", frames(tmp_path, len(shots), "f1", shots))
    wait_for(sub, lambda it: it["type"] == "run" and it["run"] == first and it["status"] == "paused")
    host.resume(first)
    wait_for(sub, ended(first))
    second = host.replay("toy", frames(tmp_path, 3, "f2"))
    wait_for(sub, ended(second))
    [bundle] = auth.ws.incidents()
    view = auth.incident(bundle)
    assert view.frames_after and all(f.startswith(f"run/{first}/") for f in view.frames_after)
    host.shutdown()


# -- residual: a workspace that refuses files fails in one sentence, never spins --

def test_a_workspace_that_refuses_files_is_one_sentence_not_a_hang(tmp_path, monkeypatch):
    real_open = os.open

    def refused(path, flags, *a):
        if str(path).endswith(serve.MUTEX_NAME):
            raise PermissionError(13, "access denied")
        return real_open(path, flags, *a)
    monkeypatch.setattr(serve.os, "open", refused)
    monkeypatch.setattr(serve, "MUTEX_WAIT_S", 0.5)
    box = {}

    def target():
        try:
            serve.lock(tmp_path, free_port())
        except Exception as e:
            box["error"] = e
    t = threading.Thread(target=target, daemon=True)
    started = time.monotonic()
    t.start()
    t.join(0.5 + 1)
    assert not t.is_alive(), "lock() spins on a refused workspace"
    assert time.monotonic() - started < 1.5
    assert str(box["error"]) == f"PlayLikeMe cannot write to the workspace {tmp_path}"


def test_a_refused_lock_file_is_one_sentence(tmp_path, monkeypatch):
    real_open = os.open

    def refused(path, flags, *a):
        if str(path).endswith(".tmp"):
            raise PermissionError(13, "access denied")
        return real_open(path, flags, *a)
    monkeypatch.setattr(serve.os, "open", refused)
    monkeypatch.setattr(serve, "MUTEX_WAIT_S", 0.3)
    with pytest.raises(serve.WorkspaceUnwritable, match=r"^PlayLikeMe cannot write to the workspace "):
        serve.lock(tmp_path, free_port())
    assert not (tmp_path / serve.MUTEX_NAME).exists()


def test_serve_prints_the_unwritable_sentence(tmp_path, monkeypatch):
    ws = toy_workspace(tmp_path)
    real_open = os.open

    def refused(path, flags, *a):
        if str(path).endswith(serve.MUTEX_NAME):
            raise PermissionError(13, "access denied")
        return real_open(path, flags, *a)
    monkeypatch.setattr(serve.os, "open", refused)
    monkeypatch.setattr(serve, "MUTEX_WAIT_S", 0.2)
    out = []
    assert serve.run(ws, free_port(), 1, out=out.append) == 1
    assert out == [f"PlayLikeMe cannot write to the workspace {ws}"]
