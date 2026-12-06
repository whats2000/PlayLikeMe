# PlayLikeMe - tests for the action nodes
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import random

import numpy as np
import pytest
from pydantic import ValidationError

from conftest import DictValues
from playlikeme.backends.replay import ReplayBackend
from playlikeme.clock import FakeClock
from playlikeme.geometry import Point
from playlikeme.nodes.protocol import EffectNotDeclared, NodeContext, Result, Verdict
from playlikeme.nodes.registry import resolve
from playlikeme.nodes.templates import TemplateStore


@pytest.fixture
def action_ctx(tmp_path):
    def make(node_id, results=None, values=None, seed=0, backend="replay"):
        cls = resolve(node_id, 1)
        b = ReplayBackend([np.zeros((10, 10, 3), np.uint8)], FakeClock()) if backend else None
        vals = DictValues(**(values or {}))
        ctx = NodeContext(cls.spec, None, TemplateStore(tmp_path), vals, results or {},
                          backend=b, rng=random.Random(seed))
        return cls(), ctx, b, vals
    return make


BUTTON = {"btn": Result(Verdict.TRUE, position=Point(100, 50))}


def params(node_id, **kw):
    return resolve(node_id, 1).spec.params(**kw)


def test_click_at_result_with_jitter_in_bounds(action_ctx):
    node, ctx, backend, _ = action_ctx("core.click", BUTTON)
    p = params("core.click", at="result.btn", offset=Point(10, 0), jitter_px=3)
    for _ in range(50):
        assert node.run(ctx, p).verdict is Verdict.TRUE
    clicks = [args[0] for kind, args in backend.inputs]
    assert len(clicks) == 50
    assert all(abs(c.x - 110) <= 3 and abs(c.y - 50) <= 3 for c in clicks)
    assert len(set(clicks)) > 1


def test_click_is_deterministic_per_seed(action_ctx):
    runs = []
    for _ in range(2):
        node, ctx, backend, _ = action_ctx("core.click", BUTTON, seed=7)
        for _ in range(5):
            node.run(ctx, params("core.click", at="result.btn"))
        runs.append(backend.inputs)
    assert runs[0] == runs[1]


def test_click_point_without_jitter(action_ctx):
    node, ctx, backend, _ = action_ctx("core.click")
    node.run(ctx, params("core.click", point=Point(3, 4), jitter_px=0))
    assert backend.inputs == [("click", (Point(3, 4), "left"))]


def test_click_refuses_unknown_target(action_ctx):
    node, ctx, backend, _ = action_ctx("core.click", {"btn": Result(Verdict.UNKNOWN, position=Point(1, 1))})
    assert node.run(ctx, params("core.click", at="result.btn")).verdict is Verdict.UNKNOWN
    assert backend.inputs == []


def test_click_needs_exactly_one_target():
    with pytest.raises(ValidationError):
        params("core.click")
    with pytest.raises(ValidationError):
        params("core.click", at="result.btn", point=Point(1, 1))


def test_click_without_input_allowed(action_ctx):
    node, ctx, _, _ = action_ctx("core.click", BUTTON, backend=None)
    with pytest.raises(EffectNotDeclared):
        node.run(ctx, params("core.click", at="result.btn"))


def test_counter_add(action_ctx):
    node, ctx, _, vals = action_ctx("core.counter", values={"n": 1})
    assert node.run(ctx, params("core.counter", name="n", op="add", value=2)).verdict is Verdict.TRUE
    assert vals.data["n"] == 3


def test_counter_set_from_result(action_ctx):
    node, ctx, _, vals = action_ctx("core.counter", {"v": Result(Verdict.TRUE, "40")}, values={"n": 1})
    node.run(ctx, params("core.counter", name="n", op="set", value="result.v"))
    assert vals.data["n"] == 40


def test_counter_unknown_operand_leaves_value(action_ctx):
    node, ctx, _, vals = action_ctx("core.counter", {"v": Result(Verdict.UNKNOWN, "40")}, values={"n": 1})
    assert node.run(ctx, params("core.counter", name="n", op="set", value="result.v")).verdict is Verdict.UNKNOWN
    assert vals.data["n"] == 1


def test_jitter_stays_inside_small_target(action_ctx):
    from playlikeme.geometry import Rect
    from playlikeme.nodes.protocol import Evidence
    tiny = {"btn": Result(Verdict.TRUE, position=Point(100, 50),
                          evidence=[Evidence("core.match", Rect(98, 48, 5, 5), 0.99)])}
    node, ctx, backend, _ = action_ctx("core.click", tiny)
    for _ in range(50):
        node.run(ctx, params("core.click", at="result.btn", jitter_px=10))
    assert all(98 <= p.x <= 102 and 48 <= p.y <= 52 for _, (p, _b) in backend.inputs)


def test_click_outside_viewport_refused(action_ctx):
    node, ctx, backend, _ = action_ctx("core.click", BUTTON)
    ctx.viewport = (640, 360)
    r = node.run(ctx, params("core.click", at="result.btn", offset=Point(1000, 0), jitter_px=0))
    assert r.verdict is Verdict.UNKNOWN
    assert backend.inputs == []


def test_offset_is_bounded():
    with pytest.raises(ValidationError):
        params("core.click", point=Point(0, 0), offset=Point(100000, 0))
