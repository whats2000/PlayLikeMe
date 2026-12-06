# PlayLikeMe - tests for core.wheel, core.drag and core.key
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import random

import pytest

from conftest import DictValues
from fixtures.toy_list import NAME, VIEW, ListBackend, list_doc, write_list_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.geometry import Point, Rect
from playlikeme.nodes.protocol import Evidence, NodeContext, Result, Verdict
from playlikeme.nodes.registry import resolve
from playlikeme.scenario.load import load_scenario


@pytest.fixture
def list_backend():
    return ListBackend(FakeClock())


def act(backend, node_id, results=None, **params):
    cls = resolve(node_id, 1)
    ctx = NodeContext(cls.spec, None, None, DictValues(), results or {}, backend=backend, rng=random.Random(0))
    return cls().run(ctx, cls.spec.params(**params))


def test_wheel_in_region_scrolls_the_list(list_backend):
    r = act(list_backend, "core.wheel", region=VIEW, notches=2)
    assert r.verdict is Verdict.TRUE and list_backend.world.offset == 90
    (kind, (p, dy)), = [i for i in list_backend.inputs if i[0] == "wheel"]
    assert VIEW.contains(p) and dy == 240


def test_wheel_burst_draws_from_list(list_backend):
    act(list_backend, "core.wheel", region=VIEW, notches=1, burst=[3])
    assert list_backend.world.offset == 135


def test_wheel_up(list_backend):
    list_backend.world.offset = 90
    act(list_backend, "core.wheel", region=VIEW, notches=-2)
    assert list_backend.world.offset == 0


def test_wheel_refuses_unknown_anchor(list_backend):
    r = act(list_backend, "core.wheel", {"x": Result(Verdict.UNKNOWN)}, at="result.x", notches=1)
    assert r.verdict is Verdict.UNKNOWN and list_backend.inputs == []


def test_drag_between_anchored_points(list_backend):
    anchor = Result(Verdict.TRUE, position=Point(100, 50), evidence=[Evidence("core.match", Rect(90, 40, 20, 20), 1.0)])
    r = act(list_backend, "core.drag", {"a": anchor}, **{"from": {"at": "result.a", "offset": {"x": 5, "y": 0}},
                                                         "to": {"point": {"x": 300, "y": 50}}})
    assert r.verdict is Verdict.TRUE
    assert ("drag", (Point(105, 50), Point(300, 50))) in list_backend.inputs


def test_key_is_sent(list_backend):
    act(list_backend, "core.key", key="Escape")
    assert ("key", ("Escape",)) in list_backend.inputs


def scrolling_doc():
    doc = list_doc(perceive=True)
    state = doc["states"]["list"]
    read = next(r for r in state["perceive"] if r.get("as") == "read")
    read["params"]["fields"]["name"] = {"node": "core.crop", "params": {
        "region": {"anchor": "item", "box": [NAME.x, NAME.y, NAME.x + NAME.w, NAME.y + NAME.h]}}}
    view = {"anchor": "result.t", "box": [VIEW.x - 40, VIEW.y - 16, VIEW.x - 40 + VIEW.w, VIEW.y - 16 + VIEW.h]}
    state["events"][1] = {
        "id": "scan",
        "conditions": [{"node": "core.verdict_is", "params": {"result": "result.choice", "verdict": "false"}}],
        "actions": [
            {"node": "core.collect", "params": {"name": "rows", "items": "result.read", "dedupe_by": "name"}},
            {"node": "core.wheel", "params": {"region": view, "notches": 2}}]}
    return doc


def test_scroll_and_collect_end_to_end(tmp_path):
    loaded = load_scenario(write_list_scenario(tmp_path, scrolling_doc()))
    clock = FakeClock()
    backend = ListBackend(clock)
    runner = Runner(loaded, backend, clock, mode=Mode.LIVE, seed=2)
    runner.run(12)
    assert backend.chosen_row == 6                                   # found after scrolling
    assert len(runner.values.collection("rows")) == 6                # rows 0-5 counted once each
