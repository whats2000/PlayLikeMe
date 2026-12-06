# PlayLikeMe - core.compare: compare two operands
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.compare: compare numbers, counters and read values."""
from typing import Literal

from pydantic import BaseModel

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
