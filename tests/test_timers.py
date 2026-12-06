# PlayLikeMe - tests for timers
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import yaml

from fixtures import nodes
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.scenario.load import load_scenario

assert nodes.Value


def timer_doc(tmp_path, every, restart=True):
    doc = {"schema_version": 1, "id": "t", "name": "t", "viewport": [10, 10],
           "counters": [{"name": "ticks"}],
           "states": {"s": {"identify": [{"node": "local.test_screen"}], "events": [
               {"id": "tick", "type": "trigger",
                "conditions": [{"node": "core.timer", "params": {"every_ms": every, "restart": restart}}],
                "actions": [{"node": "core.counter", "params": {"name": "ticks", "op": "add", "value": 1}}]}]}}}
    path = tmp_path / "t.yaml"
    path.write_text(yaml.safe_dump(doc), encoding="utf-8")
    return load_scenario(path)


class Still:
    """A backend whose every capture is a new 10x10 frame."""
    name = "still"

    def __init__(self, clock):
        self.clock, self.seq = clock, -1

    def capture(self):
        import numpy as np
        from playlikeme.frame import Frame
        self.clock.advance(100)
        self.seq += 1
        return Frame(np.zeros((10, 10, 3), np.uint8), self.clock.now_ms(), self.seq)


def ticks_at(loaded, steps):
    clock = FakeClock()
    runner = Runner(loaded, Still(clock), clock, mode=Mode.LIVE)
    out = []
    for _ in range(steps):
        if runner.step().fired:
            out.append(clock.now_ms())
    return out


def test_timer_fires_after_interval_and_restarts(tmp_path):
    assert ticks_at(timer_doc(tmp_path, 1000), 25) == [1100, 2200]


def test_timer_without_restart_fires_once(tmp_path):
    assert ticks_at(timer_doc(tmp_path, 1000, restart=False), 35) == [1100]


def test_timer_in_trigger_event_runs_before_screen_events(tmp_path):
    doc = toy_doc()
    doc["counters"] = [{"name": "n"}]
    doc["states"]["menu"]["events"].insert(0, {
        "id": "tick", "type": "trigger",
        "conditions": [{"node": "core.timer", "params": {"every_ms": 50}}],
        "actions": [{"node": "core.counter", "params": {"name": "n", "op": "add", "value": 1}}]})
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, doc)), ToyBackend(clock), clock, mode=Mode.LIVE)
    assert runner.step().fired == ["tick", "start"]


def test_stop_clears_timers(tmp_path):
    loaded = timer_doc(tmp_path, 1000)
    clock = FakeClock()
    runner = Runner(loaded, Still(clock), clock, mode=Mode.LIVE)
    runner.stop()
    assert runner.processor.timers.end_ms(next(iter(runner.processor._timer_refs()))) is None
