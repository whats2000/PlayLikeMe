# PlayLikeMe - core.read_glyphs: read text glyph by glyph from exemplars
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""core.read_glyphs: read a number or short text, one glyph at a time.

Each character has exemplar images. A glyph counts only if it beats every
other character at its spot by a margin; one ambiguous glyph makes the whole
reading UNKNOWN rather than a guess.
"""
import re
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel, Field, field_validator

from playlikeme.geometry import Point, Rect
from playlikeme.nodes.preprocess import has_detail, prepare, search_area
from playlikeme.nodes.regions import RegionSpec
from playlikeme.nodes.protocol import Effect, Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register

_NEAR = 2  # px around a kept glyph where rival characters are scored


class ReadParams(BaseModel):
    glyphs: str
    region: RegionSpec
    threshold: float = Field(0.85, ge=0, le=1)
    min_margin: float = Field(0.05, ge=0, le=1)
    max_len: int = Field(12, ge=1)
    max_gap: float = Field(0.75, gt=0)  # widest allowed space between glyphs, in glyph widths
    source: str | None = Field(None, pattern=r"^result\.")
    metric: Literal["ccoeff", "jaccard"] = "ccoeff"   # jaccard: binary glyphs, intersection over union
    pattern: str | None = None    # the whole reading must match; its first group becomes the value

    @field_validator("pattern")
    @classmethod
    def compiles(cls, v):
        if v is not None:
            try:
                re.compile(v)
            except re.error as e:
                raise ValueError(f"pattern is not a valid regular expression: {e}") from None
        return v


@register
class ReadGlyphs(Node):
    spec = NodeSpec(id="core.read_glyphs", version="1.4.0", kind=Kind.PERCEPTION,
                    effects=frozenset({Effect.READ_SCREEN}), params=ReadParams)
    glyph_fields = ("glyphs",)
    source_fields = ("source",)

    def run(self, ctx, params: ReadParams) -> Result:
        sa = search_area(ctx, self.spec.id, params.region, params.source)
        if isinstance(sa, Result):
            return sa
        reg = params.region if isinstance(params.region, Rect) and params.source is None else None
        exemplars = {ch: prepare(imgs, sa.ops)
                     for ch, imgs in ctx.templates.glyphs(params.glyphs).items()}
        if params.metric == "jaccard":
            # Exemplars are cut with a margin; after the steps that margin is
            # empty, and an empty border would lower every overlap score.
            exemplars = {ch: [t for t in (_trim(img) for img in imgs) if t is not None]
                         for ch, imgs in exemplars.items()}
        maps = score_maps(sa.pixels, exemplars, params.metric)
        glyphs = read(maps, params.threshold)
        if not glyphs:
            return _unknown(reg, "no glyphs")
        if len(glyphs) > params.max_len:
            return _unknown(reg, f"more than {params.max_len} glyphs")
        evidence, text, lowest = [], "", 1.0
        for i, (ch, score, x, y, w, h) in enumerate(glyphs):
            if i and x - (glyphs[i - 1][2] + glyphs[i - 1][4]) > params.max_gap * max(w, glyphs[i - 1][4]):
                evidence.append(Evidence(self.spec.id, reg, None,
                                         f"gap before position {i}: a glyph may be unreadable"))
                return Result(Verdict.UNKNOWN, evidence=evidence)
            margin = score - rival_score(maps, ch, x, y)
            a, b = sa.to_frame(Point(x, y)), sa.to_frame(Point(x + w, y + h))
            box = Rect(a.x, a.y, b.x - a.x, b.y - a.y)
            evidence.append(Evidence(self.spec.id, box, score, f"{ch} margin {margin:.3f}",
                                     bar=params.threshold))
            if margin < params.min_margin:
                evidence.append(Evidence(self.spec.id, reg, score,
                                         f"ambiguous glyph at position {i}"))
                return Result(Verdict.UNKNOWN, confidence=score, evidence=evidence)
            text += ch
            lowest = min(lowest, score)
        value = text
        if params.pattern is not None:
            m = re.fullmatch(params.pattern, text)
            if m is None:
                evidence.append(Evidence(self.spec.id, None, lowest,
                                         f"reading {text!r} does not match pattern"))
                return Result(Verdict.UNKNOWN, confidence=lowest, evidence=evidence)
            value = m.group(1) if m.groups() else text
        evidence.append(Evidence(self.spec.id, None, lowest, f"read {text!r}"))
        return Result(Verdict.TRUE, value=value, confidence=lowest, evidence=evidence)


def score_maps(area: np.ndarray, glyphs: dict[str, list[np.ndarray]], metric: str = "ccoeff"):
    """[(char, score map, w, h)] for every exemplar that fits in the area."""
    maps = []
    binary = _binary(area) if metric == "jaccard" else None
    for ch, exemplars in glyphs.items():
        for tpl in exemplars:
            h, w = tpl.shape[:2]
            if not has_detail(tpl) or h > area.shape[0] or w > area.shape[1]:
                continue
            if metric == "jaccard":
                m = _jaccard(binary, _binary(tpl))
            else:
                m = np.nan_to_num(cv2.matchTemplate(area, tpl, cv2.TM_CCOEFF_NORMED), nan=0.0)
            maps.append((ch, m, w, h))
    return maps


def _trim(img: np.ndarray) -> np.ndarray | None:
    """The exemplar cropped to its ink (pixels >= 128), or None when it has none."""
    ink = _binary(img) > 0
    ys, xs = np.nonzero(ink)
    if not len(ys):
        return None
    return img[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def _binary(img: np.ndarray) -> np.ndarray:
    gray = img.max(axis=2) if img.ndim == 3 else img
    return (gray >= 128).astype(np.float32)


def _jaccard(area: np.ndarray, tpl: np.ndarray) -> np.ndarray:
    """Intersection over union of the binary template at every position."""
    inter = cv2.matchTemplate(area, tpl, cv2.TM_CCORR)
    window = cv2.matchTemplate(area, np.ones_like(tpl), cv2.TM_CCORR)
    union = window + float(tpl.sum()) - inter
    return np.where(union > 0, inter / np.maximum(union, 1e-9), 0.0).astype(np.float32)


def read(maps, threshold: float):
    """Peaks over threshold, non-maximum suppressed by horizontal overlap,
    left to right: [(char, score, x, y, w, h)]."""
    candidates = []
    for ch, m, w, h in maps:
        ys, xs = np.nonzero(m >= threshold)
        candidates += [(float(m[y, x]), ch, int(x), int(y), w, h) for y, x in zip(ys, xs)]
    candidates.sort(key=lambda c: -c[0])
    kept = []
    for score, ch, x, y, w, h in candidates:
        if all(_overlap(x, w, k[2], k[4]) <= 0.5 * min(w, k[4]) for k in kept):
            kept.append((ch, score, x, y, w, h))
    kept.sort(key=lambda k: k[2])
    return kept


def rival_score(maps, ch: str, x: int, y: int) -> float:
    """Best score of any other character near (x, y)."""
    best = 0.0
    for other, m, _, _ in maps:
        if other == ch:
            continue
        y0, x0 = max(0, y - _NEAR), max(0, x - _NEAR)
        window = m[y0:y + _NEAR + 1, x0:x + _NEAR + 1]
        if window.size:
            best = max(best, float(window.max()))
    return best


def _overlap(x1: int, w1: int, x2: int, w2: int) -> int:
    return max(0, min(x1 + w1, x2 + w2) - max(x1, x2))


def _unknown(region: Rect, note: str) -> Result:
    return Result(Verdict.UNKNOWN, evidence=[Evidence("core.read_glyphs", region, None, note)])
