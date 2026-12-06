# PlayLikeMe - tests for preprocessing and detectors fed by it
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import random
import textwrap

import cv2
import numpy as np
import pytest

from conftest import DictValues
from playlikeme.frame import Frame
from playlikeme.geometry import Point, Rect
from playlikeme.imageio import write_image
from playlikeme.nodes.preprocess import ImageValue, apply_ops
from playlikeme.nodes.protocol import NodeContext, Verdict
from playlikeme.nodes.registry import resolve
from playlikeme.nodes.templates import TemplateStore
from playlikeme.scenario.load import ScenarioError, load_scenario

BTN = Rect(200, 100, 80, 40)


def canvas(seed=1):
    return np.random.default_rng(seed).integers(60, 120, (360, 640, 3), dtype=np.uint8)


def draw_button(img, r: Rect, colour):
    cv2.rectangle(img, (r.x, r.y), (r.x + r.w - 1, r.y + r.h - 1), colour, -1)
    cv2.rectangle(img, (r.x + 15, r.y + 15), (r.x + 45, r.y + 24), (255, 255, 255), -1)
    cv2.circle(img, (r.x + 60, r.y + 20), 8, (255, 255, 255), -1)


@pytest.fixture
def scene(tmp_path):
    base = canvas()
    draw_button(base, BTN, (200, 60, 30))                       # blue button
    write_image(tmp_path / "btn.png", base[BTN.y:BTN.y + BTN.h, BTN.x:BTN.x + BTN.w])

    def run(node_id, frame_img, results=None, **params):
        cls = resolve(node_id, 1)
        ctx = NodeContext(cls.spec, Frame(frame_img, 0, 0), TemplateStore(tmp_path),
                          DictValues(), results if results is not None else {},
                          rng=random.Random(0))
        return cls().run(ctx, cls.spec.params(**params))
    run.base, run.dir = base, tmp_path
    return run


def ops(*items):
    return list(items)


GRAY_THRESH = ops({"op": "grayscale"}, {"op": "threshold", "value": 200})


def test_apply_ops_returns_each_step():
    from playlikeme.nodes.preprocess import parse_ops
    steps = apply_ops(canvas(), parse_ops(GRAY_THRESH))
    assert len(steps) == 2
    assert steps[-1].ndim == 3 and steps[-1].shape[2] == 3
    assert set(np.unique(steps[-1])) <= {0, 255}


def test_preprocess_evidence_per_step(scene):
    r = scene("core.preprocess", scene.base, ops=GRAY_THRESH)
    assert r.verdict is Verdict.TRUE and isinstance(r.value, ImageValue)
    assert [e.note for e in r.evidence] == ["grayscale", "threshold"]
    assert all(e.crop is not None for e in r.evidence)


def test_threshold_rescues_recoloured_button(scene):
    recoloured = canvas(2)
    draw_button(recoloured, BTN, (30, 60, 200))                 # now red
    assert scene("core.match", recoloured, template="btn").verdict is Verdict.UNKNOWN
    pre = scene("core.preprocess", recoloured, ops=GRAY_THRESH)
    r = scene("core.match", recoloured, {"p": pre}, template="btn", source="result.p")
    assert r.verdict is Verdict.TRUE
    assert r.position == BTN.center()


def test_color_mask_picks_one_hue(scene):
    img = canvas(3)
    green, red = Rect(60, 200, 80, 40), Rect(400, 60, 80, 40)
    draw_button(img, red, (40, 40, 210))
    draw_button(img, green, (40, 190, 40))
    mask = ops({"op": "color_mask", "lower": [50, 120, 100], "upper": [70, 255, 255]})
    pre = scene("core.preprocess", img, ops=mask)
    green_tpl = canvas(3)
    draw_button(green_tpl, green, (40, 190, 40))
    write_image(scene.dir / "green.png", green_tpl[green.y:green.y + green.h, green.x:green.x + green.w])
    r = scene("core.match", img, {"p": pre}, template="green", source="result.p")
    assert r.verdict is Verdict.TRUE and r.position == green.center()


def test_template_goes_through_same_ops(scene):
    pre = scene("core.preprocess", scene.base, ops=GRAY_THRESH)
    r = scene("core.match", scene.base, {"p": pre}, template="btn", source="result.p")
    assert r.confidence > 0.99


def test_scaled_source_maps_position_back(scene):
    pre = scene("core.preprocess", scene.base, ops=ops({"op": "scale", "factor": 0.5}))
    assert pre.value.pixels.shape[:2] == (180, 320)
    r = scene("core.match", scene.base, {"p": pre}, template="btn", source="result.p")
    assert r.verdict is Verdict.TRUE
    c = BTN.center()
    assert abs(r.position.x - c.x) <= 1 and abs(r.position.y - c.y) <= 1


def test_region_and_scale_compose(scene):
    pre = scene("core.preprocess", scene.base, region=Rect(150, 50, 200, 120),
                ops=ops({"op": "scale", "factor": 2}))
    v = pre.value
    assert v.to_frame(Point(0, 0)) == Point(150, 50)
    assert v.to_frame(Point(100, 40)) == Point(200, 70)


def test_chained_preprocess(scene):
    a = scene("core.preprocess", scene.base, ops=ops({"op": "grayscale"}))
    b = scene("core.preprocess", scene.base, {"a": a}, source="result.a",
              ops=ops({"op": "threshold", "value": 200}))
    assert [o.op for o in b.value.ops] == ["grayscale", "threshold"]


def test_unknown_source_is_unknown(scene):
    pre = scene("core.preprocess", scene.base, region=Rect(600, 300, 100, 100), ops=GRAY_THRESH)
    assert pre.verdict is Verdict.UNKNOWN
    r = scene("core.match", scene.base, {"p": pre}, template="btn", source="result.p")
    assert r.verdict is Verdict.UNKNOWN
    r = scene("core.match", scene.base, {}, template="btn", source="result.p")
    assert r.verdict is Verdict.UNKNOWN


def test_read_glyphs_with_source(scene):
    from fixtures.toy import digit_exemplar, draw_digits
    for ch in "0123456789":
        write_image(scene.dir / "digits" / f"{ch}.png", digit_exemplar(ch, 2))
    img = np.full((200, 320, 3), 30, np.uint8)
    draw_digits(img, "58", 100, 50, scale=2)
    pre = scene("core.preprocess", img, ops=GRAY_THRESH)
    r = scene("core.read_glyphs", img, {"p": pre}, glyphs="digits",
              region=Rect(90, 40, 160, 80), source="result.p")
    assert (r.verdict, r.value) == (Verdict.TRUE, "58")


SCENARIO = """
schema_version: 1
id: pre
name: Pre
viewport: [640, 360]
states:
  s:
    identify:
      - node: {first}
        as: p
        params: {first_params}
      - node: core.match
        params: {{template: btn, source: result.p}}
"""


def write_scenario(dir, first, first_params):
    write_image(dir / "templates" / "btn.png", np.random.default_rng(0).integers(0, 255, (8, 8, 3), dtype=np.uint8))
    path = dir / "s.yaml"
    path.write_text(textwrap.dedent(SCENARIO.format(first=first, first_params=first_params)),
                    encoding="utf-8")
    return path


def test_loader_accepts_preprocess_source(tmp_path):
    load_scenario(write_scenario(tmp_path, "core.preprocess", "{ops: [{op: grayscale}]}"))


def test_loader_rejects_bad_source(tmp_path):
    with pytest.raises(ScenarioError, match="must name a core.preprocess"):
        load_scenario(write_scenario(tmp_path, "core.match", "{template: btn}"))


def test_old_scenarios_still_load(tmp_path):
    from test_scenario import write
    assert load_scenario(write(tmp_path)).scenario.id == "demo"


def test_match_version_bumped():
    assert resolve("core.match", 1).spec.version >= "1.1.0"
    assert resolve("core.read_glyphs", 1).spec.version >= "1.1.0"


def test_template_flattened_by_ops_is_unknown(scene):
    black = np.zeros((360, 640, 3), np.uint8)
    pre = scene("core.preprocess", black, ops=ops({"op": "threshold", "value": 254}))
    write_image(scene.dir / "dark.png", canvas()[0:40, 0:80])
    r = scene("core.match", black, {"p": pre}, template="dark", source="result.p")
    assert r.verdict is Verdict.UNKNOWN
