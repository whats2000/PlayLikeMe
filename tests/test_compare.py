# PlayLikeMe - tests for operands and core.compare
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import random

import pytest

from conftest import DictValues
from playlikeme.nodes.operands import resolve_operand
from playlikeme.nodes.protocol import NodeContext, Result, Verdict
from playlikeme.nodes.registry import resolve
from playlikeme.nodes.templates import TemplateStore


@pytest.fixture
def compare(tmp_path):
    def run(results=None, values=None, **params):
        cls = resolve("core.compare", 1)
        ctx = NodeContext(cls.spec, None, TemplateStore(tmp_path), DictValues(**(values or {})),
                          results or {}, rng=random.Random(0))
        return cls().run(ctx, cls.spec.params(**params)), ctx
    return run


def test_compare_with_result(compare):
    r, _ = compare({"hp": Result(Verdict.TRUE, "407")}, left="result.hp", op=">=", right=50)
    assert r.verdict is Verdict.TRUE


def test_compare_false(compare):
    r, _ = compare({"hp": Result(Verdict.TRUE, "12")}, left="result.hp", op=">=", right=50)
    assert r.verdict is Verdict.FALSE


def test_compare_unknown_operand(compare):
    r, _ = compare({"hp": Result(Verdict.UNKNOWN, "407")}, left="result.hp", op=">=", right=50)
    assert r.verdict is Verdict.UNKNOWN


def test_compare_counter(compare):
    r, _ = compare(values={"tries": 3}, left="counter.tries", op="==", right=3)
    assert r.verdict is Verdict.TRUE


def test_operand_forms(compare):
    _, ctx = compare({"a": Result(Verdict.TRUE, {"score": 1})}, values={"n": 2},
                     left=1, op="<", right=2)
    assert resolve_operand(5, ctx) == (5.0, True)
    assert resolve_operand("2.5", ctx) == (2.5, True)
    assert resolve_operand("counter.n", ctx) == (2.0, True)
    assert resolve_operand("counter.missing", ctx) == (None, False)
    assert resolve_operand("result.a", ctx) == (None, False)      # not a number
    assert resolve_operand("result.nope", ctx) == (None, False)


def test_verdict_is(compare):
    from playlikeme.nodes.registry import resolve
    from playlikeme.nodes.protocol import NodeContext
    cls = resolve("core.verdict_is", 1)

    def run(result, want):
        ctx = NodeContext(cls.spec, None, None, None, {"x": result})
        return cls().run(ctx, cls.spec.params(result="result.x", verdict=want)).verdict
    assert run(Result(Verdict.FALSE), "false") is Verdict.TRUE
    assert run(Result(Verdict.TRUE), "false") is Verdict.FALSE
    assert run(Result(Verdict.UNKNOWN), "false") is Verdict.UNKNOWN
    assert run(Result(Verdict.TRUE), "true") is Verdict.TRUE


def test_verdict_is_unknown_names_an_unread_result(compare):
    """A safe fallback ("leave if this could not be confirmed") needs to act on
    UNKNOWN itself; a result that was never produced stays unknown."""
    from playlikeme.nodes.registry import resolve
    from playlikeme.nodes.protocol import NodeContext
    cls = resolve("core.verdict_is", 1)

    def run(results, want="unknown"):
        ctx = NodeContext(cls.spec, None, None, None, results)
        return cls().run(ctx, cls.spec.params(result="result.x", verdict=want)).verdict
    assert run({"x": Result(Verdict.UNKNOWN)}) is Verdict.TRUE
    assert run({"x": Result(Verdict.TRUE)}) is Verdict.FALSE
    assert run({"x": Result(Verdict.FALSE)}) is Verdict.FALSE
    assert run({}) is Verdict.UNKNOWN
