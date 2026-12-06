# PlayLikeMe - core.match: is a template visible, ranked against look-alikes
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.match: find a template in a region and rank it against its look-alikes.

"Not found" is UNKNOWN. Only an explicit absence check (expect="absent") can
say FALSE or TRUE about absence, and only with a clear score on either side.
"""
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel, Field

from playlikeme.geometry import Point, Rect
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register


class MatchParams(BaseModel):
    template: str
    region: Rect | None = None
    threshold: float = Field(0.9, ge=0, le=1)
    min_margin: float = Field(0.05, ge=0, le=1)
    lookalikes: list[str] = []
    expect: Literal["present", "absent"] = "present"
    absent_below: float = Field(0.5, ge=0, le=1)


def best_match(area: np.ndarray, templates: list[np.ndarray]) -> tuple[float, Point, np.ndarray] | None:
    """Best score over all variants, its top-left in area, and the variant.
    None when every variant is larger than the area."""
    best = None
    for tpl in templates:
        th, tw = tpl.shape[:2]
        if th > area.shape[0] or tw > area.shape[1]:
            continue
        scores = np.nan_to_num(cv2.matchTemplate(area, tpl, cv2.TM_CCOEFF_NORMED), nan=0.0)
        _, score, _, loc = cv2.minMaxLoc(scores)
        if best is None or score > best[0]:
            best = (float(score), Point(*loc), tpl)
    return best


@register
class Match(Node):
    spec = NodeSpec(id="core.match", version="1.0.0", kind=Kind.CONDITION,
                    effects=frozenset({Effect.READ_SCREEN}), params=MatchParams)
    template_fields = ("template", "lookalikes")

    def run(self, ctx, params: MatchParams) -> Result:
        frame = ctx.frame
        fw, fh = frame.size
        region = params.region or Rect(0, 0, fw, fh)
        if not region.inside(fw, fh):
            return _unknown(region, "region outside frame")
        area = frame.image[region.y:region.y + region.h, region.x:region.x + region.w]
        found = best_match(area, ctx.templates.get(params.template))
        if found is None:
            return _unknown(region, "region smaller than template")
        score, loc, tpl = found
        th, tw = tpl.shape[:2]
        rival = 0.0
        for name in params.lookalikes:
            other = best_match(area, ctx.templates.get(name))
            if other is not None:
                rival = max(rival, other[0])
        margin = score - rival
        present = score >= params.threshold and margin >= params.min_margin
        if params.expect == "present":
            verdict = Verdict.TRUE if present else Verdict.UNKNOWN
        elif score < params.absent_below:
            verdict = Verdict.TRUE
        else:
            verdict = Verdict.FALSE if present else Verdict.UNKNOWN
        top_left = Point(region.x + loc.x, region.y + loc.y)
        crop = frame.image[top_left.y:top_left.y + th, top_left.x:top_left.x + tw].copy()
        evidence = Evidence(self.spec.id, Rect(top_left.x, top_left.y, tw, th), score,
                            f"margin {margin:.3f}", crop)
        return Result(verdict, value={"score": score, "margin": margin}, confidence=score,
                      position=Point(top_left.x + tw // 2, top_left.y + th // 2),
                      evidence=[evidence])


def _unknown(region: Rect, note: str) -> Result:
    return Result(Verdict.UNKNOWN, evidence=[Evidence("core.match", region, None, note)])
