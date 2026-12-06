# PlayLikeMe - a scrolling list and a card grid, run end to end from core nodes
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The whole perception-pattern composition on the reacting toy world.

The decisions are kept in tests/corpus/list.decisions.json; regenerate after
an intended change with UPDATE_CORPUS=1 and review the diff."""
import json
import os
from pathlib import Path

import pytest

from fixtures.toy_list import Card, ListBackend, write_list_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.scenario.load import load_scenario

CORPUS = Path(__file__).parent / "corpus" / "list.decisions.json"


@pytest.fixture
def list_world_runner(tmp_path):
    loaded = load_scenario(write_list_scenario(tmp_path))

    def make(mode=Mode.LIVE, cards=None):
        clock = FakeClock()
        backend = ListBackend(clock, cards=cards)
        return Runner(loaded, backend, clock, mode=mode, seed=3), backend
    return make


def states(reports):
    out = []
    for r in reports:
        if r.state and (not out or out[-1] != r.state):
            out.append(r.state)
    return out


def test_list_world_refreshes_when_none_qualify(list_world_runner):
    runner, backend = list_world_runner()
    reports = runner.run(3)
    assert backend.refreshes == 1
    assert "refresh" in [e for r in reports for e in r.fired]


def test_list_world_picks_the_right_row(list_world_runner):
    runner, backend = list_world_runner()
    runner.run(8)
    assert backend.chosen_row == 1


def test_card_grid_picks_highest_free_badge(list_world_runner):
    runner, backend = list_world_runner()
    reports = runner.run(10)
    assert states(reports) == ["list", "grid", "done"]
    assert backend.chosen_card == 0
    assert all(r.pause is None for r in reports)


def test_card_grid_skips_busy_best(list_world_runner):
    cards = [Card(160, busy=True), Card(150), Card(140), Card(130), Card(125), Card(120), Card(115), Card(110)]
    runner, backend = list_world_runner(cards=cards)
    runner.run(10)
    assert backend.chosen_card == 1             # everything read: the best free card is chosen


def test_observe_touches_nothing(list_world_runner):
    runner, backend = list_world_runner(mode=Mode.OBSERVE)
    runner.run(5)
    assert backend.inputs == [] and backend.screen == "list"


def decisions(make) -> dict:
    out = {}
    for name, mode in (("live", Mode.LIVE), ("safe", Mode.SAFE)):
        runner, _ = make(mode=mode)
        out[name] = [[r.seq, r.state, r.fired, [list(x) for x in r.refused], str(r.status)]
                     for r in runner.run(10)]
    return out


def test_list_corpus_unchanged(list_world_runner):
    got = decisions(list_world_runner)
    if os.environ.get("UPDATE_CORPUS"):
        CORPUS.write_text(json.dumps(got, indent=1) + "\n", encoding="utf-8", newline="\n")
    want = json.loads(CORPUS.read_text(encoding="utf-8"))
    for name in want:
        for i, (g, w) in enumerate(zip(got[name], want[name])):
            assert g == w, f"run {name}, step {i}: got {g}, stored {w}"
        assert len(got[name]) == len(want[name])


def test_card_grid_guard_refuses_with_unread_cells(list_world_runner):
    """Three cards in an eight-cell grid: five cells read as unknown, so the guard
    will not settle for 150 while one of them might be 160."""
    runner, backend = list_world_runner(cards=[Card(160, busy=True), Card(150), Card(140)])
    runner.run(10)
    assert backend.chosen_card is None and backend.screen == "grid"
