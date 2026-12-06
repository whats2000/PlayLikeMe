# PlayLikeMe - core.unchanged: has an area stopped changing since the last step
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.unchanged compares a region of this frame with the same region of the
previous step's frame: TRUE when they match (a list that no longer scrolls,
an animation that has settled), FALSE when they differ, UNKNOWN when there is
no previous frame to compare with. Nodes never wait; the runner's next step
asks again."""
import cv2
import numpy as np
from pydantic import BaseModel, Field

from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.regions import RegionSpec, resolve_region
from playlikeme.nodes.registry import register


class UnchangedParams(BaseModel):
    region: RegionSpec
    max_diff: float = Field(1.5, gt=0)      # mean absolute grey difference
    downscale: int = Field(4, ge=1)


def _grey(img: np.ndarray, factor: int) -> np.ndarray:
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    h, w = g.shape
    return cv2.resize(g, (max(1, w // factor), max(1, h // factor)), interpolation=cv2.INTER_AREA).astype(np.int16)


@register
class Unchanged(Node):
    spec = NodeSpec(id="core.unchanged", version="1.0.0", kind=Kind.CONDITION,
                    effects=frozenset({Effect.READ_SCREEN}), params=UnchangedParams)

    def run(self, ctx, params: UnchangedParams) -> Result:
        def note(text):
            return Result(Verdict.UNKNOWN, evidence=[Evidence(self.spec.id, None, None, text)])
        if ctx.previous_frame is None:
            return note("no previous frame")
        region = resolve_region(params.region, ctx, self.spec.id)
        if isinstance(region, Result):
            return region
        crops = []
        for frame in (ctx.frame, ctx.previous_frame):
            if region is not None and not region.inside(*frame.size):
                return note("region outside frame")
            img = frame.image if region is None else \
                frame.image[region.y:region.y + region.h, region.x:region.x + region.w]
            crops.append(_grey(img, params.downscale))
        if crops[0].shape != crops[1].shape:
            return note("frames differ in size")
        diff = float(np.abs(crops[0] - crops[1]).mean())
        same = diff < params.max_diff
        return Result(Verdict.TRUE if same else Verdict.FALSE, value=diff, confidence=1.0,
                      evidence=[Evidence(self.spec.id, region, diff, f"mean difference {diff:.2f}")])
