# PlayLikeMe - collections: items gathered across frames
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.crop keeps what an area looks like; core.collect adds the items of a
list to a named collection, skipping items it has already seen (matched by
appearance, not by position, so a list that scrolls by half a row is not
counted twice); core.clear empties a collection."""
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel, Field

from playlikeme.nodes.items import Item
from playlikeme.nodes.preprocess import has_detail, search_area
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.regions import RegionSpec
from playlikeme.nodes.registry import register

_TRIM = 3   # px trimmed from each side before comparing crops


class CropParams(BaseModel):
    region: RegionSpec


@register
class Crop(Node):
    spec = NodeSpec(id="core.crop", version="1.0.0", kind=Kind.PERCEPTION,
                    effects=frozenset({Effect.READ_SCREEN}), params=CropParams)

    def run(self, ctx, params: CropParams) -> Result:
        sa = search_area(ctx, self.spec.id, params.region, None)
        if isinstance(sa, Result):
            return sa
        return Result(Verdict.TRUE, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, "crop", sa.pixels.copy())])


def _crop_of(result) -> np.ndarray | None:
    """The appearance to dedupe by; None when unknown or blank (a flat crop
    compares as equal to any other flat crop, so it identifies nothing)."""
    if result is None or result.verdict is not Verdict.TRUE:
        return None
    crop = next((e.crop for e in result.evidence if e.crop is not None), None)
    return crop if crop is not None and has_detail(crop) else None


def _plain(result):
    v = result.value if result is not None and result.verdict is Verdict.TRUE else None
    return v if isinstance(v, (str, int, float)) and not isinstance(v, bool) else None


def same_item(a, b, bar: float, by: str = "appearance") -> bool | None:
    """Whether two field results identify the same item. by="value" compares
    plain values (a grid label, a reading); by="appearance" compares crops.
    None when either cannot tell."""
    if by == "value":
        va, vb = _plain(a), _plain(b)
        return None if va is None or vb is None else va == vb
    ca, cb = _crop_of(a), _crop_of(b)
    if ca is None or cb is None:
        return None
    return _same(ca, cb, bar)


def known(result, by: str = "appearance") -> bool:
    """Whether a field result can identify an item at all."""
    return (_plain(result) if by == "value" else _crop_of(result)) is not None


def _same(a: np.ndarray, b: np.ndarray, bar: float) -> bool:
    if a.shape != b.shape or min(a.shape[:2]) <= 2 * _TRIM:
        return False
    a = a[_TRIM:-_TRIM, _TRIM:-_TRIM]
    b = b[_TRIM:-_TRIM, _TRIM:-_TRIM]
    score = float(np.nan_to_num(cv2.matchTemplate(a, b, cv2.TM_CCOEFF_NORMED), nan=0.0).max())
    return score >= bar


class CollectParams(BaseModel):
    name: str
    items: str = Field(pattern=r"^result\.[a-z][a-z0-9_]*$")
    dedupe_by: str
    same_above: float = Field(0.93, ge=0, le=1)
    same_by: Literal["appearance", "value"] = "appearance"   # value: a label or reading identifies the item

    def fields_used(self) -> list[str]:
        return [self.dedupe_by]


@register
class Collect(Node):
    spec = NodeSpec(id="core.collect", version="1.1.0", kind=Kind.ACTION,
                    effects=frozenset(), params=CollectParams)
    collection_fields = ("name",)

    def run(self, ctx, params: CollectParams) -> Result:
        found = ctx.results.get(params.items[len("result."):])
        value = found.value if found is not None else None
        if isinstance(value, Item):
            value = (value,)                      # a single chosen item, such as a pick
        if found is None or found.verdict is not Verdict.TRUE or not isinstance(value, tuple):
            return Result(Verdict.UNKNOWN, evidence=[
                Evidence(self.spec.id, None, None, f"{params.items} is not a confirmed list or item")])
        store = ctx.values.collection(params.name)
        added = skipped = 0
        for item in value:
            mine = item.fields.get(params.dedupe_by)
            if not known(mine, params.same_by):
                skipped += 1
                continue
            if any(same_item(mine, old.fields.get(params.dedupe_by), params.same_above, params.same_by)
                   for old in store):
                continue
            store.append(item)
            added += 1
        note = f"{added} added, {len(store)} in {params.name}"
        if skipped:
            note += f"; {skipped} not added (their {params.dedupe_by} is unknown or blank)"
        return Result(Verdict.TRUE, value=added, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, note)])


class ClearParams(BaseModel):
    name: str


@register
class Clear(Node):
    spec = NodeSpec(id="core.clear", version="1.0.0", kind=Kind.ACTION,
                    effects=frozenset(), params=ClearParams)
    collection_fields = ("name",)

    def run(self, ctx, params: ClearParams) -> Result:
        ctx.values.collection(params.name).clear()
        return Result(Verdict.TRUE, confidence=1.0,
                      evidence=[Evidence(self.spec.id, None, None, f"{params.name} cleared")])
