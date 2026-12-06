# PlayLikeMe - tests for the event processor
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import random

import numpy as np
import pytest
import yaml

from fixtures import nodes
from playlikeme.clock import FakeClock
from playlikeme.engine.processor import EventProcessor
from playlikeme.engine.trace import Trace
from playlikeme.engine.values import Values
from playlikeme.frame import Frame
from playlikeme.nodes.protocol import Verdict
from playlikeme.scenario.load import load_scenario

FRAME = Frame(np.zeros((10, 10, 3), np.uint8), 0, 0)


def cond(verdict="true", tag="", **kw):
    return {"node": "local.test_fixed", "params": {"verdict": verdict, "tag": tag}, **kw}


def act(tag, verdict="true"):
    return {"node": "local.test_action", "params": {"verdict": verdict, "tag": tag}}


def event(id, conditions, actions=(), **kw):
    return {"id": id, "conditions": list(conditions), "actions": list(actions), **kw}


@pytest.fixture
def proc(tmp_path):
    nodes.CALLS.clear()

    def make(events, counters=()):
        doc = {"schema_version": 1, "id": "t", "name": "t", "viewport": [10, 10],
               "counters": [{"name": c, "default": 1} for c in counters],
               "states": {"s": {"identify": [{"node": "local.test_screen"}], "events": events}}}
        path = tmp_path / "t.yaml"
        path.write_text(yaml.safe_dump(doc), encoding="utf-8")
        loaded = load_scenario(path)
        clock = FakeClock()
        values = Values(loaded.scenario.counters)
        p = EventProcessor(loaded, values, clock, random.Random(0), Trace())
        p.events = loaded.scenario.states["s"].events
        p.clock, p.values = clock, values
        return p
    return make


def ids(firings):
    return [f.event_id for f in firings]


def test_triggers_before_screen(proc):
    p = proc([event("screen", [cond()]), event("trig", [cond()], type="trigger")])
    assert ids(p.select(p.events, FRAME)) == ["trig", "screen"]


def test_select_by_type(proc):
    p = proc([event("screen", [cond()]), event("trig", [cond()], type="trigger")])
    assert ids(p.select(p.events, FRAME, type="screen")) == ["screen"]


def test_and_short_circuits(proc):
    p = proc([event("e", [cond("false", "a"), cond("true", "b")])])
    assert p.select(p.events, FRAME) == []
    assert nodes.CALLS == ["a"]


def test_or_short_circuits(proc):
    p = proc([event("e", [cond("true", "a"), cond("true", "b")], operator="or")])
    assert ids(p.select(p.events, FRAME)) == ["e"]
    assert nodes.CALLS == ["a"]


def test_unknown_never_fires(proc):
    p = proc([event("and", [cond("true"), cond("unknown")]),
              event("or", [cond("unknown"), cond("false")], operator="or")])
    assert p.select(p.events, FRAME) == []
    assert p.evaluate(p.events[0], FRAME)[0] is Verdict.UNKNOWN
    assert p.evaluate(p.events[1], FRAME)[0] is Verdict.UNKNOWN


def test_first_screen_event_stops_list(proc):
    p = proc([event("a", [cond()]), event("b", [cond()])])
    assert ids(p.select(p.events, FRAME)) == ["a"]


def test_keep_detecting_continues(proc):
    p = proc([event("a", [cond()], keep_detecting=True), event("b", [cond()])])
    assert ids(p.select(p.events, FRAME)) == ["a", "b"]


def test_cooldown_blocks_until_elapsed(proc):
    p = proc([event("a", [cond()], cooldown_ms=1000)])
    [f] = p.select(p.events, FRAME)
    p.execute(f, FRAME, None)
    p.clock.advance(500)
    assert p.select(p.events, FRAME) == []
    p.clock.advance(500)
    assert ids(p.select(p.events, FRAME)) == ["a"]


def test_action_chain_stops_on_unknown(proc):
    p = proc([event("a", [cond()], [act("one", "unknown"), act("two")])])
    [f] = p.select(p.events, FRAME)
    results = p.execute(f, FRAME, None)
    assert [r.verdict for r in results] == [Verdict.UNKNOWN]
    assert "two" not in nodes.CALLS


def test_results_passed_by_as(proc):
    p = proc([event("a", [dict(cond(), **{"as": "x"})])])
    [f] = p.select(p.events, FRAME)
    assert "x" in f.results


def test_irreversible_flag(proc):
    p = proc([event("a", [cond()], [dict(act("buy"), irreversible=True)]),
              event("b", [cond()], [act("look")], keep_detecting=True)])
    p.events[0].keep_detecting = True
    firings = p.select(p.events, FRAME)
    assert [f.irreversible for f in firings] == [True, False]


def test_undeclared_counter_write_ignored():
    from playlikeme.scenario.schema import Counter
    v = Values([Counter(name="n", default=2)])
    v.set("other", 5)
    assert v.snapshot() == {"n": 2}
    with pytest.raises(KeyError):
        v.get("other")


def test_disabled_event_skipped(proc):
    p = proc([event("a", [cond()], enabled=False), event("b", [cond()])])
    assert ids(p.select(p.events, FRAME)) == ["b"]


def test_budget_overrun_traced(proc, monkeypatch):
    p = proc([event("a", [cond()])])
    ticks = iter([0.0, 1.0] * 10)
    monkeypatch.setattr("playlikeme.engine.processor.perf_counter", lambda: next(ticks))
    p.select(p.events, FRAME)
    assert any(e.kind == "budget" for e in p.trace.entries())


def value(verdict="true", tag=""):
    return {"node": "local.test_value", "params": {"verdict": verdict, "tag": tag}}


def test_perception_false_is_data_not_a_stop(proc):
    p = proc([event("e", [value("false", "a"), cond("true", "b")])])
    assert ids(p.select(p.events, FRAME)) == ["e"]
    assert nodes.CALLS == ["a", "b"]


def test_perception_unknown_still_stops(proc):
    p = proc([event("e", [value("unknown", "a"), cond("true", "b")])])
    assert p.select(p.events, FRAME) == []
    assert nodes.CALLS == ["a"]


def test_condition_false_still_stops(proc):
    p = proc([event("e", [value("true", "a"), cond("false", "b"), cond("true", "c")])])
    assert p.select(p.events, FRAME) == []
    assert nodes.CALLS == ["a", "b"]
