# PlayLikeMe - core.preprocess: transform the frame before a detector
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.preprocess: crop, grayscale, mask, threshold, scale, blur or invert.

Its output is an image a detector can search (source: result.<as>). Each
step's image is reported as evidence, which is the editor's preview."""
from pydantic import BaseModel, Field

from playlikeme.geometry import Point, Rect
from playlikeme.nodes.preprocess import ImageValue, Op, apply_ops, scale_of, search_area
from playlikeme.nodes.regions import RegionSpec
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register


class PreprocessParams(BaseModel):
    region: RegionSpec | None = None
    source: str | None = Field(None, pattern=r"^result\.")
    ops: list[Op] = Field(min_length=1)


@register
class Preprocess(Node):
    spec = NodeSpec(id="core.preprocess", version="1.1.0", kind=Kind.PERCEPTION,
                    effects=frozenset({Effect.READ_SCREEN}), params=PreprocessParams)
    source_fields = ("source",)

    def run(self, ctx, params: PreprocessParams) -> Result:
        area = search_area(ctx, self.spec.id, params.region, params.source)
        if isinstance(area, Result):
            return area
        steps = apply_ops(area.pixels, params.ops)
        origin = area.to_frame(Point(0, 0))
        scale = area.scale * scale_of(params.ops)
        h, w = area.pixels.shape[:2]
        corner = area.to_frame(Point(w, h))
        box = Rect(origin.x, origin.y, corner.x - origin.x, corner.y - origin.y)
        evidence = [Evidence(self.spec.id, box, None, op.op, img)
                    for op, img in zip(params.ops, steps)]
        value = ImageValue(steps[-1], origin, scale, tuple(area.ops) + tuple(params.ops))
        return Result(Verdict.TRUE, value=value, confidence=1.0, evidence=evidence)
