# PlayLikeMe - tests for flags (stale values)
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest

from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.scenario.load import ScenarioError, load_scenario


def stale_doc():
    doc = toy_doc()
    doc["flags"] = [{"name": "stale"}]
    doc["counters"] = [{"name": "resyncs"}]
    doc["global_events"][0]["actions"].append({"node": "core.flag", "params": {"name": "stale", "set": True}})
    doc["states"]["list"]["events"].insert(0, {
        "id": "resync", "type": "trigger",
        "conditions": [{"node": "core.flag_is", "params": {"name": "stale"}}],
        "actions": [{"node": "core.flag", "params": {"name": "stale", "set": False}},
                    {"node": "core.counter", "params": {"name": "resyncs", "op": "add", "value": 1}}]})
    return doc


def test_interrupt_marks_stale_and_resync_clears(tmp_path):
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, stale_doc())), ToyBackend(clock, popup_at_seq=2),
                    clock, mode=Mode.LIVE)
    runner.run(8)
    assert runner.values.get("resyncs") == 1
    assert runner.values.flag("stale") is False


def test_flag_default_and_set(tmp_path):
    doc = stale_doc()
    doc["flags"] = [{"name": "stale", "default": True}]
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, doc)), ToyBackend(clock), clock, mode=Mode.LIVE)
    assert runner.values.flag("stale") is True


def test_undeclared_flag_refused(tmp_path):
    doc = stale_doc()
    doc["flags"] = []
    with pytest.raises(ScenarioError, match="flag stale is not declared"):
        load_scenario(write_toy_scenario(tmp_path, doc))
