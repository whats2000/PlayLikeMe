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


def test_region_outside_frame_is_unknown(digits):
    r = digits("1", region=Rect(300, 150, 100, 100))
    assert r.verdict is Verdict.UNKNOWN


def test_missing_middle_glyph_is_unknown(digits):
    import cv2
    img = np.full((200, 320, 3), 30, np.uint8)
    draw_digits(img, "105", 100, 50, scale=2)
    cv2.rectangle(img, (128, 50), (155, 92), (30, 30, 30), -1)   # hide the 0
    cls = resolve("core.read_glyphs", 1)
    ctx = NodeContext(cls.spec, Frame(img, 0, 0), TemplateStore(digits.dir), DictValues(), {},
                      rng=random.Random(0))
    r = cls().run(ctx, cls.spec.params(glyphs="digits", region=REGION))
    assert r.verdict is Verdict.UNKNOWN
    assert "gap" in r.evidence[-1].note


def test_more_than_max_len_is_unknown(digits):
    r = digits("4071", max_len=2)
    assert r.verdict is Verdict.UNKNOWN
    assert "more than 2" in r.evidence[-1].note


def test_flat_exemplar_ignored(digits):
    write_image(digits.dir / "digits" / "x.png", np.full((44, 28, 3), 30, np.uint8))
    assert (digits("407").verdict, digits("407").value) == (Verdict.TRUE, "407")


def badge_reading(card_world, image=None, **read):
    from fixtures.toy_list import BADGE, CARD_CELLS, GRID_TITLE
    from playlikeme.geometry import Rect
    from test_colour import TAG_RULE, TEXT_RULE
    if image is not None:
        card_world.image = image
    cx, cy = CARD_CELLS[0]
    box = Rect(GRID_TITLE.x + cx + BADGE.x, GRID_TITLE.y + cy + BADGE.y, BADGE.w, BADGE.h)
    pre = card_world.run("core.preprocess", region=box, ops=[
        {"op": "rule_mask", "rule": TEXT_RULE},
        {"op": "mask_within", "rule": TAG_RULE, "min_row_pixels": 5}])
    read.setdefault("glyphs", "badge")
    read.setdefault("metric", "jaccard")
    read.setdefault("threshold", 0.6)
    read.setdefault("min_margin", 0.025)
    return card_world.run("core.read_glyphs", {"p": pre}, source="result.p",
                          region={"x": 0, "y": 0, "w": box.w, "h": box.h}, **read)


def test_jaccard_reads_masked_badge(card_world):
    r = badge_reading(card_world, pattern=r"\+(\d+)%")
    assert (r.verdict, r.value) == (Verdict.TRUE, "160")


def test_jaccard_without_pattern_keeps_text(card_world):
    assert badge_reading(card_world).value == "+160%"


def test_pattern_mismatch_is_unknown(card_world):
    from fixtures.toy_list import CARD_CELLS, GRID_TITLE, draw_badge, render_cards, sample_cards
    img = render_cards(sample_cards())
    cx, cy = CARD_CELLS[0]
    draw_badge(img, GRID_TITLE.x + cx, GRID_TITLE.y + cy, "+14")
    r = badge_reading(card_world, img, pattern=r"\+(\d+)%")
    assert r.verdict is Verdict.UNKNOWN
    assert "does not match pattern" in r.evidence[-1].note


def test_ccoeff_default_unchanged():
    from playlikeme.nodes.registry import resolve
    params = resolve("core.read_glyphs", 1).spec.params(glyphs="d", region={"x": 0, "y": 0, "w": 1, "h": 1})
    assert params.metric == "ccoeff" and params.pattern is None


def test_jaccard_trims_exemplars_to_their_ink(card_world):
    """Exemplars cut with a wide margin of tag colour: after the mask they carry a
    black border that would drag every intersection-over-union score down."""
    from fixtures.toy_list import TAG_COLOUR
    from playlikeme.imageio import read_image as _read
    src, dst = card_world.dir / "badge", card_world.dir / "badge_wide"
    for p in src.glob("*.png"):
        img = _read(p)
        wide = np.full((img.shape[0], img.shape[1] + 20, 3), TAG_COLOUR, np.uint8)
        wide[:, 10:10 + img.shape[1]] = img
        write_image(dst / p.name, wide)
    r = badge_reading(card_world, glyphs="badge_wide", pattern=r"\+(\d+)%")
    assert (r.verdict, r.value) == (Verdict.TRUE, "160")


def test_glyphs_in_one_line_never_overlap():
    """A narrow glyph partly inside a wider one is a false hit, not a second glyph."""
    from playlikeme.nodes.core.read import read as read_peaks
    wide = np.zeros((1, 20), np.float32)
    wide[0, 5] = 0.9                                    # the true 6-px glyph at x=5..10
    narrow = np.zeros((1, 20), np.float32)
    narrow[0, 9] = 0.65                                 # a 4-px glyph at x=9..12: 2 px inside it
    kept = read_peaks([("6", wide, 6, 8), ("+", narrow, 4, 8)], 0.6, tight=True)
    assert [k[0] for k in kept] == ["6"]



def test_prepared_exemplars_skip_the_steps(card_world):
    """Exemplars cut from the steps' output are used as they are: putting a white
    mask through the colour steps again would leave nothing of it."""
    from fixtures.toy_list import BADGE, CARD_CELLS, GRID_TITLE
    from playlikeme.geometry import Rect
    from playlikeme.glyph_cut import cut_glyphs
    from test_colour import TAG_RULE, TEXT_RULE
    cx, cy = CARD_CELLS[0]
    box = Rect(GRID_TITLE.x + cx + BADGE.x, GRID_TITLE.y + cy + BADGE.y, BADGE.w, BADGE.h)
    pre = card_world.run("core.preprocess", region=box, ops=[
        {"op": "rule_mask", "rule": TEXT_RULE},
        {"op": "mask_within", "rule": TAG_RULE, "min_row_pixels": 5}])
    for i, (ch, img) in enumerate(cut_glyphs(pre.value.pixels, "+160%")):
        write_image(card_world.dir / "cut" / f"{ch}_{i}.png", img)
    r = badge_reading(card_world, glyphs="cut", prepared=True, pattern=r"\+(\d+)%")
    assert (r.verdict, r.value) == (Verdict.TRUE, "160")
    assert badge_reading(card_world, glyphs="cut").verdict is Verdict.UNKNOWN


def _without(card_world, name: str, drop: str) -> str:
    from playlikeme.imageio import read_image as _read
    for p in (card_world.dir / "badge").glob("*.png"):
        if p.stem[0] != drop:
            write_image(card_world.dir / name / p.name, _read(p))
    return name


def test_ink_left_unread_makes_the_reading_unknown(card_world):
    """With no 6 in the set something else fits inside the 6: a misread, unless
    the ink the reading leaves uncovered is counted."""
    folder = _without(card_world, "no6", "6")
    loose = badge_reading(card_world, glyphs=folder, threshold=0.3, min_margin=0.0)
    assert loose.value != "+160%"                      # the hazard: it reads something
    r = badge_reading(card_world, glyphs=folder, threshold=0.3, min_margin=0.0, max_uncovered=2)
    assert r.verdict is Verdict.UNKNOWN
    assert "not covered" in r.evidence[-1].note


def test_a_full_reading_covers_its_ink(card_world):
    r = badge_reading(card_world, max_uncovered=2, pattern=r"\+(\d+)%")
    assert (r.verdict, r.value) == (Verdict.TRUE, "160")


def test_max_uncovered_needs_binary_glyphs():
    from playlikeme.nodes.registry import resolve
    with pytest.raises(ValueError):
        resolve("core.read_glyphs", 1).spec.params(glyphs="d", region={"x": 0, "y": 0, "w": 1, "h": 1},
                                                   max_uncovered=2)


def test_ccoeff_reads_glyphs_closer_than_their_margins(tmp_path):
    """ccoeff exemplars keep a background margin, so the boxes of neighbouring
    glyphs overlap by that margin: only a jaccard reading, whose exemplars are
    trimmed to their ink, may refuse every overlap past a pixel."""
    from fixtures.toy import digit_size, draw_digit
    for ch in "0123456789":
        write_image(tmp_path / "digits" / f"{ch}.png", digit_exemplar(ch, 2))
    img = np.full((200, 320, 3), 30, np.uint8)
    w, _ = digit_size(2)
    for i, ch in enumerate("8808"):
        draw_digit(img, ch, 100 + i * (w + 4), 50, 2)     # 4 px apart; margins are 4 px each
    cls = resolve("core.read_glyphs", 1)
    ctx = NodeContext(cls.spec, Frame(img, 0, 0), TemplateStore(tmp_path),
                      DictValues(), {}, rng=random.Random(0))
    r = cls().run(ctx, cls.spec.params(glyphs="digits", region=REGION))
    assert (r.verdict, r.value) == (Verdict.TRUE, "8808")
