# PlayLikeMe - regions anchored to a detection or to the current item
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A region is either fixed (a Rect in frame pixels) or anchored: a box placed
relative to an earlier confirmed result, or to the item being read. An anchor
that is not confirmed makes the region UNKNOWN; nothing falls back to fixed
coordinates."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from playlikeme.geometry import Rect
from playlikeme.nodes.protocol import Evidence, Result, Verdict


class Anchored(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    anchor: str = Field(pattern=r"^(result\.[a-z][a-z0-9_]*|item)$")
    box: tuple[int, int, int, int]  # x0, y0, x1, y1 relative to the anchor's origin
    origin: Literal["top_left", "center"] = "top_left"


RegionSpec = Rect | Anchored


def _unknown(node_id: str, note: str) -> Result:
    return Result(Verdict.UNKNOWN, evidence=[Evidence(node_id, None, None, note)])


def anchor_box(spec: Anchored, ctx, node_id: str) -> Rect | Result:
    if spec.anchor == "item":
        item = getattr(ctx, "item", None)
        if item is None:
            return _unknown(node_id, "no current item")
        return item.box
    name = spec.anchor[len("result."):]
    found = ctx.results.get(name)
    if found is None or found.verdict is not Verdict.TRUE:
        return _unknown(node_id, f"anchor {spec.anchor} is not confirmed")
    box = next((e.region for e in found.evidence if e.region is not None), None)
    if box is None:
        return _unknown(node_id, f"anchor {spec.anchor} has no box")
    return box


def resolve_region(spec: RegionSpec | None, ctx, node_id: str) -> Rect | None | Result:
    """The region in frame pixels; None means the whole frame."""
    if spec is None or isinstance(spec, Rect):
        return spec
    box = anchor_box(spec, ctx, node_id)
    if isinstance(box, Result):
        return box
    ox, oy = (box.x, box.y) if spec.origin == "top_left" else (box.center().x, box.center().y)
    x0, y0, x1, y1 = spec.box
    return Rect(ox + x0, oy + y0, x1 - x0, y1 - y0)


def contains_item_anchor(value) -> bool:
    if isinstance(value, dict):
        if value.get("anchor") == "item":
            return True
        return any(contains_item_anchor(v) for v in value.values())
    if isinstance(value, (list, tuple)):
        return any(contains_item_anchor(v) for v in value)
    return False
