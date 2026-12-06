# PlayLikeMe - tests for trying candidates in turn
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from fixtures.toy_list import ListBackend, list_doc, write_list_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.scenario.load import load_scenario


def try_doc():
    doc = list_doc()
    doc["collections"].append({"name": "tried"})
    grid = doc["states"]["grid"]
    chain = grid["events"][0]["conditions"][:-1]          # everything but verdict_is
    cells = next(c for c in chain if c.get("as") == "cells")
    cells["params"]["labels"] = [f"c{i}" for i in range(8)]   # a fixed grid: each cell is its own item
    pick = next(c for c in chain if c.get("as") == "card")
    pick["params"].update({"exclude": "tried", "exclude_by": "label", "exclude_same_by": "value"})
    grid["perceive"] = chain
    click = {"node": "core.click", "irreversible": True, "params": {"at": "result.card"}}
    grid["events"] = [
        {"id": "give_up", "conditions": [
            {"node": "core.compare", "params": {"left": "collection.tried.count", "op": ">=", "right": 3}}],
         "actions": [{"node": "core.stop", "params": {"reason": "No card took the click."}}]},
        {"id": "try_card", "conditions": [
            {"node": "core.verdict_is", "params": {"result": "result.card", "verdict": "true"}}],
         "actions": [{"node": "core.collect", "params": {"name": "tried", "items": "result.card", "dedupe_by": "label", "same_by": "value"}},
                     click],
         "expect": {"state": "done", "timeout_ms": 1000, "on_timeout": "continue",
                    "retry_after_irreversible": True}}]
    return doc


def run(tmp_path, steps, **kw):
    loaded = load_scenario(write_list_scenario(tmp_path, try_doc()))
    clock = FakeClock()
    backend = ListBackend(clock, start="grid", **kw)
    return Runner(loaded, backend, clock, mode=Mode.LIVE, seed=1).run(steps), backend


def test_second_candidate_tried_after_first_ignored(tmp_path):
    reports, backend = run(tmp_path, 30, ignore_cards={0})
    assert backend.card_clicks == [0, 2]          # 160 ignored, 155 is busy, then 150
    assert backend.chosen_card == 2


def test_all_candidates_fail_ends_with_reason(tmp_path):
    reports, backend = run(tmp_path, 100, ignore_cards=set(range(8)))
    assert backend.card_clicks == [0, 2, 3]
    assert reports[-1].status is RunStatus.STOPPED
    assert reports[-1].stop_reason == "No card took the click."


def test_continue_timeout_is_traced(tmp_path):
    doc = toy_doc()
    doc["states"]["menu"]["events"][0]["expect"]["on_timeout"] = "continue"
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, doc)), ToyBackend(clock, dead={"start"}),
                    clock, mode=Mode.LIVE)
    reports = runner.run(30)
    assert all(r.pause is None or r.pause.kind != "transition_timeout" for r in reports)
    assert any(e.kind == "timeout_continue" for e in runner.trace.entries())
