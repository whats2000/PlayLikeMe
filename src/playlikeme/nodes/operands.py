# PlayLikeMe - operands: numbers, counters and earlier results
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Operands name a number, a counter (counter.<name>) or an earlier node's
result in the same event (result.<as>)."""
from playlikeme.nodes.protocol import Verdict


def resolve_operand(op, ctx) -> tuple[float | None, bool]:
    """(value, known). Anything that cannot be resolved to a number is unknown."""
    if isinstance(op, (int, float)) and not isinstance(op, bool):
        return float(op), True
    if not isinstance(op, str):
        return None, False
    if op.startswith("counter."):
        try:
            return float(ctx.values.get(op[len("counter."):])), True
        except (KeyError, TypeError, ValueError):
            return None, False
    if op.startswith("collection.") and op.endswith(".count"):
        try:
            return float(len(ctx.values.collection(op[len("collection."):-len(".count")]))), True
        except (KeyError, AttributeError):
            return None, False
    if op.startswith("result."):
        result = ctx.results.get(op[len("result."):])
        if result is None or result.verdict is not Verdict.TRUE:
            return None, False
        return _number(result.value)
    return _number(op)


def _number(value) -> tuple[float | None, bool]:
    if isinstance(value, bool):
        return None, False
    try:
        return float(value), True
    except (TypeError, ValueError):
        return None, False
