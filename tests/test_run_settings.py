# PlayLikeMe - tests for the run settings this computer sets above the scenario's own
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""How long a run waits for the person at the computer, for a new picture and on an unknown screen:
the scenario's values are the default, and what is set in the start box goes before them, kept in
this workspace and never in the scenario."""
import json

import pytest

from fixtures import remote
from fixtures.runs import read_run
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from fixtures.workspace import toy_workspace
from playlikeme.authoring import removing
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.engine.activity import FakeActivity
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.engine.incident import IncidentKind
from playlikeme.mcp import tools
from playlikeme.scenario.load import load_scenario
from playlikeme.store.workspace import Workspace
from test_authoring_drafts import yaml_with
from test_daemon_host import ended, frames, make as make_host, wait_for
from test_launch_api import AUTH, make
from test_manage_scenarios import api, bin, until  # noqa: F401 - fixtures
from test_run_process import hosted, step  # noqa: F401 - a fixture

OWN = {"resume_after_idle_ms": 60000, "frame_stall_ms": 5000, "unknown_grace_ms": 3000}
URL = "/api/scenarios/toy/run-settings"


def doc(pause=None, stall=None, grace=None):
    d = toy_doc()
    if pause is not None:
        d["settings"] = {**d.get("settings", {}), "resume_after_idle_ms": pause}
    limits = {k: v for k, v in (("frame_stall_ms", stall), ("unknown_grace_ms", grace)) if v is not None}
    if limits:
        d["limits"] = {**d.get("limits", {}), **limits}
    return d


def version(folder, acts=True, **own):
    d = doc(**own)
    if not acts:
        d["states"]["menu"]["events"] = d["global_events"] = []
    return load_scenario(write_toy_scenario(folder, d))


def runner_of(loaded, given=None, idle=10 ** 9, **backend_kw):
    clock = FakeClock()
    return Runner(loaded, ToyBackend(clock, **backend_kw), clock, mode=Mode.LIVE, activity=FakeActivity(idle=idle), given=given)


# -- the engine ---------------------------------------------------------------------------------

def test_the_pause_set_here_wins_over_the_scenario_and_over_a_version_that_goes_live(tmp_path):
    r = runner_of(version(tmp_path / "a", pause=60000), {"resume_after_idle_ms": 5000}, idle=4000)
    assert r.step().status is RunStatus.YIELDED and "5" in r.yield_reason() and "60" not in r.yield_reason()
    r.request_swap(version(tmp_path / "b", pause=1000))
    assert r.step().status is RunStatus.YIELDED      # the version's own 1 s would have gone on
    r.activity.idle = 5000
    assert r.step().status is not RunStatus.YIELDED


def test_a_pause_of_nothing_never_gives_way(tmp_path):
    r = runner_of(version(tmp_path), {"resume_after_idle_ms": 0}, idle=0)
    assert all(x.status is not RunStatus.YIELDED for x in r.run(5))


def test_nothing_set_follows_the_version_that_goes_live(tmp_path):
    r = runner_of(version(tmp_path / "a", pause=60000), idle=4000)
    assert r.step().status is RunStatus.YIELDED
    r.request_swap(version(tmp_path / "b", pause=1000))
    r.step()
    assert r.step().status is not RunStatus.YIELDED


def paused_after(r, kind):
    """The time (ms) the run went on before it paused for `kind`."""
    began = r.clock.now_ms()
    last = r.run(200)[-1]
    assert last.pause is not None and last.pause.kind is kind
    return r.clock.now_ms() - began


@pytest.mark.parametrize("key, kind, backend", [
    ("frame_stall_ms", IncidentKind.CAPTURE_STALLED, {"freeze_after": 1}),
    ("unknown_grace_ms", IncidentKind.UNKNOWN_STATE, {"popup_at_seq": 0, "popup_covers_marker": True})])
def test_each_limit_set_here_wins_over_the_scenario_and_over_a_version_that_goes_live(tmp_path, key, kind, backend):
    own = {"stall": 2000, "grace": 2000, "acts": False}
    assert 2000 <= paused_after(runner_of(version(tmp_path / "a", **own), **backend), kind) < 3000
    assert 8000 <= paused_after(runner_of(version(tmp_path / "a", **own), {key: 8000}, **backend), kind) < 9000
    r = runner_of(version(tmp_path / "a", **own), {key: 8000}, **backend)
    r.request_swap(version(tmp_path / "b", stall=1000, grace=1000, acts=False))
    assert 8000 <= paused_after(r, kind) < 9000
    r = runner_of(version(tmp_path / "a", stall=9000, grace=9000, acts=False), **backend)
    r.request_swap(version(tmp_path / "b", **own))
    assert 2000 <= paused_after(r, kind) < 3000


# -- a hosted run reads them when it starts, and its log says what it used ------------------------

def first_line(auth, rid):
    return read_run(auth.ws.run_dir(rid))[0]


def test_a_run_uses_them_and_its_first_line_says_where_each_came_from(tmp_path):
    auth, bus, host = make_host(tmp_path)
    auth.ws.save_run_choice("toy", {"frame_stall_ms": 20000})
    sub = bus.subscribe()
    rid = host.start("toy", "tab", mode="observe")
    wait_for(sub, lambda it: it["type"] == "step" and it["run"] == rid)
    auth.ws.save_run_choice("toy", {"frame_stall_ms": 30000})     # for the next run
    assert host._runs[rid].runner.given == {"frame_stall_ms": 20000}
    host.stop(rid)
    wait_for(sub, ended(rid))
    host.shutdown()
    lines = read_run(auth.ws.run_dir(rid))
    assert lines[0]["run_settings"] == {
        "resume_after_idle_ms": {"ms": 60000, "from": "scenario"},
        "frame_stall_ms": {"ms": 20000, "from": "computer"},
        "unknown_grace_ms": {"ms": lines[0]["run_settings"]["unknown_grace_ms"]["ms"], "from": "scenario"}}
    assert all("run_settings" not in ln for ln in lines[1:])


def test_a_run_in_its_own_process_is_given_them(hosted):  # noqa: F811
    auth, sub, host = hosted(remote.in_use)       # somebody at the computer all along
    auth.ws.save_run_choice("toy", {"resume_after_idle_ms": 0})
    rid = host.start("toy", "tab")
    while not step(it := sub.get(timeout=30) or {"type": ""}):
        pass
    assert it["status"] != "yielded"
    host.stop(rid)
    assert host._runs[rid].done.wait(30)
    assert first_line(auth, rid)["run_settings"]["resume_after_idle_ms"] == {"ms": 0, "from": "computer"}


def test_a_replay_uses_the_scenarios_own(tmp_path):
    auth, bus, host = make_host(tmp_path)
    auth.ws.save_run_choice("toy", {"frame_stall_ms": 20000})
    sub = bus.subscribe()
    rid = host.replay("toy", frames(tmp_path, 3))
    wait_for(sub, ended(rid))
    host.shutdown()
    assert {v["from"] for v in first_line(auth, rid)["run_settings"].values()} == {"scenario"}


# -- the API ------------------------------------------------------------------------------------

def put(c, body, url=URL):
    return c.put(url, headers=AUTH, json=body)


def test_at_first_they_are_the_scenarios_own(tmp_path):
    _, c = make(tmp_path, doc(60000, 5000, 3000))
    assert c.get(URL, headers=AUTH).json() == {**OWN, "default": OWN}


def test_each_is_set_and_given_back_alone_and_the_scenario_is_not_changed(tmp_path):
    ws, c = make(tmp_path, doc(60000, 5000, 3000))
    before = (ws / "scenarios/toy/toy.yaml").read_bytes()
    assert put(c, {"resume_after_idle_ms": 0}).json() == {**OWN, "resume_after_idle_ms": 0, "default": OWN}
    assert put(c, {"frame_stall_ms": 20000}).json() == {**OWN, "resume_after_idle_ms": 0, "frame_stall_ms": 20000, "default": OWN}
    assert json.loads((ws / "workspace.json").read_text())["run"] == {"toy": {"resume_after_idle_ms": 0, "frame_stall_ms": 20000}}
    assert put(c, {"resume_after_idle_ms": None}).json()["resume_after_idle_ms"] == 60000
    assert put(c, {"frame_stall_ms": 5000}).json() == {**OWN, "default": OWN}      # the default itself forgets it
    assert "run" not in json.loads((ws / "workspace.json").read_text())
    assert (ws / "scenarios/toy/toy.yaml").read_bytes() == before


def test_a_scenarios_own_odd_value_is_used_and_can_be_gone_back_to(tmp_path):
    _, c = make(tmp_path, doc(86_400_000, 1500, 0))
    own = {"resume_after_idle_ms": 86_400_000, "frame_stall_ms": 1500, "unknown_grace_ms": 0}
    assert c.get(URL, headers=AUTH).json() == {**own, "default": own}
    put(c, {"resume_after_idle_ms": 30000, "frame_stall_ms": 3000, "unknown_grace_ms": 2000})
    assert put(c, own).json() == {**own, "default": own}


@pytest.mark.parametrize("key, bad", [
    ("resume_after_idle_ms", 121_000), ("resume_after_idle_ms", 500), ("resume_after_idle_ms", -1000),
    ("resume_after_idle_ms", 1500), ("resume_after_idle_ms", True), ("resume_after_idle_ms", "5000"),
    ("frame_stall_ms", 0), ("frame_stall_ms", 61_000), ("unknown_grace_ms", 0), ("unknown_grace_ms", 2000.5)])
def test_out_of_range_is_refused_by_name_and_nothing_is_kept(tmp_path, key, bad):
    ws, c = make(tmp_path)
    other = next(k for k in OWN if k != key)
    r = put(c, {other: 7000, key: bad})
    assert r.status_code == 400 and r.json()["code"] == "bad_run_setting" and key in r.json()["error"]
    assert Workspace(ws).run_choice("toy") == {}


@pytest.mark.parametrize("kept", [5, {"toy": 5}, {"toy": {"frame_stall_ms": "x", "unknown_grace_ms": 999_000, "other": 1}}])
def test_what_was_kept_by_hand_and_is_not_one_is_ignored(tmp_path, kept):
    ws, c = make(tmp_path, doc(60000, 5000, 3000))
    (ws / "workspace.json").write_text(json.dumps({"run": kept}), encoding="utf-8")
    assert c.get(URL, headers=AUTH).json() == {**OWN, "default": OWN}


def test_a_broken_settings_file_is_refused_and_left(tmp_path):
    ws, c = make(tmp_path)
    (ws / "workspace.json").write_text("{oops", encoding="utf-8")
    assert put(c, {"frame_stall_ms": 9000}).status_code == 500
    Authoring(ws, FakeClock())                      # nor does a start touch it
    assert (ws / "workspace.json").read_text() == "{oops"


def test_an_unknown_scenario_is_404(tmp_path):
    _, c = make(tmp_path)
    assert put(c, {"frame_stall_ms": 9000}, "/api/scenarios/nope/run-settings").status_code == 404


# -- what is kept goes with its scenario, the page and window the same ------------------------------

def set_both(ws):
    ws.save_run_choice("toy", {"frame_stall_ms": 9000})
    ws.save_launch_choice("toy", {"window": [400, 600]})


def kept(ws):
    return bool(ws.run_choice("toy")), bool(ws.launch_choice("toy"))


def test_they_stay_while_a_deletion_can_be_undone_and_go_when_it_cannot(api, bin, monkeypatch):  # noqa: F811
    monkeypatch.setattr(removing, "HOLD_S", 0.3)
    ws = api.auth.ws
    set_both(ws)
    api.post("/api/scenarios/toy/delete")
    assert kept(ws) == (True, True)
    Authoring(ws.root, FakeClock()).removing.close()       # a start meanwhile keeps them too
    assert kept(ws) == (True, True)
    until(lambda: bin)
    until(lambda: kept(ws) == (False, False))


def test_they_come_back_with_a_deletion_undone(api, bin):  # noqa: F811
    set_both(api.auth.ws)
    api.auth.removing.remove("toy")
    api.auth.removing.restore("toy")
    assert kept(api.auth.ws) == (True, True)


def test_deleted_for_good_they_go_at_once(api, monkeypatch):  # noqa: F811
    monkeypatch.setattr(removing, "has_bin", lambda _p: False)
    set_both(api.auth.ws)
    api.auth.removing.remove("toy")
    assert kept(api.auth.ws) == (False, False)


def test_a_start_drops_what_no_folder_has_the_name_of(tmp_path):
    ws = toy_workspace(tmp_path)
    (ws / "workspace.json").write_text(json.dumps({
        "runs_keep": 2, "launch": {"toy": {"window": [400, 600]}, "gone": {"window": [400, 600]}},
        "run": {"gone": {"frame_stall_ms": 9000}}}), encoding="utf-8")
    Authoring(ws, FakeClock())
    assert json.loads((ws / "workspace.json").read_text()) == {"runs_keep": 2, "launch": {"toy": {"window": [400, 600]}}}


def test_a_start_that_cannot_see_the_scenarios_drops_nothing(tmp_path):
    ws = toy_workspace(tmp_path)
    Workspace(ws).save_run_choice("toy", {"frame_stall_ms": 9000})
    Authoring(ws, FakeClock(), scenarios=tmp_path / "not there")
    assert Workspace(ws).run_choice("toy") == {"frame_stall_ms": 9000}


# -- the agent is told -----------------------------------------------------------------------------

def test_the_agent_reads_what_is_set_here(tmp_path):
    auth = Authoring(toy_workspace(tmp_path, doc(60000, 5000, 3000)), FakeClock())

    def said():
        return [[x for x in tools_text.splitlines() if "set on this computer" in x]
                for tools_text in (tools.get_status(auth)[0]["text"], tools.get_scenario(auth, "toy")[0]["text"])]
    assert said() == [[], []]
    auth.ws.save_run_choice("toy", {"frame_stall_ms": 5000})       # the scenario's own by now: no difference
    assert said() == [[], []]
    auth.ws.save_run_choice("toy", {"resume_after_idle_ms": 0, "unknown_grace_ms": 9000})
    for [line] in said():
        assert "resume_after_idle_ms 0" in line and "60000" in line
        assert "unknown_grace_ms 9000" in line and "3000" in line and "frame_stall_ms" not in line


def test_a_draft_that_changes_one_is_told_it_is_not_used_here(tmp_path):
    auth = Authoring(toy_workspace(tmp_path, doc(60000, 5000, 3000)), FakeClock())

    def propose(**own):
        import yaml
        return tools.propose_change(auth, "toy", {"toy.yaml": yaml.safe_dump(doc(**own), sort_keys=False)}, "tune")[0]["text"]
    assert "this computer" not in propose(pause=60000, stall=8000, grace=3000)
    auth.ws.save_run_choice("toy", {"frame_stall_ms": 20000})
    text = propose(pause=60000, stall=9000, grace=3000)
    assert "frame_stall_ms 9000" in text and "20000" in text and "not used on this computer" in text
    assert "not used on this computer" not in propose(pause=30000, stall=5000, grace=3000)
    assert "not used on this computer" not in tools.propose_change(
        auth, "toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "tune")[0]["text"]
