# PlayLikeMe - core.unchanged: is an area the same as it was before
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.unchanged compares a region of this frame with the same region of an
earlier one: TRUE when they match, FALSE when they differ, UNKNOWN when there is
no earlier frame to compare with. Nodes never wait; the runner's next step asks
again.

`since` names the earlier frame. "last_step": has it come to rest (a list that
stopped scrolling, an animation that has settled)? "last_input": did the last
input change anything (a list that is at its end does not move)? Right after an
input the screen may not have moved yet, so ask "last_input" only of a screen
that has come to rest."""
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel, Field

from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.regions import RegionSpec, resolve_region
from playlikeme.nodes.registry import register


class UnchangedParams(BaseModel):
    region: RegionSpec
    since: Literal["last_step", "last_input"] = "last_step"
    max_diff: float = Field(1.5, gt=0)      # mean absolute grey difference
    downscale: int = Field(4, ge=1)


def _grey(img: np.ndarray, factor: int) -> np.ndarray:
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    h, w = g.shape
    return cv2.resize(g, (max(1, w // factor), max(1, h // factor)), interpolation=cv2.INTER_AREA).astype(np.int16)


@register
class Unchanged(Node):
    spec = NodeSpec(id="core.unchanged", version="1.1.0", kind=Kind.CONDITION,
                    effects=frozenset({Effect.READ_SCREEN}), params=UnchangedParams)

    def run(self, ctx, params: UnchangedParams) -> Result:
        def note(text):
            return Result(Verdict.UNKNOWN, evidence=[Evidence(self.spec.id, None, None, text)])
        earlier = ctx.previous_frame if params.since == "last_step" else ctx.input_frame
        if earlier is None:
            return note("no previous frame" if params.since == "last_step" else "no input yet")
        region = resolve_region(params.region, ctx, self.spec.id)
        if isinstance(region, Result):
            return region
        crops = []
        for frame in (ctx.frame, earlier):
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
