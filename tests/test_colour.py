# PlayLikeMe - tests for colour rules: core.color_fraction, rule_mask, mask_within
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import cv2
import numpy as np

from fixtures.toy_list import BADGE, CARD_CELLS, GRID_TITLE, TAG_COLOUR, TEXT_COLOUR
from playlikeme.geometry import Rect
from playlikeme.nodes.colour import rule_mask
from playlikeme.nodes.preprocess import apply_ops, parse_ops
from playlikeme.nodes.protocol import Verdict

GREEN_RULE = [{"a": "g", "op": ">", "b": "r", "value": 12}, {"a": "g", "op": ">", "b": "b", "value": 12}]
TEXT_RULE = [{"a": "r", "op": ">", "value": 165}, {"a": "g", "op": ">", "value": 165},
             {"a": "r", "op": ">", "b": "b", "value": 45}]
TAG_RULE = [{"a": "g", "op": ">", "b": "r", "value": 18}, {"a": "g", "op": ">", "b": "b", "value": 18},
            {"a": "g", "op": ">", "value": 55}]


def test_rule_terms():
    img = np.array([[[10, 100, 10], [90, 100, 90], [0, 0, 0]]], np.uint8)   # BGR
    from playlikeme.nodes.colour import parse_rule
    assert rule_mask(img, parse_rule(GREEN_RULE)).tolist() == [[True, False, False]]


def card_box(i, x0, y0, x1, y1):
    cx, cy = CARD_CELLS[i]
    return Rect(GRID_TITLE.x + cx + x0, GRID_TITLE.y + cy + y0, x1 - x0, y1 - y0)


def test_color_fraction_on_card(card_world):
    busy = card_world.run("core.color_fraction", region=card_box(1, 10, 24, 56, 56), rule=GREEN_RULE)
    free = card_world.run("core.color_fraction", region=card_box(0, 10, 24, 56, 56), rule=GREEN_RULE)
    assert busy.verdict is Verdict.TRUE and busy.value > 0.9
    assert free.value < 0.05


def test_color_fraction_unknown_region(card_world):
    r = card_world.run("core.color_fraction", region={"anchor": "result.t", "box": [0, 0, 5, 5]}, rule=GREEN_RULE)
    assert r.verdict is Verdict.UNKNOWN


def test_rule_mask_is_binary(card_world):
    b = card_box(0, BADGE.x, BADGE.y, BADGE.x + BADGE.w, BADGE.y + BADGE.h)
    crop = card_world.image[b.y:b.y + b.h, b.x:b.x + b.w]
    [out] = apply_ops(crop, parse_ops([{"op": "rule_mask", "rule": TEXT_RULE}]))
    assert out.shape == crop.shape and set(np.unique(out)) <= {0, 255}
    assert (out[:, :, 0] > 0).sum() > 30          # the "+160%" strokes


def test_mask_within_clips_to_shape_rows():
    img = np.full((20, 60, 3), 30, np.uint8)
    cv2.rectangle(img, (10, 4), (40, 15), TAG_COLOUR, -1)          # the tag
    cv2.rectangle(img, (14, 8), (20, 11), TEXT_COLOUR, -1)         # text on the tag
    cv2.rectangle(img, (48, 8), (54, 11), TEXT_COLOUR, -1)         # same colour, off the tag
    steps = apply_ops(img, parse_ops([{"op": "rule_mask", "rule": TEXT_RULE},
                                      {"op": "mask_within", "rule": TAG_RULE, "min_row_pixels": 5}]))
    kept = steps[-1][:, :, 0] > 0
    assert kept[8:12, 14:21].all()
    assert not kept[:, 45:].any()
