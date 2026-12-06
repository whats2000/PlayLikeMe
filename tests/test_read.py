# PlayLikeMe - tests for core.read_glyphs
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import random

import numpy as np
import pytest

from conftest import DictValues
from fixtures.toy import digit_exemplar, draw_digits
from playlikeme.frame import Frame
from playlikeme.geometry import Rect
from playlikeme.imageio import write_image
from playlikeme.nodes.protocol import NodeContext, Verdict
from playlikeme.nodes.registry import resolve
from playlikeme.nodes.templates import TemplateStore

REGION = Rect(90, 40, 160, 80)


@pytest.fixture
def digits(tmp_path):
    for ch in "0123456789":
        write_image(tmp_path / "digits" / f"{ch}.png", digit_exemplar(ch, 2))

    def run(text="407", **params):
        img = np.full((200, 320, 3), 30, np.uint8)
        if text:
            draw_digits(img, text, 100, 50, scale=2)
        cls = resolve("core.read_glyphs", 1)
        ctx = NodeContext(cls.spec, Frame(img, 0, 0), TemplateStore(tmp_path),
                          DictValues(), {}, rng=random.Random(0))
        params.setdefault("glyphs", "digits")
        params.setdefault("region", REGION)
        return cls().run(ctx, cls.spec.params(**params))
    run.dir = tmp_path
    return run


def test_reads_digits_left_to_right(digits):
    r = digits("407")
    assert r.verdict is Verdict.TRUE
    assert r.value == "407"
    assert r.confidence > 0.95


@pytest.mark.parametrize("text", ["0123", "4567", "89", "1", "8008"])
def test_reads_every_digit(digits, text):
    r = digits(text)
    assert (r.verdict, r.value) == (Verdict.TRUE, text)


def test_ambiguous_glyph_is_unknown(digits):
    near_eight = digit_exemplar("8", 2)
    near_eight[0, 0] = (40, 40, 40)
    write_image(digits.dir / "digits" / "B.png", near_eight)
    r = digits("8")
    assert r.verdict is Verdict.UNKNOWN
    assert "ambiguous" in r.evidence[-1].note


def test_empty_region_is_unknown(digits):
    r = digits("")
    assert r.verdict is Verdict.UNKNOWN
    assert r.evidence[-1].note == "no glyphs"


def test_max_len_caps_reading(digits):
    assert digits("4071", max_len=2).value == "40"


def test_region_outside_frame_is_unknown(digits):
    r = digits("1", region=Rect(300, 150, 100, 100))
    assert r.verdict is Verdict.UNKNOWN
