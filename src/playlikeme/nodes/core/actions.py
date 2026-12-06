# PlayLikeMe - core.click and core.counter
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Action nodes. Clicks land on a positively detected target, never a guess."""
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from playlikeme.geometry import Point
from playlikeme.nodes.operands import resolve_operand
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register


class ClickParams(BaseModel):
    at: str | None = Field(None, pattern=r"^result\.")
    point: Point | None = None
    offset: Point = Point(0, 0)
    jitter_px: int = Field(3, ge=0, le=50)
    button: Literal["left", "right", "middle"] = "left"

    @model_validator(mode="after")
    def one_target(self):
        if (self.at is None) == (self.point is None):
            raise ValueError("give exactly one of 'at' or 'point'")
        return self


@register
class Click(Node):
    spec = NodeSpec(id="core.click", version="1.0.0", kind=Kind.ACTION,
                    effects=frozenset({Effect.SEND_INPUT, Effect.INPUT_LOCK}), params=ClickParams)

    def run(self, ctx, params: ClickParams) -> Result:
        handle = ctx.input  # raises if input is not allowed now
        if params.at is not None:
            target = ctx.results.get(params.at[len("result."):])
            if target is None or target.verdict is not Verdict.TRUE or target.position is None:
                return Result(Verdict.UNKNOWN, evidence=[
                    Evidence(self.spec.id, None, None, f"{params.at} is not a confirmed position")])
            base = target.position
        else:
            base = params.point
        j = params.jitter_px
        p = Point(base.x + params.offset.x + ctx.rng.randint(-j, j),
                  base.y + params.offset.y + ctx.rng.randint(-j, j))
        handle.click(p, params.button)
        return Result(Verdict.TRUE, value=p, confidence=1.0, position=p,
                      evidence=[Evidence(self.spec.id, None, None, f"click {p.x},{p.y}")])


class CounterParams(BaseModel):
    name: str
    op: Literal["set", "add"]
    value: str | float


@register
class Counter(Node):
    spec = NodeSpec(id="core.counter", version="1.0.0", kind=Kind.ACTION,
                    effects=frozenset(), params=CounterParams)
    counter_fields = ("name",)

    def run(self, ctx, params: CounterParams) -> Result:
        value, known = resolve_operand(params.value, ctx)
        if not known:
            return Result(Verdict.UNKNOWN, evidence=[
                Evidence(self.spec.id, None, None, f"{params.value} is unknown")])
        new = value if params.op == "set" else ctx.values.get(params.name) + value
        ctx.values.set(params.name, new)
        return Result(Verdict.TRUE, value=new, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, f"{params.name} = {new:g}")])
