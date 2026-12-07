# PlayLikeMe - tests for the state-graph runner, on the toy world
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import copy

import pytest

from fixtures.nodes import Raises  # registers the local.test_* nodes
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.incident import IncidentKind
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.scenario.load import load_scenario


@pytest.fixture
def toy(tmp_path):
    def make(doc=None, mode=Mode.LIVE, **backend_kw):
        clock = FakeClock()
        loaded = load_scenario(write_toy_scenario(tmp_path, doc))
        backend = ToyBackend(clock, **backend_kw)
        return Runner(loaded, backend, clock, mode=mode, seed=1), backend, clock
    return make


def states(reports):
    out = []
    for r in reports:
        if r.state and (not out or out[-1] != r.state):
            out.append(r.state)
    return out


def test_happy_path_menu_to_result(toy):
    runner, backend, _ = toy()
    reports = runner.run(6)
    assert states(reports)[:3] == ["menu", "list", "result"]
    assert backend.chosen_row == 1
    assert all(r.pause is None for r in reports)


def test_observe_sends_no_input(toy):
    runner, backend, _ = toy(mode=Mode.OBSERVE)
    reports = runner.run(5)
    assert backend.inputs == []
    assert all(r.state == "menu" for r in reports)
    assert any(e.kind == "would_fire" and e.detail["event"] == "start" for e in runner.trace.entries())


def test_safe_refuses_irreversible_pick(toy):
    runner, backend, _ = toy(mode=Mode.SAFE)
    reports = runner.run(6)
    assert ("pick_row_1", "safe mode") in [x for r in reports for x in r.refused]
    assert backend.chosen_row is None
    assert backend.screen == "list"


def test_irreversible_reverified_on_fresh_frame(toy):
    runner, backend, _ = toy(flip_row1=30)
    reports = runner.run(8)
    assert ("pick_row_1", "precondition changed") in [x for r in reports for x in r.refused]
    assert backend.chosen_row is None


def test_popup_dismissed_by_global_event(toy):
    runner, backend, _ = toy(popup_at_seq=2)
    reports = runner.run(10)
    assert any("close_popup" in r.fired for r in reports)
    assert backend.popup is False
    assert backend.chosen_row == 1


def test_unknown_state_pauses_after_grace(toy):
    runner, _, clock = toy(start="blank")
    reports = runner.run(100)
    assert reports[-1].pause.kind is IncidentKind.UNKNOWN_STATE
    assert all(r.status is RunStatus.RUNNING for r in reports[:-1])
    assert 3000 <= clock.now_ms() <= 3200
    assert "does not know" in reports[-1].pause.reason


def test_two_states_match_is_unknown(toy):
    doc = toy_doc()
    doc["states"]["menu_copy"] = copy.deepcopy(doc["states"]["menu"])
    doc["states"]["menu_copy"]["events"] = []
    runner, backend, _ = toy(doc)
    reports = runner.run(100)
    assert reports[0].state is None
    assert reports[-1].pause.kind is IncidentKind.UNKNOWN_STATE
    assert "menu" in reports[-1].pause.reason and "menu_copy" in reports[-1].pause.reason
    assert backend.inputs == []


def test_transition_timeout(toy):
    runner, _, clock = toy(dead={"start"})
    reports = runner.run(100)
    assert reports[-1].pause.kind is IncidentKind.TRANSITION_TIMEOUT
    assert "list" in reports[-1].pause.reason
    assert 2000 <= clock.now_ms() <= 2300


def test_viewport_mismatch(toy):
    runner, backend, _ = toy(size=(800, 450))
    [report] = runner.run(5)
    assert report.pause.kind is IncidentKind.VIEWPORT_MISMATCH
    assert report.pause.reason == ("The game view is 800x450 but the scenario was built at 640x360. "
                                   "Continue to set it back.")
    assert backend.inputs == []


def test_capture_stalled(toy):
    runner, _, clock = toy(freeze_after=2, start="blank")
    doc_limits = runner.loaded.scenario.limits
    doc_limits.unknown_grace_ms = 60000
    reports = runner.run(200)
    assert reports[-1].pause.kind is IncidentKind.CAPTURE_STALLED
    assert 5000 <= clock.now_ms() <= 5400


def test_capture_error_pauses(toy):
    runner, backend, _ = toy()
    backend.fail = True
    [report] = runner.run(3)
    assert report.pause.kind is IncidentKind.CAPTURE_STALLED
    assert "toy capture failed" in report.pause.reason


def test_stuck_when_click_changes_nothing(toy):
    doc = toy_doc()
    del doc["states"]["menu"]["events"][0]["expect"]
    runner, backend, _ = toy(doc, dead={"start"})
    reports = runner.run(50)
    assert reports[-1].pause.kind is IncidentKind.STUCK
    assert len(backend.inputs) == 5


def test_paused_runner_does_nothing(toy):
    runner, backend, _ = toy(size=(800, 450))
    runner.run(1)
    captures = backend.captures
    assert runner.step().status is RunStatus.PAUSED
    assert backend.captures == captures


def test_frozen_view_is_not_acted_on(toy):
    doc = toy_doc()
    del doc["states"]["menu"]["events"][0]["expect"]
    runner, backend, clock = toy(doc, freeze_after=1, dead={"start"})
    reports = runner.run(200)
    assert reports[-1].pause.kind is IncidentKind.CAPTURE_STALLED
    assert len(backend.inputs) == 1


def test_frozen_view_while_expecting_is_a_stall(toy):
    runner, _, _ = toy(freeze_after=1, dead={"start"})
    assert runner.run(200)[-1].pause.kind is IncidentKind.CAPTURE_STALLED


def test_irreversible_needs_a_newer_frame(toy):
    runner, backend, _ = toy(freeze_after=2)
    reports = runner.run(10)
    assert ("pick_row_1", "no fresh frame") in [x for r in reports for x in r.refused]
    assert backend.chosen_row is None


def test_irreversible_needs_the_same_screen(toy):
    runner, backend, _ = toy(no_marker_at=3)
    reports = runner.run(2)
    assert ("pick_row_1", "screen changed") in [x for r in reports for x in r.refused]
    assert backend.chosen_row is None


def test_node_error_pauses(toy, tmp_path):
    assert Raises.spec.id == "local.test_raise"
    doc = toy_doc()
    doc["states"]["menu"]["events"].insert(0, {"id": "bad", "conditions": [{"node": "local.test_raise"}]})
    runner, backend, _ = toy(doc)
    runner.incidents_dir = tmp_path / "inc"
    report = runner.run(5)[-1]
    assert report.pause.kind is IncidentKind.NODE_ERROR
    assert "local.test_raise" in report.pause.reason and "boom" in report.pause.reason
    assert report.incident is not None


def test_failed_action_is_not_a_transition(toy):
    doc = toy_doc()
    doc["states"]["menu"]["events"][0]["actions"] = [
        {"node": "local.test_action", "params": {"verdict": "unknown"}}]
    runner, _, _ = toy(doc)
    report = runner.step()
    assert report.refused == [("start", "action failed")]
    assert report.status is RunStatus.RUNNING


def test_pause_reason_is_localised(toy):
    from playlikeme.i18n import LANGS
    runner, _, _ = toy(size=(800, 450))
    pause = runner.run(1)[-1].pause
    assert pause.key == "pause.viewport_mismatch"
    texts = {lang: pause.text(lang) for lang in LANGS}
    assert texts["en"] == pause.reason
    assert len(set(texts.values())) == 4 and all("800x450" in t for t in texts.values())


def test_safe_mode_pauses_after_repeated_refusals(toy):
    from playlikeme.i18n import LANGS
    runner, backend, _ = toy(mode=Mode.SAFE)
    reports = runner.run(50)
    last = reports[-1]
    assert last.pause.kind is IncidentKind.SAFE_MODE_REFUSED
    assert "pick_row_1" in last.pause.reason
    refusals = [x for r in reports for x in r.refused]
    assert refusals.count(("pick_row_1", "safe mode")) == runner.scenario.limits.stuck_repeats
    assert len({last.pause.text(lang) for lang in LANGS}) == 4
    assert backend.chosen_row is None


def test_node_error_event_is_in_the_paused_report(toy, tmp_path):
    doc = toy_doc()
    doc["states"]["menu"]["events"].insert(0, {"id": "bad", "conditions": [
        {"node": "local.test_fixed", "params": {"verdict": "true"}}, {"node": "local.test_raise"},
        {"node": "local.test_fixed", "params": {"verdict": "true"}}]})
    runner, _, _ = toy(doc)
    runner.incidents_dir = tmp_path / "inc"
    report = runner.run(5)[-1]
    assert report.pause.kind is IncidentKind.NODE_ERROR
    (bad,) = [d for d in report.decisions if d.event_id == "bad"]
    assert bad.outcome == "error"
    assert [c.check.value for c in bad.conditions] == ["true", "not_reached", "not_reached"]


def test_swapped_flag_survives_a_crashing_step(toy, tmp_path, monkeypatch):
    runner, _, _ = toy(mode=Mode.OBSERVE)
    runner.step()
    runner.request_swap(load_scenario(write_toy_scenario(tmp_path / "v2", toy_doc())))
    real = runner._step_core

    def boom():
        raise RuntimeError("crash")
    monkeypatch.setattr(runner, "_step_core", boom)
    with pytest.raises(RuntimeError):
        runner.step()
    monkeypatch.setattr(runner, "_step_core", real)
    assert runner.step().swapped
