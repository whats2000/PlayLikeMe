# PlayLikeMe - image preprocessing steps and the images they produce
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Preprocessing: steps applied to (part of) a frame before a detector.

Every step keeps a 3-channel BGR uint8 image, so steps chain freely and the
editor can preview each one. Detectors fed by a preprocessed image run their
templates through the same steps, so like is compared with like."""
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Annotated, Literal

import cv2
import numpy as np
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, field_validator

from playlikeme.geometry import Point, Rect
from playlikeme.nodes.colour import Term, rule_mask
from playlikeme.nodes.protocol import Evidence, Result, Verdict


class _Op(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Grayscale(_Op):
    op: Literal["grayscale"]


class Threshold(_Op):
    op: Literal["threshold"]
    value: int = Field(128, ge=0, le=255)
    invert: bool = False


class ColorMask(_Op):
    op: Literal["color_mask"]
    lower: tuple[int, int, int]  # HSV, OpenCV ranges: H 0-179, S and V 0-255
    upper: tuple[int, int, int]


class Scale(_Op):
    op: Literal["scale"]
    factor: float = Field(ge=0.25, le=4)


class Blur(_Op):
    op: Literal["blur"]
    ksize: int = Field(3, ge=1, le=31)

    @field_validator("ksize")
    @classmethod
    def odd(cls, v: int) -> int:
        if v % 2 == 0:
            raise ValueError("ksize must be odd")
        return v


class Invert(_Op):
    op: Literal["invert"]


class RuleMask(_Op):
    """White where a colour rule holds."""
    op: Literal["rule_mask"]
    rule: list[Term] = Field(min_length=1)


class MaskWithin(_Op):
    """Keep the current mask only inside a shape, row by row: between the first
    and last pixel of each row that matches rule on the chain's original input.
    Rows with fewer than min_row_pixels such pixels are cleared."""
    op: Literal["mask_within"]
    rule: list[Term] = Field(min_length=1)
    min_row_pixels: int = Field(1, ge=1)


Op = Annotated[Grayscale | Threshold | ColorMask | Scale | Blur | Invert | RuleMask | MaskWithin,
               Field(discriminator="op")]
_OPS = TypeAdapter(list[Op])


def parse_ops(raw) -> list[Op]:
    return _OPS.validate_python(raw)


def _bgr(gray: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)


def apply_op(img: np.ndarray, op: Op, original: np.ndarray | None = None) -> np.ndarray:
    if op.op == "grayscale":
        return _bgr(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))
    if op.op == "threshold":
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        mode = cv2.THRESH_BINARY_INV if op.invert else cv2.THRESH_BINARY
        return _bgr(cv2.threshold(gray, op.value, 255, mode)[1])
    if op.op == "color_mask":
        hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
        return _bgr(cv2.inRange(hsv, np.array(op.lower), np.array(op.upper)))
    if op.op == "scale":
        h, w = img.shape[:2]
        size = (max(1, round(w * op.factor)), max(1, round(h * op.factor)))
        return cv2.resize(img, size, interpolation=cv2.INTER_AREA if op.factor < 1 else cv2.INTER_LINEAR)
    if op.op == "blur":
        return cv2.GaussianBlur(img, (op.ksize, op.ksize), 0)
    if op.op == "invert":
        return 255 - img
    if op.op == "rule_mask":
        return _bgr(rule_mask(img, op.rule).astype(np.uint8) * 255)
    if op.op == "mask_within":
        base = original if original is not None and original.shape[:2] == img.shape[:2] else img
        shape = rule_mask(base, op.rule)
        keep = np.zeros(shape.shape, bool)
        for y in range(shape.shape[0]):
            xs = np.flatnonzero(shape[y])
            if len(xs) >= op.min_row_pixels:
                keep[y, xs[0]:xs[-1] + 1] = True
        out = img.copy()
        out[~keep] = 0
        return out
    raise ValueError(f"unknown op {op.op}")


def apply_ops(img: np.ndarray, ops: Sequence[Op]) -> list[np.ndarray]:
    """The image after each step, in order."""
    out, original = [], img
    for op in ops:
        img = apply_op(img, op, original)
        out.append(img)
    return out


def scale_of(ops: Sequence[Op]) -> float:
    s = 1.0
    for op in ops:
        if op.op == "scale":
            s *= op.factor
    return s


@dataclass(frozen=True)
class ImageValue:
    """A preprocessed image and how to map its pixels back to the frame."""
    pixels: np.ndarray
    origin: Point          # frame position of pixel (0, 0)
    scale: float           # image pixels per frame pixel
    ops: tuple             # every step applied since the frame, in order

    def to_frame(self, p: Point) -> Point:
        return Point(round(self.origin.x + p.x / self.scale), round(self.origin.y + p.y / self.scale))


@dataclass
class SearchArea:
    pixels: np.ndarray
    to_frame: callable     # area pixel -> frame point
    ops: tuple             # steps templates must go through first
    scale: float


def search_area(ctx, node_id: str, region, source: str | None) -> SearchArea | Result:
    """The pixels a detector searches: the frame, or an earlier preprocess
    result, cropped to region. A Result (UNKNOWN) when there is nothing to search.

    A fixed Rect is in the searched image's pixels (the source's, when there is
    one). An anchored region is in frame pixels and is mapped into the source."""
    from playlikeme.nodes.regions import Anchored, resolve_region
    anchored = isinstance(region, Anchored)
    if anchored:
        region = resolve_region(region, ctx, node_id)
        if isinstance(region, Result):
            return region
    if source is None:
        img, origin, scale, ops = ctx.frame.image, Point(0, 0), 1.0, ()
    else:
        found = ctx.results.get(source[len("result."):])
        if found is None or found.verdict is not Verdict.TRUE or not isinstance(found.value, ImageValue):
            return unknown(node_id, region, f"{source} is not a confirmed image")
        v = found.value
        img, origin, scale, ops = v.pixels, v.origin, v.scale, v.ops
        if anchored:
            region = Rect(round((region.x - origin.x) * scale), round((region.y - origin.y) * scale),
                          max(1, round(region.w * scale)), max(1, round(region.h * scale)))
    h, w = img.shape[:2]
    region = region or Rect(0, 0, w, h)
    if not region.inside(w, h):
        return unknown(node_id, region, "region outside source" if source else "region outside frame")
    area = img[region.y:region.y + region.h, region.x:region.x + region.w]
    ox, oy = origin.x + region.x / scale, origin.y + region.y / scale

    def to_frame(p: Point) -> Point:
        return Point(round(ox + p.x / scale), round(oy + p.y / scale))
    return SearchArea(area, to_frame, ops, scale)


def has_detail(img: np.ndarray) -> bool:
    """False for an image with a flat channel set: TM_CCOEFF_NORMED scores such a
    template 1.0 against anything, so it can never be evidence."""
    flat = img.reshape(-1, img.shape[2] if img.ndim == 3 else 1).std(axis=0)
    return bool(flat.max() >= 1.0)


def prepare(templates: list[np.ndarray], ops: Sequence[Op]) -> list[np.ndarray]:
    return [apply_ops(t, ops)[-1] for t in templates] if ops else templates


def unknown(node_id: str, region: Rect | None, note: str) -> Result:
    return Result(Verdict.UNKNOWN, evidence=[Evidence(node_id, region, None, note)])
