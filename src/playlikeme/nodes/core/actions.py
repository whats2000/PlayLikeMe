# PlayLikeMe - core.click and core.counter
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Action nodes. Clicks land on a positively detected target, never a guess."""
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from playlikeme.engine.humanize import jitter
from playlikeme.geometry import Point
from playlikeme.nodes.operands import resolve_operand
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.regions import RegionSpec, resolve_region
from playlikeme.nodes.registry import register


MAX_OFFSET = 4096


class ClickParams(BaseModel):
    at: str | None = Field(None, pattern=r"^result\.")
    point: Point | None = None
    offset: Point = Point(0, 0)
    jitter_px: int | None = Field(None, ge=0, le=50)   # None: the scenario's humanise setting
    button: Literal["left", "right", "middle"] = "left"

    @field_validator("offset")
    @classmethod
    def bounded(cls, v: Point) -> Point:
        if abs(v.x) > MAX_OFFSET or abs(v.y) > MAX_OFFSET:
            raise ValueError(f"offset must be within {MAX_OFFSET} px")
        return v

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
            box = next((e.region for e in target.evidence if e.region is not None), None)
        else:
            base, box = params.point, None
        h = getattr(ctx, "humanize", None)
        j = params.jitter_px if params.jitter_px is not None else (h.jitter_px if h else 3)
        jx, jy = jitter(j, h, ctx.rng)
        p = Point(base.x + params.offset.x + jx, base.y + params.offset.y + jy)
        if box is not None and params.offset == Point(0, 0):
            # Keep the spread on the detected target, however small it is.
            p = Point(min(max(p.x, box.x), box.x + box.w - 1),
                      min(max(p.y, box.y), box.y + box.h - 1))
        if ctx.viewport is not None and not (0 <= p.x < ctx.viewport[0] and 0 <= p.y < ctx.viewport[1]):
            return Result(Verdict.UNKNOWN, evidence=[
                Evidence(self.spec.id, None, None, f"click {p.x},{p.y} is outside the game view")])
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


def _target(ctx, node_id: str, at: str | None, point: Point | None, offset: Point) -> Point | Result:
    """A confirmed result's position, or a fixed point, plus an offset."""
    if at is not None:
        found = ctx.results.get(at[len("result."):])
        if found is None or found.verdict is not Verdict.TRUE or found.position is None:
            return Result(Verdict.UNKNOWN, evidence=[
                Evidence(node_id, None, None, f"{at} is not a confirmed position")])
        base = found.position
    else:
        base = point
    return Point(base.x + offset.x, base.y + offset.y)


class WheelParams(BaseModel):
    at: str | None = Field(None, pattern=r"^result\.")
    point: Point | None = None
    region: RegionSpec | None = None     # a random point inside it
    notches: int = Field(ge=-50, le=50)  # positive scrolls down
    burst: list[int] | None = None       # draw the notch count from these (1-50)

    @model_validator(mode="after")
    def one_target(self):
        if sum(x is not None for x in (self.at, self.point, self.region)) != 1:
            raise ValueError("give exactly one of 'at', 'point' or 'region'")
        if self.notches == 0:
            raise ValueError("notches cannot be 0")
        if self.burst is not None and (not self.burst or any(not 1 <= abs(b) <= 50 for b in self.burst)):
            raise ValueError("burst needs notch counts between 1 and 50")
        return self


@register
class Wheel(Node):
    spec = NodeSpec(id="core.wheel", version="1.0.0", kind=Kind.ACTION,
                    effects=frozenset({Effect.SEND_INPUT, Effect.INPUT_LOCK}), params=WheelParams)

    def run(self, ctx, params: WheelParams) -> Result:
        handle = ctx.input
        if params.region is not None:
            r = resolve_region(params.region, ctx, self.spec.id)
            if isinstance(r, Result):
                return r
            p = Point(r.x + ctx.rng.randrange(r.w), r.y + ctx.rng.randrange(r.h))
        else:
            p = _target(ctx, self.spec.id, params.at, params.point, Point(0, 0))
            if isinstance(p, Result):
                return p
        count = abs(ctx.rng.choice(params.burst)) if params.burst else abs(params.notches)
        dy = 120 * count * (1 if params.notches > 0 else -1)
        handle.wheel(p, dy)
        return Result(Verdict.TRUE, value=dy, confidence=1.0, position=p,
                      evidence=[Evidence(self.spec.id, None, None, f"wheel {dy:+d} at {p.x},{p.y}")])


class Endpoint(BaseModel):
    at: str | None = Field(None, pattern=r"^result\.")
    point: Point | None = None
    offset: Point = Point(0, 0)

    @model_validator(mode="after")
    def one_target(self):
        if (self.at is None) == (self.point is None):
            raise ValueError("give exactly one of 'at' or 'point'")
        return self


class DragParams(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    from_: Endpoint = Field(alias="from")
    to: Endpoint


@register
class Drag(Node):
    spec = NodeSpec(id="core.drag", version="1.0.0", kind=Kind.ACTION,
                    effects=frozenset({Effect.SEND_INPUT, Effect.INPUT_LOCK}), params=DragParams)

    def run(self, ctx, params: DragParams) -> Result:
        handle = ctx.input
        a = _target(ctx, self.spec.id, params.from_.at, params.from_.point, params.from_.offset)
        b = _target(ctx, self.spec.id, params.to.at, params.to.point, params.to.offset)
        for end in (a, b):
            if isinstance(end, Result):
                return end
        handle.drag(a, b)
        return Result(Verdict.TRUE, confidence=1.0, position=b,
                      evidence=[Evidence(self.spec.id, None, None, f"drag {a.x},{a.y} -> {b.x},{b.y}")])


class KeyParams(BaseModel):
    key: str = Field(min_length=1)


@register
class Key(Node):
    spec = NodeSpec(id="core.key", version="1.0.0", kind=Kind.ACTION,
                    effects=frozenset({Effect.SEND_INPUT, Effect.INPUT_LOCK}), params=KeyParams)

    def run(self, ctx, params: KeyParams) -> Result:
        ctx.input.key(params.key)
        return Result(Verdict.TRUE, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, f"key {params.key}")])


class FlagParams(BaseModel):
    name: str
    set: bool


@register
class Flag(Node):
    """Set or clear a declared flag, such as "these values are stale"."""
    spec = NodeSpec(id="core.flag", version="1.0.0", kind=Kind.ACTION, effects=frozenset(), params=FlagParams)
    flag_fields = ("name",)

    def run(self, ctx, params: FlagParams) -> Result:
        ctx.values.set_flag(params.name, params.set)
        return Result(Verdict.TRUE, value=params.set, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None,
                                         f"{params.name} {'set' if params.set else 'cleared'}")])


@dataclass(frozen=True)
class StopRequest:
    """The value of core.stop: the runner ends the run with this reason."""
    reason: str
    ends_run: bool = True


class StopParams(BaseModel):
    reason: str = Field(min_length=1)   # a plain sentence, or a locale key stop.*


@register
class Stop(Node):
    """End the run on purpose (the work is done, or a limit was reached). A stop
    is not a failure: no incident is written."""
    spec = NodeSpec(id="core.stop", version="1.0.0", kind=Kind.ACTION, effects=frozenset(), params=StopParams)

    def run(self, ctx, params: StopParams) -> Result:
        return Result(Verdict.TRUE, value=StopRequest(params.reason), confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, f"stop: {params.reason}")])
