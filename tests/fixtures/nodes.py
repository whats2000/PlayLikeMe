# PlayLikeMe - test-only nodes with fixed behaviour
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Nodes for engine tests: fixed verdicts, and a log of which ran."""
from typing import Literal

from pydantic import BaseModel

from playlikeme.nodes.protocol import Effect, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register

CALLS: list[str] = []


class FixedParams(BaseModel):
    verdict: Literal["true", "false", "unknown"] = "true"
    tag: str = ""
    value: float | None = None


@register
class Fixed(Node):
    spec = NodeSpec(id="local.test_fixed", version="1.0.0", kind=Kind.CONDITION,
                    effects=frozenset(), params=FixedParams)

    def run(self, ctx, params):
        CALLS.append(params.tag)
        return Result(Verdict(params.verdict), value=params.value)


@register
class FixedAction(Node):
    spec = NodeSpec(id="local.test_action", version="1.0.0", kind=Kind.ACTION,
                    effects=frozenset(), params=FixedParams)

    def run(self, ctx, params):
        CALLS.append(params.tag)
        return Result(Verdict(params.verdict))


@register
class Screen(Node):
    """A condition that claims to read the screen, for identify lists in tests."""
    spec = NodeSpec(id="local.test_screen", version="1.0.0", kind=Kind.CONDITION,
                    effects=frozenset({Effect.READ_SCREEN}), params=FixedParams)

    def run(self, ctx, params):
        CALLS.append(params.tag)
        return Result(Verdict(params.verdict), value=params.value)


@register
class Raises(Node):
    spec = NodeSpec(id="local.test_raise", version="1.0.0", kind=Kind.CONDITION,
                    effects=frozenset({Effect.READ_SCREEN}), params=FixedParams)

    def run(self, ctx, params):
        raise RuntimeError("boom")


@register
class Value(Node):
    """A perception node with a fixed verdict: its result is a value, not a decision."""
    spec = NodeSpec(id="local.test_value", version="1.0.0", kind=Kind.PERCEPTION,
                    effects=frozenset(), params=FixedParams)

    def run(self, ctx, params):
        CALLS.append(params.tag)
        return Result(Verdict(params.verdict), value=params.value)
