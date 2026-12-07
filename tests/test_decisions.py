# PlayLikeMe - tests for decision records, on the toy world
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import copy
import json

from fixtures.nodes import Value  # registers the local.test_* nodes
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.decisions import Check, to_json
from playlikeme.engine.runner import Mode, Runner
from playlikeme.scenario.load import load_scenario


def make_runner(tmp_path, doc=None, mode=Mode.OBSERVE, start="list"):
    clock = FakeClock()
    loaded = load_scenario(write_toy_scenario(tmp_path, doc))
    return Runner(loaded, ToyBackend(clock, start=start), clock, mode=mode, seed=1)


def step_until_state(tmp_path, state, doc=None, max_steps=20):
    """Step the toy runner until a step decides on the given screen; that step's report."""
    runner = make_runner(tmp_path, doc)
    for _ in range(max_steps):
        report = runner.step()
        if report.state == state:
            return report
    raise AssertionError(f"never reached {state}")


def test_blocked_event_names_its_blocker(tmp_path):
    report = step_until_state(tmp_path, "list")
    rec = {r.event_id: r for r in report.decisions}
    assert rec["pick_row_0"].outcome == "blocked"
    assert rec["pick_row_0"].blocker == 1              # the compare
    assert rec["pick_row_0"].conditions[0].check is Check.TRUE
    assert rec["pick_row_0"].conditions[0].value == "'12'"
    assert rec["pick_row_0"].conditions[1].check is Check.FALSE
    assert rec["pick_row_1"].outcome == "fired"
    assert rec["pick_row_1"].blocker is None
    assert [c.check for c in rec["pick_row_1"].conditions] == [Check.TRUE] * 3


def test_conditions_after_the_blocker_are_not_reached(tmp_path):
    rec = {r.event_id: r for r in step_until_state(tmp_path, "list").decisions}
    c = rec["pick_row_0"].conditions[2]
    assert c.check is Check.NOT_REACHED
    assert c.node == "core.match" and c.as_ == "go" and c.index == 2
    assert c.value is None and c.score is None and c.region is None


def test_match_records_score_bar_and_region(tmp_path):
    rec = {r.event_id: r for r in step_until_state(tmp_path, "list").decisions}
    go = rec["pick_row_1"].conditions[2]
    assert go.score is not None and go.bar is not None and go.score >= go.bar
    assert go.region is not None and len(go.region) == 4


def test_screen_events_after_the_fired_one_are_not_reached(tmp_path):
    rec = {r.event_id: r for r in step_until_state(tmp_path, "list").decisions}
    assert rec["pick_row_2"].outcome == "not_reached" and rec["pick_row_2"].conditions == ()


def test_global_events_are_recorded_first(tmp_path):
    report = step_until_state(tmp_path, "list")
    ids = [r.event_id for r in report.decisions]
    assert ids[0] == "close_popup" and report.decisions[0].outcome == "blocked"
    assert ids[1:] == ["pick_row_0", "pick_row_1", "pick_row_2"]


def test_disabled_event_is_recorded(tmp_path):
    doc = toy_doc()
    doc["states"]["list"]["events"][0]["enabled"] = False
    rec = {r.event_id: r for r in step_until_state(tmp_path, "list", doc).decisions}
    assert rec["pick_row_0"].outcome == "disabled" and rec["pick_row_0"].conditions == ()


def test_cooling_event_is_recorded(tmp_path):
    doc = toy_doc()
    doc["global_events"] = [{"id": "tick", "type": "trigger", "cooldown_ms": 60_000,
                             "conditions": [{"node": "local.test_fixed"}],
                             "actions": [{"node": "local.test_action"}]}]
    runner = make_runner(tmp_path, doc, mode=Mode.LIVE)
    first = runner.step()
    assert {r.event_id: r.outcome for r in first.decisions}["tick"] == "fired"
    second = runner.step()
    assert {r.event_id: r.outcome for r in second.decisions}["tick"] == "cooling"


def test_perception_false_read_later_is_not_the_blocker(tmp_path):
    doc = toy_doc()
    doc["states"]["list"]["events"].insert(0, {
        "id": "low_value",
        "conditions": [
            {"node": Value.spec.id, "as": "v", "params": {"verdict": "false", "value": 5}},
            {"node": "core.compare", "params": {"left": "result.v", "op": ">=", "right": 50}},
            {"node": "local.test_fixed"},
        ],
        "actions": [{"node": "local.test_action"}],
    })
    rec = {r.event_id: r for r in step_until_state(tmp_path, "list", doc).decisions}
    low = rec["low_value"]
    assert low.outcome == "blocked"
    assert low.conditions[0].check is Check.FALSE and low.conditions[0].value == "5.0"
    assert low.blocker == 1
    assert low.conditions[2].check is Check.NOT_REACHED


def test_value_is_cut_to_80_characters(tmp_path):
    doc = toy_doc()
    doc["states"]["list"]["events"].insert(0, {
        "id": "long",
        "conditions": [{"node": "local.test_fixed", "params": {"value": 1.0 / 3}},
                       {"node": "local.test_fixed", "params": {"verdict": "unknown"}}],
        "actions": [{"node": "local.test_action"}],
    })
    rec = {r.event_id: r for r in step_until_state(tmp_path, "list", doc).decisions}
    assert rec["long"].conditions[0].value == repr(1.0 / 3)[:80]
    assert rec["long"].conditions[1].check is Check.UNKNOWN and rec["long"].blocker == 1


def test_to_json_is_serialisable(tmp_path):
    report = step_until_state(tmp_path, "list")
    out = [to_json(r) for r in report.decisions]
    json.dumps(out)
    pick0 = next(o for o in out if o["event_id"] == "pick_row_0")
    assert pick0["outcome"] == "blocked" and pick0["blocker"] == 1
    assert pick0["conditions"][2]["check"] == "not_reached"


def test_decisions_are_reset_each_step(tmp_path):
    runner = make_runner(tmp_path)
    a, b = runner.step(), runner.step()
    assert len(a.decisions) == len(b.decisions) == 4
    assert a.decisions is not b.decisions


def test_recording_does_not_change_decisions(tmp_path):
    def run(read):
        clock = FakeClock()
        loaded = load_scenario(write_toy_scenario(tmp_path, copy.deepcopy(toy_doc())))
        runner = Runner(loaded, ToyBackend(clock, start="menu"), clock, mode=Mode.LIVE, seed=1)
        fired, seen = [], []
        for _ in range(12):
            report = runner.step()
            fired.append(list(report.fired))
            if read:
                seen.append([to_json(r) for r in report.decisions])
        return fired, seen
    plain, _ = run(False)
    read, seen = run(True)
    assert plain == read
    assert any(f for f in plain) and any(seen)
