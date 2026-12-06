# PlayLikeMe - tests for regions anchored to a detection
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
from playlikeme.nodes.protocol import Evidence, NodeContext, Result, Verdict
from playlikeme.nodes.regions import Anchored, resolve_region
from playlikeme.nodes.registry import resolve
from playlikeme.nodes.templates import TemplateStore
from playlikeme.scenario.load import ScenarioError, load_scenario

TITLE = Rect(200, 100, 80, 30)
CHILD_AT = Point(240, 160)          # child top-left, i.e. title top-left + (40, 60)


def canvas(seed=1):
    return np.random.default_rng(seed).integers(70, 110, (360, 640, 3), dtype=np.uint8)


def draw_title(img, x, y):
    cv2.rectangle(img, (x, y), (x + 79, y + 29), (40, 140, 230), -1)
    cv2.rectangle(img, (x + 10, y + 8), (x + 60, y + 13), (255, 255, 255), -1)


def draw_child(img, x, y):
    cv2.rectangle(img, (x, y), (x + 39, y + 19), (170, 60, 150), -1)
    cv2.circle(img, (x + 12, y + 10), 6, (255, 255, 255), -1)


def scene_image(dx=0, dy=0):
    img = canvas()
    draw_title(img, TITLE.x + dx, TITLE.y + dy)
    draw_child(img, CHILD_AT.x + dx, CHILD_AT.y + dy)
    return img


@pytest.fixture
def scene(tmp_path):
    return make_scene(tmp_path)


def make_scene(tmp_path):
    base = scene_image()
    write_image(tmp_path / "title.png", base[TITLE.y:TITLE.y + TITLE.h, TITLE.x:TITLE.x + TITLE.w])
    write_image(tmp_path / "child.png", base[CHILD_AT.y:CHILD_AT.y + 20, CHILD_AT.x:CHILD_AT.x + 40])

    def run(node_id, img, results=None, memory=None, **params):
        cls = resolve(node_id, 1)
        ctx = NodeContext(cls.spec, Frame(img, 0, 0), TemplateStore(tmp_path), DictValues(),
                          results if results is not None else {}, rng=random.Random(0),
                          memory=memory)
        return cls().run(ctx, cls.spec.params(**params))
    run.dir = tmp_path
    return run


def anchor_result(box=TITLE):
    return Result(Verdict.TRUE, position=box.center(), evidence=[Evidence("core.match", box, 1.0)])


def ctx_with(results, size=(640, 360)):
    spec = resolve("core.match", 1).spec
    return NodeContext(spec, Frame(np.zeros((size[1], size[0], 3), np.uint8), 0, 0), None,
                       DictValues(), results)


def test_region_relative_to_anchor_top_left():
    r = resolve_region(Anchored(anchor="result.t", box=(10, 20, 50, 40)), ctx_with({"t": anchor_result()}), "x")
    assert r == Rect(210, 120, 40, 20)


def test_region_relative_to_anchor_center():
    r = resolve_region(Anchored(anchor="result.t", box=(-5, -5, 5, 5), origin="center"),
                       ctx_with({"t": anchor_result()}), "x")
    assert r == Rect(235, 110, 10, 10)


def test_plain_rect_and_none_pass_through():
    ctx = ctx_with({})
    assert resolve_region(Rect(1, 2, 3, 4), ctx, "x") == Rect(1, 2, 3, 4)
    assert resolve_region(None, ctx, "x") is None


def test_unknown_anchor_makes_region_unknown():
    r = resolve_region(Anchored(anchor="result.t", box=(0, 0, 10, 10)),
                       ctx_with({"t": Result(Verdict.UNKNOWN)}), "core.match")
    assert isinstance(r, Result) and r.verdict is Verdict.UNKNOWN
    assert "anchor result.t is not confirmed" in r.evidence[0].note


def test_anchor_without_box_is_unknown():
    r = resolve_region(Anchored(anchor="result.t", box=(0, 0, 10, 10)),
                       ctx_with({"t": Result(Verdict.TRUE, value=3)}), "x")
    assert "has no box" in r.evidence[0].note


def test_item_anchor_without_item_is_unknown():
    r = resolve_region(Anchored(anchor="item", box=(0, 0, 10, 10)), ctx_with({}), "x")
    assert "no current item" in r.evidence[0].note


def test_anchored_region_off_frame_is_unknown(scene):
    img = scene_image()
    near_edge = anchor_result(Rect(600, 100, 30, 30))
    r = scene("core.match", img, {"t": near_edge}, template="child",
              region={"anchor": "result.t", "box": [0, 0, 100, 50]})
    assert r.verdict is Verdict.UNKNOWN and r.evidence[0].note == "region outside frame"


def test_match_with_anchored_region_finds_child(scene):
    img = scene_image(dx=37, dy=21)        # the whole panel moved
    t = scene("core.match", img, template="title")
    assert t.verdict is Verdict.TRUE
    r = scene("core.match", img, {"t": t}, template="child",
              region={"anchor": "result.t", "box": [30, 50, 90, 90]})
    assert r.verdict is Verdict.TRUE
    assert r.position == Point(CHILD_AT.x + 37 + 20, CHILD_AT.y + 21 + 10)


def test_near_last_finds_moved_target(scene):
    memory = {}
    assert scene("core.match", scene_image(), memory=memory, template="title", near_last=40).verdict is Verdict.TRUE
    assert memory.get("last") == TITLE
    moved = scene("core.match", scene_image(dx=30), memory=memory, template="title", near_last=40)
    assert moved.verdict is Verdict.TRUE and moved.position.x == TITLE.center().x + 30
    far = scene("core.match", scene_image(dx=300, dy=150), memory=memory, template="title", near_last=40)
    assert far.verdict is Verdict.TRUE and far.position.x == TITLE.center().x + 300


SCENARIO = """
schema_version: 1
id: anch
name: Anchored
viewport: [640, 360]
states:
  s:
    identify:
{refs}
"""


def write_scenario(dir, refs):
    rng = np.random.default_rng(0)
    for name in ("title", "child"):
        write_image(dir / "templates" / f"{name}.png", rng.integers(0, 255, (8, 8, 3), dtype=np.uint8))
    path = dir / "s.yaml"
    path.write_text(SCENARIO.format(refs=textwrap.indent(textwrap.dedent(refs), " " * 6)), encoding="utf-8")
    return path


def test_loader_accepts_anchor_defined_earlier(tmp_path):
    load_scenario(write_scenario(tmp_path, """\
        - node: core.match
          as: t
          params: {template: title}
        - node: core.match
          params: {template: child, region: {anchor: result.t, box: [0, 0, 50, 50]}}
        """))


def test_loader_rejects_anchor_defined_later(tmp_path):
    with pytest.raises(ScenarioError, match="result.t is not defined earlier"):
        load_scenario(write_scenario(tmp_path, """\
            - node: core.match
              params: {template: child, region: {anchor: result.t, box: [0, 0, 50, 50]}}
            - node: core.match
              as: t
              params: {template: title}
            """))


def test_loader_rejects_item_anchor_outside_each(tmp_path):
    with pytest.raises(ScenarioError, match="anchor item is only allowed inside core.each"):
        load_scenario(write_scenario(tmp_path, """\
            - node: core.match
              params: {template: child, region: {anchor: item, box: [0, 0, 50, 50]}}
            """))


def test_plain_rect_scenarios_still_load(tmp_path):
    load_scenario(write_scenario(tmp_path, """\
        - node: core.match
          params: {template: title, region: {x: 0, y: 0, w: 100, h: 100}}
        """))
