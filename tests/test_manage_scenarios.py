# PlayLikeMe - the folder of scenarios: one deleted and brought back, the folder shown and read again
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""No test here touches the computer's own recycle bin or opens a window."""
import shutil
import threading
import time

import pytest

from fixtures.toy import write_toy_scenario
from playlikeme.authoring import Authoring
from playlikeme.authoring import removing
from playlikeme.clock import FakeClock
from playlikeme.daemon import api as api_mod
from test_add_scenario import git
from test_daemon_api import Api
from test_daemon_host import ended, frames, wait_for


@pytest.fixture
def bin(tmp_path, monkeypatch):
    """The recycle bin of these tests: what goes to it, and from where."""
    d = tmp_path / "bin"
    d.mkdir()
    was = []

    def put(path):
        was.append(path)
        shutil.move(path, d / f"{len(was)}")
    monkeypatch.setattr(removing, "to_bin", put)
    monkeypatch.setattr(removing, "has_bin", lambda _p: True)
    return was


@pytest.fixture
def api(tmp_path, bin):
    a = Api(tmp_path)
    yield a
    a.host.shutdown()


def ids(api):
    return [s["id"] for s in api.get("/api/status").json()]


def aside(api):
    return [p.name for p in api.auth.ws.scenarios_dir.iterdir() if p.name.startswith(".deleted-")]


def until(what, s=10):
    end = time.monotonic() + s
    while not what():
        assert time.monotonic() < end, "timed out"
        time.sleep(0.02)


def test_deleted_then_undone_it_is_the_same_scenario_with_its_history(api, bin):
    folder = api.auth.ws.scenarios_dir / "toy"
    api.get("/api/status")
    (folder / "notes.txt").write_text("mine", encoding="utf-8")
    git(folder, "add", "-A")
    git(folder, "commit", "-m", "not pushed")
    head = git(folder, "rev-parse", "HEAD")
    sub = api.bus.subscribe()
    assert api.post("/api/scenarios/toy/delete").json() == {"ok": True}
    assert ids(api) == [] and not folder.exists() and bin == []
    item, _ = wait_for(sub, lambda m: m["type"] == "scenarios")
    assert item["status"] == [] and item["live"] == {}
    assert api.post("/api/scenarios/toy/undelete").json() == {"ok": True}
    assert ids(api) == ["toy"] and git(folder, "rev-parse", "HEAD") == head and aside(api) == []
    assert api.get("/api/scenarios/toy").status_code == 200


def test_after_a_while_it_goes_to_the_bin_from_where_it_was(tmp_path, bin, monkeypatch):
    monkeypatch.setattr(removing, "HOLD_S", 0.2)
    api = Api(tmp_path)
    folder = api.auth.ws.scenarios_dir / "toy"
    api.post("/api/scenarios/toy/delete")
    until(lambda: bin)
    until(lambda: not aside(api))
    assert bin == [folder] and not folder.exists()
    r = api.post("/api/scenarios/toy/undelete")
    assert (r.status_code, r.json()["code"]) == (404, "gone")
    api.host.shutdown()


def test_a_new_one_of_that_name_stays_when_the_old_one_goes(api, bin):
    api.post("/api/scenarios/toy/delete")
    api.post("/api/scenarios", {"name": "toy"})
    r = api.post("/api/scenarios/toy/undelete")
    assert (r.status_code, r.json()["code"], r.json()["scenario"]) == (409, "taken", "toy")
    at, name, _ = api.auth.removing._aside()[0]
    api.auth.removing._recycle(at, name)
    assert ids(api) == ["toy"] and [p.name for p in bin] == [f".deleted-{at}-toy"]


@pytest.mark.parametrize("why", ["no bin", "refused"])
def test_what_cannot_go_to_a_bin_is_kept_and_can_still_come_back(api, bin, monkeypatch, why):
    if why == "no bin":
        monkeypatch.setattr(removing, "has_bin", lambda _p: False)
    else:
        monkeypatch.setattr(removing, "to_bin", lambda _p: (_ for _ in ()).throw(OSError("full")))
    api.post("/api/scenarios/toy/delete")
    monkeypatch.setattr(removing, "HOLD_S", 0.0)
    api.auth.removing._settle()
    assert len(aside(api)) == 1 and ids(api) == [] and bin == []
    api.post("/api/scenarios/toy/undelete")
    assert ids(api) == ["toy"]


def test_a_daemon_that_ended_leaves_it_to_the_next_one(api, bin, monkeypatch):
    api.post("/api/scenarios/toy/delete")
    api.auth.removing.close()
    assert len(aside(api)) == 1
    again = Authoring(api.auth.ws.root, FakeClock())
    again.removing.restore("toy")
    assert again.scenario_ids() == ["toy"]
    again.removing.remove("toy")
    again.removing.close()
    monkeypatch.setattr(removing, "HOLD_S", 0.05)
    third = Authoring(api.auth.ws.root, FakeClock())
    until(lambda: bin)
    third.removing.close()


def test_one_that_runs_is_not_deleted_and_none_starts_while_it_goes(api, tmp_path, monkeypatch):
    sub = api.bus.subscribe()
    body = {"scenario": "toy", "frames_dir": str(frames(tmp_path, 400))}
    rid = api.post("/api/runs/replay", body).json()["run"]
    r = api.post("/api/scenarios/toy/delete")
    assert (r.status_code, r.json()["code"]) == (409, "running")
    assert ids(api) == ["toy"]
    api.post(f"/api/runs/{rid}/stop")
    wait_for(sub, ended(rid))
    inside, go = threading.Event(), threading.Event()
    real = api.auth.removing.remove

    def slow(sid):
        inside.set()
        go.wait(10)
        real(sid)
    monkeypatch.setattr(api.auth.removing, "remove", slow)
    t = threading.Thread(target=lambda: api.post("/api/scenarios/toy/delete"))
    t.start()
    assert inside.wait(10)
    assert api.post("/api/runs/replay", body).status_code == 400
    go.set()
    t.join(10)
    assert ids(api) == []


def test_a_folder_in_use_stays_and_says_so(api, monkeypatch):
    def held(_a, _b):
        raise PermissionError("in use")
    monkeypatch.setattr(removing, "move_folder", held)
    r = api.post("/api/scenarios/toy/delete")
    assert (r.status_code, r.json()["code"]) == (409, "inUse")
    assert ids(api) == ["toy"] and api.get("/api/scenarios/toy").status_code == 200


def test_one_that_is_not_there(api):
    assert api.post("/api/scenarios/none/delete").status_code == 404
    assert api.post("/api/scenarios/none/undelete").json()["code"] == "gone"


def test_read_again_the_list_is_the_folder_as_it_is_now(api):
    d = api.auth.ws.scenarios_dir
    write_toy_scenario(d / "copied")
    sub = api.bus.subscribe()
    assert api.post("/api/scenarios/reread").json() == {"ok": True}
    item, _ = wait_for(sub, lambda m: m["type"] == "scenarios")
    assert [s["id"] for s in item["status"]] == ["copied", "toy"]


@pytest.mark.parametrize("junk", ["empty", "broken git"])
def test_a_folder_that_is_no_scenario_does_not_hide_the_others(api, junk):
    d = api.auth.ws.scenarios_dir / "junk"
    d.mkdir()
    if junk == "broken git":
        (d / ".git").write_text("gitdir: nowhere", encoding="utf-8")
    assert "toy" in ids(api)
    assert api.get("/api/pending").status_code == 200


def test_the_folder_is_shown(api, monkeypatch):
    shown = []
    monkeypatch.setattr(api_mod, "show_folder", shown.append)
    assert api.post("/api/scenarios/open").json() == {"ok": True}
    assert shown == [api.auth.ws.scenarios_dir]
