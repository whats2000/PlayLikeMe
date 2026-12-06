# PlayLikeMe - tests for perception computed once per state
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json
import random
from pathlib import Path

import numpy as np
import pytest
import yaml

from fixtures import nodes
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from fixtures.toy_list import ListBackend, list_doc, write_list_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.processor import EventProcessor
from playlikeme.engine.runner import Mode, Runner
from playlikeme.engine.trace import Trace
from playlikeme.engine.values import Values
from playlikeme.frame import Frame
from playlikeme.scenario.load import ScenarioError, load_scenario

assert nodes.Value
CORPUS = Path(__file__).parent / "corpus" / "list.decisions.json"


def test_perceive_runs_once_per_step(tmp_path):
    doc = toy_doc()
    doc["states"]["menu"]["perceive"] = [{"node": "local.test_value", "as": "v", "params": {"tag": "p"}}]
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, doc)), ToyBackend(clock, dead={"start"}),
                    clock, mode=Mode.OBSERVE)
    nodes.CALLS.clear()
    runner.step()
    assert nodes.CALLS.count("p") == 1


def test_events_read_perceived_results(tmp_path):
    loaded = load_scenario(write_list_scenario(tmp_path, list_doc(perceive=True)))
    want = json.loads(CORPUS.read_text(encoding="utf-8"))
    for name, mode in (("live", Mode.LIVE), ("safe", Mode.SAFE)):
        clock = FakeClock()
        got = [[r.seq, r.state, r.fired, [list(x) for x in r.refused], str(r.status)]
               for r in Runner(loaded, ListBackend(clock), clock, mode=mode, seed=3).run(10)]
        assert got == want[name], name


def scenario(tmp_path, state):
    doc = {"schema_version": 1, "id": "t", "name": "t", "viewport": [10, 10], "states": {"s": state}}
    path = tmp_path / "t.yaml"
    path.write_text(yaml.safe_dump(doc), encoding="utf-8")
    return load_scenario(path)


def test_unknown_perception_stops_only_its_readers(tmp_path):
    loaded = scenario(tmp_path, {
        "identify": [{"node": "local.test_screen"}],
        "perceive": [{"node": "local.test_value", "as": "u", "params": {"verdict": "unknown"}}],
        "events": [
            {"id": "a", "keep_detecting": True,
             "conditions": [{"node": "core.verdict_is", "params": {"result": "result.u", "verdict": "true"}}]},
            {"id": "b", "conditions": [{"node": "local.test_fixed"}]}]})
    p = EventProcessor(loaded, Values([]), FakeClock(), random.Random(0), Trace())
    frame = Frame(np.zeros((10, 10, 3), np.uint8), 0, 0)
    seed = p.perceive(loaded.scenario.states["s"].perceive, frame)
    assert [f.event_id for f in p.select(loaded.scenario.states["s"].events, frame, seed=seed)] == ["b"]


def test_perceived_names_need_as(tmp_path):
    with pytest.raises(ScenarioError, match="perceive.*needs an 'as'"):
        scenario(tmp_path, {"identify": [{"node": "local.test_screen"}],
                            "perceive": [{"node": "local.test_value"}]})


def test_event_cannot_redefine_a_perceived_name(tmp_path):
    with pytest.raises(ScenarioError, match="u is already defined"):
        scenario(tmp_path, {
            "identify": [{"node": "local.test_screen"}],
            "perceive": [{"node": "local.test_value", "as": "u"}],
            "events": [{"id": "a", "conditions": [{"node": "local.test_value", "as": "u"}]}]})


class FlipBackend(ListBackend):
    """After the refresh, the qualifying row changes on the very next capture."""

    def capture(self):
        frame = super().capture()
        if self.refreshes and self.world.rows[1].value == 650:
            self.world.rows[1].value = 300
        return frame


def test_reverify_reruns_perceive(tmp_path):
    loaded = load_scenario(write_list_scenario(tmp_path, list_doc(perceive=True)))
    clock = FakeClock()
    backend = FlipBackend(clock)
    reports = Runner(loaded, backend, clock, mode=Mode.LIVE, seed=3).run(6)
    assert ("pick_row", "precondition changed") in [x for r in reports for x in r.refused]
    assert backend.chosen_row is None
