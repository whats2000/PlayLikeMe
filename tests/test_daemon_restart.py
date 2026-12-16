# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The daemon restarting itself on the version on disk: POST /api/restart, the live run it
stops and continues, and the new process picking it up."""
import json
import os
import socket
import sys
import time

import httpx
import pytest
from starlette.testclient import TestClient

from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon import restart as restart_mod
from playlikeme.daemon import serve
from playlikeme.daemon.app import create_app
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.chrome_port import ChromePort
from playlikeme.daemon.host import RunnerHost
from playlikeme.engine.runlog import RunLog
from playlikeme.store.git import StoreError

from test_daemon_host import WAIT_S, endless_backend, ended, frames, make, wait_for
from test_daemon_serve import free_port, run_serve

PORT = 47616
TOKEN = "t0ken-for-tests"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def stepping(sub, run):
    return wait_for(sub, lambda it: it["type"] == "step" and it["run"] == run)


# -- the host: stopping for a restart ---------------------------------------------

def test_stop_for_restart_ends_a_live_run_with_the_reason_restart(tmp_path):
    _, bus, host = make(tmp_path)
    sub = bus.subscribe()
    rid = host.start("toy", "my tab", mode="observe")
    stepping(sub, rid)
    going = host.stop_for_restart()
    end, _ = wait_for(sub, ended(rid))
    assert (end["status"], end["reason"]) == ("stopped", "restart")
    assert going == [{"run": rid, "scenario": "toy", "mode": "observe", "tab": "my tab"}]
    host.shutdown()


def test_stop_for_restart_closes_the_host_to_new_runs(tmp_path):
    _, _, host = make(tmp_path)
    host.stop_for_restart()
    with pytest.raises(StoreError):
        host.start("toy", "tab", mode="observe")
    host.shutdown()


def test_only_a_live_run_that_was_going_continues(tmp_path):
    """A held run and a replay are stopped too (the process ends) but are not started again."""
    _, bus, host = make(tmp_path, extra=("other",))
    sub = bus.subscribe()
    held = host.start("other", "tab", mode="observe")
    stepping(sub, held)
    host.hold(held)
    wait_for(sub, lambda it: it["type"] == "run" and it["run"] == held and it["status"] == "held")
    replay = host.replay("toy", frames(tmp_path, 60))
    stepping(sub, replay)
    assert host.stop_for_restart() == []
    assert {r["run"]: r["status"] for r in host.runs()} == {held: "stopped", replay: "stopped"}
    host.shutdown()


def test_a_run_started_as_a_continuation_names_the_one_it_continues(tmp_path):
    auth, bus, host = make(tmp_path)
    sub = bus.subscribe()
    first = host.start("toy", "tab", mode="observe")
    stepping(sub, first)
    host.stop_for_restart()
    wait_for(sub, ended(first))
    host.shutdown()
    _, bus2, host2 = make(tmp_path / "again")
    rid = host2.start("toy", "tab", mode="observe", continues="toy-0007")
    stepping(bus2.subscribe(), rid)
    host2.stop(rid)
    host2.shutdown()
    lines = list(RunLog.read(host2.auth.ws.runs_dir / rid / "log.jsonl"))
    assert lines[0]["continues"] == "toy-0007"
    assert all("continues" not in ln for ln in lines[1:])
    assert all("continues" not in ln for ln in RunLog.read(auth.ws.runs_dir / first / "log.jsonl"))


# -- the controller ----------------------------------------------------------------

def controller(tmp_path):
    exits = []
    r = restart_mod.Restart(tmp_path, exit=lambda: exits.append(time.monotonic()))
    return r, exits


def test_one_restart_at_a_time(tmp_path):
    r, _ = controller(tmp_path)
    r.claim()
    with pytest.raises(restart_mod.AlreadyRestarting):
        r.claim()


def test_a_live_run_is_stopped_and_written_down_before_the_daemon_exits(tmp_path):
    _, bus, host = make(tmp_path)
    sub = bus.subscribe()
    rid = host.start("toy", "my tab", mode="safe")
    stepping(sub, rid)
    written = []
    r = restart_mod.Restart(host.auth.ws.root, exit=lambda: written.append(
        json.loads((host.auth.ws.root / "restart.json").read_text(encoding="utf-8"))))
    r.claim()
    r.go(host, ChromePort(9444))
    assert r.finished.wait(WAIT_S)
    assert written == [{"scenario": "toy", "mode": "safe", "tab": "my tab", "chrome_port": 9444, "run": rid}]
    host.shutdown()


def test_no_live_run_writes_nothing_but_still_exits(tmp_path):
    _, _, host = make(tmp_path)
    r, exits = controller(host.auth.ws.root)
    r.claim()
    r.go(host, ChromePort(9333))
    assert r.finished.wait(WAIT_S)
    assert len(exits) == 1
    assert not (host.auth.ws.root / "restart.json").exists()
    host.shutdown()


# -- the route ---------------------------------------------------------------------

class Rig:
    def __init__(self, tmp_path, with_restart=True):
        auth = Authoring(toy_workspace(tmp_path), FakeClock())
        self.bus = Bus()
        self.host = RunnerHost(auth, self.bus, FakeClock, endless_backend)
        self.exits = []
        self.restart = (restart_mod.Restart(auth.ws.root, exit=lambda: self.exits.append(1))
                        if with_restart else None)
        app = create_app(auth, TOKEN, PORT, self.host, self.bus, restart=self.restart)
        self.client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")

    def post(self):
        return self.client.post("/api/restart", headers=AUTH, json={})


def test_the_route_answers_202_with_the_version_on_disk_then_exits(tmp_path, monkeypatch):
    monkeypatch.setattr("playlikeme.daemon.api.disk_version", lambda: "9.9.9")
    rig = Rig(tmp_path)
    r = rig.post()
    assert r.status_code == 202
    assert r.json() == {"restarting": True, "version": "9.9.9"}
    assert rig.restart.finished.wait(WAIT_S)
    assert rig.exits == [1]
    rig.host.shutdown()


def test_a_second_request_while_restarting_is_409(tmp_path):
    rig = Rig(tmp_path)
    assert rig.post().status_code == 202
    again = rig.post()
    assert again.status_code == 409
    assert "restarting" in again.json()["error"]
    assert rig.restart.finished.wait(WAIT_S)
    rig.host.shutdown()


def test_the_route_needs_the_token(tmp_path):
    rig = Rig(tmp_path)
    assert rig.client.post("/api/restart", json={}).status_code == 401
    assert rig.exits == []
    rig.host.shutdown()


def test_a_daemon_that_cannot_restart_says_so(tmp_path):
    rig = Rig(tmp_path, with_restart=False)
    r = rig.post()
    assert r.status_code == 503
    rig.host.shutdown()


# -- the serve loop ----------------------------------------------------------------

def wait_url(port, token, path="/api/ping"):
    deadline = time.monotonic() + WAIT_S
    while True:
        try:
            return httpx.get(f"http://127.0.0.1:{port}{path}",
                             headers={"Authorization": f"Bearer {token}"}, timeout=2)
        except httpx.TransportError:
            assert time.monotonic() < deadline
            time.sleep(0.05)


def test_serve_spawns_the_new_process_once_it_has_let_go_of_the_port(tmp_path, monkeypatch):
    ws = toy_workspace(tmp_path)
    port = free_port()
    seen = []

    def spawn():
        with socket.socket() as s:   # the new process must be able to take the port and the lock
            s.bind(("127.0.0.1", port))
        seen.append((ws / "daemon.json").exists())
    monkeypatch.setattr(restart_mod, "spawn_self", spawn)
    out = []
    t, box, ready = run_serve(ws, port, out)
    assert ready.wait(WAIT_S)
    token = json.loads((ws / "daemon.json").read_text())["token"]
    wait_url(port, token)
    r = httpx.post(f"http://127.0.0.1:{port}/api/restart", headers={"Authorization": f"Bearer {token}"},
                   json={}, timeout=5)
    assert r.status_code == 202 and r.json()["restarting"] is True
    t.join(WAIT_S)
    assert not t.is_alive() and box["rc"] == 0
    assert seen == [False]   # called once, with the lock already released


def test_serve_does_not_spawn_when_it_is_stopped_the_usual_way(tmp_path, monkeypatch):
    ws = toy_workspace(tmp_path)
    port = free_port()
    seen = []
    monkeypatch.setattr(restart_mod, "spawn_self", lambda: seen.append(1))
    t, box, ready = run_serve(ws, port, [])
    assert ready.wait(WAIT_S)
    box["server"].should_exit = True
    t.join(WAIT_S)
    assert not t.is_alive() and seen == []


def test_a_restart_that_cannot_spawn_says_so(tmp_path, monkeypatch):
    ws = toy_workspace(tmp_path)
    port = free_port()

    def spawn():
        raise OSError("no such interpreter")
    monkeypatch.setattr(restart_mod, "spawn_self", spawn)
    out = []
    t, box, ready = run_serve(ws, port, out)
    assert ready.wait(WAIT_S)
    token = json.loads((ws / "daemon.json").read_text())["token"]
    wait_url(port, token)
    httpx.post(f"http://127.0.0.1:{port}/api/restart", headers={"Authorization": f"Bearer {token}"},
               json={}, timeout=5)
    t.join(WAIT_S)
    assert not t.is_alive() and box["rc"] == 1
    assert any("could not restart" in line and "no such interpreter" in line for line in out)


def serve_with_file(tmp_path, monkeypatch, content):
    ws = toy_workspace(tmp_path)
    (ws / "restart.json").write_text(content if isinstance(content, str) else json.dumps(content),
                                     encoding="utf-8")
    monkeypatch.setattr(serve, "cdp_backend_factory", lambda chrome: endless_backend)
    port = free_port()
    t, box, ready = run_serve(ws, port, [])
    assert ready.wait(WAIT_S)
    return ws, port, t, box


def stop_serve(t, box):
    box["server"].should_exit = True
    t.join(WAIT_S)
    assert not t.is_alive()


def test_start_up_with_restart_json_deletes_it_and_continues_the_run(tmp_path, monkeypatch):
    ws, port, t, box = serve_with_file(
        tmp_path, monkeypatch,
        {"scenario": "toy", "mode": "observe", "tab": "my tab", "chrome_port": 9444, "run": "toy-0007"})
    try:
        assert not (ws / "restart.json").exists()
        token = json.loads((ws / "daemon.json").read_text())["token"]
        deadline = time.monotonic() + WAIT_S
        while True:   # the continued run, its first step logged
            st = {s["id"]: s for s in wait_url(port, token, "/api/status").json()}["toy"]
            if st["run"] and st["run_status"] == "running" and st["mode"] == "observe":
                break
            assert time.monotonic() < deadline
            time.sleep(0.05)
        log = ws / "runs" / st["run"] / "log.jsonl"
        while not log.exists() or not log.read_text(encoding="utf-8").strip():
            assert time.monotonic() < deadline
            time.sleep(0.05)
        assert json.loads(log.read_text(encoding="utf-8").splitlines()[0])["continues"] == "toy-0007"
    finally:
        stop_serve(t, box)


def test_start_up_uses_the_chrome_port_the_run_had(tmp_path, monkeypatch):
    chrome = []
    ws = toy_workspace(tmp_path)
    (ws / "restart.json").write_text(json.dumps(
        {"scenario": "toy", "mode": "observe", "tab": "t", "chrome_port": 9444, "run": "toy-0001"}), encoding="utf-8")
    monkeypatch.setattr(serve, "cdp_backend_factory", lambda c: chrome.append(c) or endless_backend)
    t, box, ready = run_serve(ws, free_port(), [])
    try:
        assert ready.wait(WAIT_S)
        assert chrome[0].value == 9444
    finally:
        stop_serve(t, box)


def test_start_up_without_restart_json_starts_nothing(tmp_path, monkeypatch):
    ws = toy_workspace(tmp_path)
    monkeypatch.setattr(serve, "cdp_backend_factory", lambda chrome: endless_backend)
    port = free_port()
    t, box, ready = run_serve(ws, port, [])
    try:
        assert ready.wait(WAIT_S)
        token = json.loads((ws / "daemon.json").read_text())["token"]
        st = {s["id"]: s for s in wait_url(port, token, "/api/status").json()}["toy"]
        assert st["run"] is None
        assert not (ws / "runs").exists() or not list((ws / "runs").iterdir())
    finally:
        stop_serve(t, box)


@pytest.mark.parametrize("content", [
    "not json",
    "[]",
    {"scenario": "toy"},
    {"scenario": "nope", "mode": "observe", "tab": "t", "chrome_port": 9444, "run": "x"},
    {"scenario": "toy", "mode": "turbo", "tab": "t", "chrome_port": 9444, "run": "x"},
])
def test_a_restart_json_that_cannot_be_used_is_deleted_and_starts_nothing(tmp_path, monkeypatch, content):
    ws, port, t, box = serve_with_file(tmp_path, monkeypatch, content)
    try:
        assert not (ws / "restart.json").exists()
        token = json.loads((ws / "daemon.json").read_text())["token"]
        st = {s["id"]: s for s in wait_url(port, token, "/api/status").json()}["toy"]
        assert st["run"] is None
    finally:
        stop_serve(t, box)


# -- the real spawn ----------------------------------------------------------------

def test_spawn_self_runs_the_same_interpreter_with_the_same_arguments_folder_and_environment(
        tmp_path, monkeypatch):
    out = tmp_path / "child.json"
    code = ("import json, os, sys; "
            "json.dump({'exe': sys.executable, 'argv': sys.argv[1:], 'cwd': os.getcwd(), 'env': os.environ['PLM_X']}, "
            f"open({str(out)!r}, 'w'))")
    here = tmp_path / "elsewhere"
    here.mkdir()
    monkeypatch.chdir(here)
    monkeypatch.setenv("PLM_X", "kept")
    monkeypatch.setattr(sys, "orig_argv", ["python-by-another-name", "-c", code, "serve", "--port", "1"])
    restart_mod.spawn_self()
    deadline = time.monotonic() + WAIT_S
    while not out.exists() or not out.read_text(encoding="utf-8"):
        assert time.monotonic() < deadline
        time.sleep(0.05)
    got = json.loads(out.read_text(encoding="utf-8"))
    assert got["exe"] == sys.executable and got["argv"] == ["serve", "--port", "1"] and got["env"] == "kept"
    assert os.path.samefile(got["cwd"], here)
