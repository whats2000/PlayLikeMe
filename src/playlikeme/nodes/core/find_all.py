# PlayLikeMe - core.find_all and core.grid: every instance of an element
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.find_all finds every instance of a template in a region; core.grid
places items at fixed positions relative to an anchor.

An empty list is a value, not a verdict about the screen: find_all is a
perception node and can never identify a state on its own."""
import cv2
import numpy as np
from pydantic import BaseModel, Field

from playlikeme.geometry import Point, Rect
from playlikeme.nodes.items import Item
from playlikeme.nodes.preprocess import has_detail, search_area, unknown
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.regions import Anchored, RegionSpec, anchor_box
from playlikeme.nodes.registry import register


class FindAllParams(BaseModel):
    template: str
    region: RegionSpec | None = None
    threshold: float = Field(0.9, ge=0, le=1)
    max_items: int = Field(50, ge=1)
    suppress: tuple[int, int] | None = None              # half band (x, y) around each hit
    fully_inside: tuple[int, int, int, int] = (0, 0, 0, 0)  # margins left, top, right, bottom


@register
class FindAll(Node):
    spec = NodeSpec(id="core.find_all", version="1.0.0", kind=Kind.PERCEPTION,
                    effects=frozenset({Effect.READ_SCREEN}), params=FindAllParams)
    template_fields = ("template",)

    def run(self, ctx, params: FindAllParams) -> Result:
        sa = search_area(ctx, self.spec.id, params.region, None)
        if isinstance(sa, Result):
            return sa
        area = sa.pixels
        ah, aw = area.shape[:2]
        templates = [t for t in ctx.templates.get(params.template) if has_detail(t)]
        if not templates:
            return unknown(self.spec.id, None, "template has no detail")
        hits = []
        for tpl in templates:
            th, tw = tpl.shape[:2]
            if th > ah or tw > aw:
                continue
            scores = np.nan_to_num(cv2.matchTemplate(area, tpl, cv2.TM_CCOEFF_NORMED), nan=0.0)
            ys, xs = np.nonzero(scores >= params.threshold)
            hits += [(float(scores[y, x]), int(x), int(y), tw, th) for y, x in zip(ys, xs)]
        hits.sort(key=lambda h: -h[0])
        kept = []
        l, t, r, b = params.fully_inside
        for score, x, y, tw, th in hits:
            sx, sy = params.suppress or (tw, th)
            if any(abs(x - k[1]) < sx and abs(y - k[2]) < sy for k in kept):
                continue
            kept.append((score, x, y, tw, th))
        items = []
        for score, x, y, tw, th in kept:
            if x - l < 0 or y - t < 0 or x + tw + r > aw or y + th + b > ah:
                continue
            a, c = sa.to_frame(Point(x, y)), sa.to_frame(Point(x + tw, y + th))
            items.append(Item(Rect(a.x, a.y, c.x - a.x, c.y - a.y), score))
        items.sort(key=lambda it: (it.box.y, it.box.x))
        if len(items) > params.max_items:
            return unknown(self.spec.id, None, f"more than {params.max_items} items: the list was "
                                               f"not read in full")
        items = tuple(items)
        conf = min((it.score for it in items), default=1.0)
        return Result(Verdict.TRUE, value=items, confidence=conf,
                      evidence=[Evidence(self.spec.id, it.box, it.score, f"item {i}", bar=params.threshold)
                                for i, it in enumerate(items)])


class GridParams(BaseModel):
    anchor: str = Field(pattern=r"^(result\.[a-z][a-z0-9_]*|item)$")
    cells: list[tuple[int, int, int, int]] = Field(min_length=1)   # x0, y0, x1, y1 from the anchor's top-left
    labels: list[str] = []


@register
class Grid(Node):
    spec = NodeSpec(id="core.grid", version="1.0.0", kind=Kind.PERCEPTION,
                    effects=frozenset(), params=GridParams)

    def run(self, ctx, params: GridParams) -> Result:
        box = anchor_box(Anchored(anchor=params.anchor, box=(0, 0, 1, 1)), ctx, self.spec.id)
        if isinstance(box, Result):
            return box
        items = []
        for i, (x0, y0, x1, y1) in enumerate(params.cells):
            fields = {}
            if i < len(params.labels):
                fields["label"] = Result(Verdict.TRUE, value=params.labels[i], confidence=1.0)
            items.append(Item(Rect(box.x + x0, box.y + y0, x1 - x0, y1 - y0), 1.0, fields))
        return Result(Verdict.TRUE, value=tuple(items), confidence=1.0,
                      evidence=[Evidence(self.spec.id, it.box, None, f"cell {i}") for i, it in enumerate(items)])
