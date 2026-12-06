# PlayLikeMe - core.compare: compare two operands
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.compare: compare numbers, counters and read values."""
from typing import Literal

from pydantic import BaseModel, Field

from playlikeme.nodes.operands import resolve_operand
from playlikeme.nodes.protocol import Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register

EPSILON = 1e-9  # as Klick'r's DOUBLE_EQUALS_EPSILON

_OPS = {
    ">": lambda a, b: a > b,
    ">=": lambda a, b: a >= b,
    "==": lambda a, b: abs(a - b) < EPSILON,
    "<=": lambda a, b: a <= b,
    "<": lambda a, b: a < b,
}


class CompareParams(BaseModel):
    left: str | float
    op: Literal[">", ">=", "==", "<=", "<"]
    right: str | float


@register
class Compare(Node):
    spec = NodeSpec(id="core.compare", version="1.0.0", kind=Kind.CONDITION,
                    effects=frozenset(), params=CompareParams)

    def run(self, ctx, params: CompareParams) -> Result:
        a, a_known = resolve_operand(params.left, ctx)
        b, b_known = resolve_operand(params.right, ctx)
        if not (a_known and b_known):
            return Result(Verdict.UNKNOWN, evidence=[
                Evidence(self.spec.id, None, None, "operand unknown")])
        ok = _OPS[params.op](a, b)
        return Result(Verdict.TRUE if ok else Verdict.FALSE, value=ok, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, f"{a:g} {params.op} {b:g}")])


class VerdictParams(BaseModel):
    result: str = Field(pattern=r"^result\.[a-z][a-z0-9_]*$")
    verdict: Literal["true", "false", "unknown"]


@register
class VerdictIs(Node):
    """Whether an earlier node concluded true or false. An earlier UNKNOWN stays
    UNKNOWN: "no item qualifies" can be acted on, "could not read" cannot.

    verdict "unknown" asks the other question: did that node fail to decide?
    That is an observation in its own right, for safe fallbacks such as leaving
    a screen whose state could not be confirmed. A result never produced stays
    unknown."""
    spec = NodeSpec(id="core.verdict_is", version="1.1.0", kind=Kind.CONDITION,
                    effects=frozenset(), params=VerdictParams)

    def run(self, ctx, params: VerdictParams) -> Result:
        found = ctx.results.get(params.result[len("result."):])
        if params.verdict == "unknown" and found is not None:
            same = found.verdict is Verdict.UNKNOWN
            return Result(Verdict.TRUE if same else Verdict.FALSE, value=same, confidence=1.0,
                          evidence=[Evidence(self.spec.id, None, None,
                                             f"{params.result} is {found.verdict.value}")])
        if found is None or found.verdict is Verdict.UNKNOWN:
            return Result(Verdict.UNKNOWN, evidence=[
                Evidence(self.spec.id, None, None, f"{params.result} is unknown")])
        same = found.verdict.value == params.verdict
        return Result(Verdict.TRUE if same else Verdict.FALSE, value=same, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, f"{params.result} is {found.verdict.value}")])


class TimerParams(BaseModel):
    every_ms: int = Field(gt=0)
    restart: bool = True


@register
class Timer(Node):
    """TRUE once its interval has passed since the run started (or since it last
    fired), as Klick'r's timer conditions. Allowed in trigger events."""
    spec = NodeSpec(id="core.timer", version="1.0.0", kind=Kind.CONDITION,
                    effects=frozenset(), params=TimerParams)

    def run(self, ctx, params: TimerParams) -> Result:
        slot = ctx.timer
        end = slot.end_ms() if slot is not None else None
        if end is None or slot.now_ms <= end:
            return Result(Verdict.FALSE, value=False, confidence=1.0,
                          evidence=[Evidence(self.spec.id, None, None,
                                             "disabled" if end is None else f"{end - slot.now_ms} ms left")])
        # The restart happens when the event fires (EventProcessor._commit_timers).
        return Result(Verdict.TRUE, value=True, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, "time reached")])


class FlagIsParams(BaseModel):
    name: str
    is_set: bool = True


@register
class FlagIs(Node):
    """Whether a declared flag is set. Allowed in trigger events."""
    spec = NodeSpec(id="core.flag_is", version="1.0.0", kind=Kind.CONDITION,
                    effects=frozenset(), params=FlagIsParams)
    flag_fields = ("name",)

    def run(self, ctx, params: FlagIsParams) -> Result:
        value = ctx.values.flag(params.name)
        ok = value == params.is_set
        return Result(Verdict.TRUE if ok else Verdict.FALSE, value=value, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, f"{params.name} is {'set' if value else 'clear'}")])
