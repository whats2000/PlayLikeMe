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
from playlikeme.nodes.preprocess import SearchArea, has_detail, prepare, search_area, unknown
from playlikeme.nodes.regions import RegionSpec, resolve_region
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register


class MatchParams(BaseModel):
    template: str
    region: RegionSpec | None = None
    threshold: float = Field(0.9, ge=0, le=1)
    min_margin: float = Field(0.05, ge=0, le=1)
    lookalikes: list[str] = []
    expect: Literal["present", "absent"] = "present"
    absent_below: float = Field(0.5, ge=0, le=1)
    source: str | None = Field(None, pattern=r"^result\.")
    near_last: int | None = Field(None, ge=1)  # search this many px around the last match first


def best_match(area: np.ndarray, templates: list[np.ndarray]
               ) -> tuple[float, Point, np.ndarray] | str:
    """Best score over all variants, its top-left in area, and the variant;
    or why nothing could be scored."""
    best = None
    usable = [t for t in templates if has_detail(t)]
    if not usable:
        return "template has no detail"
    for tpl in usable:
        th, tw = tpl.shape[:2]
        if th > area.shape[0] or tw > area.shape[1]:
            continue
        scores = np.nan_to_num(cv2.matchTemplate(area, tpl, cv2.TM_CCOEFF_NORMED), nan=0.0)
        _, score, _, loc = cv2.minMaxLoc(scores)
        if best is None or score > best[0]:
            best = (float(score), Point(*loc), tpl)
    return best if best is not None else "region smaller than template"


_NEAR = 3  # px around the match where a look-alike is scored


def score_at(area: np.ndarray, templates: list[np.ndarray], centre: Point) -> float | None:
    """Best score of templates centred within _NEAR px of centre, or None if
    none can be scored there."""
    best = None
    for tpl in templates:
        th, tw = tpl.shape[:2]
        if not has_detail(tpl) or th > area.shape[0] or tw > area.shape[1]:
            continue
        scores = np.nan_to_num(cv2.matchTemplate(area, tpl, cv2.TM_CCOEFF_NORMED), nan=0.0)
        x0, y0 = centre.x - tw // 2 - _NEAR, centre.y - th // 2 - _NEAR
        window = scores[max(0, y0):max(0, y0 + 2 * _NEAR + 1), max(0, x0):max(0, x0 + 2 * _NEAR + 1)]
        if window.size:
            best = max(best or 0.0, float(window.max()))
    return best


@register
class Match(Node):
    spec = NodeSpec(id="core.match", version="1.2.0", kind=Kind.CONDITION,
                    effects=frozenset({Effect.READ_SCREEN}), params=MatchParams)
    template_fields = ("template", "lookalikes")
    source_fields = ("source",)

    def run(self, ctx, params: MatchParams) -> Result:
        # The region (and its anchor) is resolved first: memory never overrides it.
        region = resolve_region(params.region, ctx, self.spec.id)
        if isinstance(region, Result):
            return region
        use_memory = (params.near_last and params.source is None and params.expect == "present"
                      and ctx.item is None)
        last = ctx.memory.get("last") if use_memory else None
        if last is not None:
            n = params.near_last
            bounds = region or Rect(0, 0, *ctx.frame.size)
            window = _intersect(Rect(last.x - n, last.y - n, last.w + 2 * n, last.h + 2 * n), bounds)
            if window is not None and window.inside(*ctx.frame.size):
                near = self._run(ctx, params, window)
                if near.verdict is Verdict.TRUE:
                    return self._remember(ctx, params, near)
        return self._remember(ctx, params, self._run(ctx, params, region))

    @staticmethod
    def _remember(ctx, params: MatchParams, result: Result) -> Result:
        if params.expect == "present" and result.verdict is Verdict.TRUE and result.evidence \
                and result.evidence[0].region:
            ctx.memory["last"] = result.evidence[0].region
        return result

    def _run(self, ctx, params: MatchParams, region) -> Result:
        sa = search_area(ctx, self.spec.id, region, params.source)
        if isinstance(sa, Result):
            return sa
        area = sa.pixels
        found = best_match(area, prepare(ctx.templates.get(params.template), sa.ops))
        if isinstance(found, str):
            return unknown(self.spec.id, region if isinstance(region, Rect) else None, found)
        score, loc, tpl = found
        th, tw = tpl.shape[:2]
        rival = 0.0
        centre = Point(loc.x + tw // 2, loc.y + th // 2)
        for name in params.lookalikes:
            other = score_at(area, prepare(ctx.templates.get(name), sa.ops), centre)
            if other is None:
                return unknown(self.spec.id, region if isinstance(region, Rect) else None,
                               f"look-alike {name} not comparable")
            rival = max(rival, other)
        margin = score - rival
        present = score >= params.threshold and margin >= params.min_margin
        if params.expect == "present":
            verdict = Verdict.TRUE if present else Verdict.UNKNOWN
        elif score < params.absent_below:
            verdict = Verdict.TRUE
        else:
            verdict = Verdict.FALSE if present else Verdict.UNKNOWN
        crop = area[loc.y:loc.y + th, loc.x:loc.x + tw].copy()
        evidence = Evidence(self.spec.id, _frame_box(sa, loc, tw, th), score,
                            f"margin {margin:.3f}", crop, bar=params.threshold)
        return Result(verdict, value={"score": score, "margin": margin}, confidence=score,
                      position=sa.to_frame(Point(loc.x + tw // 2, loc.y + th // 2)),
                      evidence=[evidence])


def _intersect(a: Rect, b: Rect) -> Rect | None:
    x0, y0 = max(a.x, b.x), max(a.y, b.y)
    x1, y1 = min(a.x + a.w, b.x + b.w), min(a.y + a.h, b.y + b.h)
    return Rect(x0, y0, x1 - x0, y1 - y0) if x1 > x0 and y1 > y0 else None


def _frame_box(sa: SearchArea, loc: Point, w: int, h: int) -> Rect:
    a, b = sa.to_frame(loc), sa.to_frame(Point(loc.x + w, loc.y + h))
    return Rect(a.x, a.y, b.x - a.x, b.y - a.y)
