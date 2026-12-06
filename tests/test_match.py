# PlayLikeMe - tests for core.match
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import random

import cv2
import numpy as np
import pytest

from conftest import DictValues
from playlikeme.frame import Frame
from playlikeme.geometry import Point, Rect
from playlikeme.imageio import write_image
from playlikeme.nodes.protocol import NodeContext, Verdict
from playlikeme.nodes.registry import resolve
from playlikeme.nodes.templates import TemplateStore

SHAPE = Rect(200, 100, 60, 40)


def draw_shape(img, x, y, colour=(40, 160, 220)):
    cv2.rectangle(img, (x, y), (x + 59, y + 39), colour, -1)
    cv2.circle(img, (x + 18, y + 20), 11, (250, 250, 250), -1)
    cv2.line(img, (x + 34, y + 8), (x + 54, y + 32), (20, 20, 20), 3)


def canvas():
    rng = np.random.default_rng(1)
    return rng.integers(90, 130, (360, 640, 3), dtype=np.uint8)


@pytest.fixture
def scene(tmp_path):
    img = canvas()
    draw_shape(img, SHAPE.x, SHAPE.y)
    write_image(tmp_path / "shape.png", img[SHAPE.y:SHAPE.y + SHAPE.h, SHAPE.x:SHAPE.x + SHAPE.w])
    alike = canvas()
    draw_shape(alike, SHAPE.x, SHAPE.y, colour=(42, 162, 222))
    write_image(tmp_path / "alike.png", alike[SHAPE.y:SHAPE.y + SHAPE.h, SHAPE.x:SHAPE.x + SHAPE.w])
    other = np.full((40, 60, 3), 0, np.uint8)
    cv2.putText(other, "Q", (15, 35), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (255, 255, 255), 3)
    write_image(tmp_path / "other.png", other)

    def run(frame_img=img, **params):
        cls = resolve("core.match", 1)
        ctx = NodeContext(cls.spec, Frame(frame_img, 0, 0), TemplateStore(tmp_path),
                          DictValues(), {}, rng=random.Random(0))
        return cls().run(ctx, cls.spec.params(**params))
    run.img, run.dir = img, tmp_path
    return run


def test_present_true_on_clear_match(scene):
    r = scene(template="shape")
    assert r.verdict is Verdict.TRUE
    assert r.confidence > 0.99
    assert r.position == SHAPE.center()
    assert r.evidence and r.evidence[0].crop.shape == (40, 60, 3)


def test_missing_is_unknown_not_false(scene):
    r = scene(template="other")
    assert r.verdict is Verdict.UNKNOWN


def test_lookalike_too_close_is_unknown(scene):
    r = scene(template="shape", lookalikes=["alike"])
    assert r.verdict is Verdict.UNKNOWN
    assert r.value["margin"] < 0.05


def test_distinct_lookalike_keeps_true(scene):
    r = scene(template="shape", lookalikes=["other"])
    assert r.verdict is Verdict.TRUE
    assert r.value["margin"] > 0.5


def test_absent_true_when_clearly_gone(scene):
    blank = canvas()
    assert scene(blank, template="shape", expect="absent").verdict is Verdict.TRUE


def test_absent_false_when_present(scene):
    assert scene(template="shape", expect="absent").verdict is Verdict.FALSE


def test_region_outside_frame_is_unknown(scene):
    r = scene(template="shape", region=Rect(600, 300, 100, 100))
    assert r.verdict is Verdict.UNKNOWN
    assert r.evidence[0].note == "region outside frame"


def test_region_smaller_than_template(scene):
    r = scene(template="shape", region=Rect(200, 100, 30, 30))
    assert r.verdict is Verdict.UNKNOWN
    assert r.evidence[0].note == "region smaller than template"


def test_region_limits_search(scene):
    r = scene(template="shape", region=Rect(190, 90, 80, 60))
    assert r.verdict is Verdict.TRUE and r.position == SHAPE.center()
    assert scene(template="shape", region=Rect(400, 200, 100, 100)).verdict is Verdict.UNKNOWN


def test_best_variant_wins(scene):
    recoloured = canvas()
    draw_shape(recoloured, SHAPE.x, SHAPE.y, colour=(200, 40, 40))
    write_image(scene.dir / "shape.v2.png",
                recoloured[SHAPE.y:SHAPE.y + SHAPE.h, SHAPE.x:SHAPE.x + SHAPE.w])
    r = scene(recoloured, template="shape")
    assert r.verdict is Verdict.TRUE and r.position == Point(230, 120)


def test_flat_template_is_unknown(scene):
    write_image(scene.dir / "flat.png", np.full((20, 20, 3), 100, np.uint8))
    r = scene(template="flat")
    assert r.verdict is Verdict.UNKNOWN
    assert r.evidence[0].note == "template has no detail"
    assert scene(template="flat", expect="absent").verdict is Verdict.UNKNOWN


def test_uncomparable_lookalike_is_unknown(scene):
    write_image(scene.dir / "big.png", np.random.default_rng(5).integers(0, 255, (100, 100, 3), dtype=np.uint8))
    r = scene(template="shape", region=Rect(190, 90, 80, 60), lookalikes=["big"])
    assert r.verdict is Verdict.UNKNOWN
    assert r.evidence[0].note == "look-alike big not comparable"


def test_lookalike_elsewhere_in_region_does_not_block(scene):
    from playlikeme.imageio import read_image
    img = scene.img.copy()
    img[250:290, 400:460] = read_image(scene.dir / "other.png")   # a look-alike, elsewhere
    assert scene(img, template="other").verdict is Verdict.TRUE      # it really is there
    r = scene(img, template="shape", lookalikes=["other"])
    assert r.verdict is Verdict.TRUE
    assert r.position == SHAPE.center()
