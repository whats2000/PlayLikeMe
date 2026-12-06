# PlayLikeMe - colour rules: per-pixel tests on RGB and HSV channels
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A colour rule is a list of terms that must all hold for a pixel, such as
"g > r + 12" or "v >= 200". Channels: r, g, b (0-255) and h (0-179), s, v
(0-255), as OpenCV defines them."""
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel, ConfigDict, TypeAdapter

Channel = Literal["r", "g", "b", "h", "s", "v"]


class Term(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    a: Channel
    op: Literal[">", ">=", "<", "<="]
    b: Channel | None = None
    value: int = 0            # a op (b + value) when b is given, else a op value


ColourRule = list[Term]
_RULE = TypeAdapter(ColourRule)
_OPS = {">": np.greater, ">=": np.greater_equal, "<": np.less, "<=": np.less_equal}


def parse_rule(raw) -> ColourRule:
    return _RULE.validate_python(raw)


def _channels(img: np.ndarray) -> dict[str, np.ndarray]:
    b, g, r = (img[:, :, i].astype(np.int16) for i in range(3))
    out = {"r": r, "g": g, "b": b}
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    out.update({"h": hsv[:, :, 0].astype(np.int16), "s": hsv[:, :, 1].astype(np.int16),
                "v": hsv[:, :, 2].astype(np.int16)})
    return out


def rule_mask(img: np.ndarray, rule: ColourRule) -> np.ndarray:
    """Boolean H x W array: True where every term holds."""
    ch = _channels(img)
    mask = np.ones(img.shape[:2], bool)
    for t in rule:
        rhs = (ch[t.b] + t.value) if t.b else t.value
        mask &= _OPS[t.op](ch[t.a], rhs)
    return mask
