# PlayLikeMe - tests for collections: core.crop, core.collect, core.clear
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import textwrap

import numpy as np
import pytest

from fixtures.toy_list import NAME, TITLE, VIEW
from playlikeme.imageio import write_image
from playlikeme.nodes.operands import resolve_operand
from playlikeme.nodes.protocol import Verdict
from playlikeme.scenario.load import ScenarioError, load_scenario

VIEW_BOX = {"anchor": "result.t", "box": [VIEW.x - TITLE.x, VIEW.y - TITLE.y,
                                          VIEW.x - TITLE.x + VIEW.w, VIEW.y - TITLE.y + VIEW.h]}
NAME_FIELD = {"node": "core.crop",
              "params": {"region": {"anchor": "item", "box": [NAME.x, NAME.y, NAME.x + NAME.w, NAME.y + NAME.h]}}}


def read_rows(lw):
    lw.image = lw.world.render()
    t = lw.run("core.match", template="title")
    rows = lw.run("core.find_all", {"t": t}, template="row_header", region=VIEW_BOX, fully_inside=(0, 0, 0, 74))
    return lw.run("core.each", {"rows": rows}, items="result.rows", fields={"name": NAME_FIELD})


def collect(lw, read):
    return lw.run("core.collect", {"read": read}, name="rows", items="result.read", dedupe_by="name")


def count(lw):
    from playlikeme.nodes.protocol import NodeContext
    from playlikeme.nodes.registry import resolve
    ctx = NodeContext(resolve("core.compare", 1).spec, None, None, lw.values, {})
    return resolve_operand("collection.rows.count", ctx)[0]


def test_crop_keeps_the_area(list_world):
    r = list_world.run("core.crop", region=VIEW)
    assert r.verdict is Verdict.TRUE and r.evidence[0].crop.shape == (VIEW.h, VIEW.w, 3)


def test_collect_counts_distinct_rows_across_scroll(list_world):
    w = list_world.world
    while True:
        collect(list_world, read_rows(list_world))
        if w.offset == w.max_offset:
            break
        w.wheel(2)
    assert count(list_world) == 10


def test_collect_half_row_scroll_counts_once(list_world):
    collect(list_world, read_rows(list_world))
    first = count(list_world)
    list_world.world.wheel(1)                   # 45 px: half a row
    collect(list_world, read_rows(list_world))
    list_world.world.wheel(-1)                  # and back
    collect(list_world, read_rows(list_world))
    assert first == 3 and count(list_world) == 3


def test_collect_unknown_dedupe_field_not_added(list_world):
    rows = read_rows(list_world)
    bad = list_world.run("core.each", {"rows": rows}, items="result.rows", fields={"name": {
        "node": "core.crop", "params": {"region": {"anchor": "item", "box": [0, 0, 2000, 10]}}}})
    r = collect(list_world, bad)
    assert r.verdict is Verdict.TRUE and count(list_world) == 0
    assert "not added" in r.evidence[-1].note


def test_clear_resets(list_world):
    collect(list_world, read_rows(list_world))
    list_world.run("core.clear", name="rows")
    assert count(list_world) == 0


def test_undeclared_collection_refused(tmp_path):
    write_image(tmp_path / "templates" / "t.png", np.random.default_rng(0).integers(0, 255, (8, 8, 3), dtype=np.uint8))
    path = tmp_path / "s.yaml"
    path.write_text(textwrap.dedent("""
        schema_version: 1
        id: c
        name: C
        viewport: [640, 360]
        states:
          s:
            identify: [{node: core.match, params: {template: t}}]
            events:
              - id: e
                conditions: [{node: core.compare, params: {left: collection.rows.count, op: ">", right: 1}}]
                actions: [{node: core.clear, params: {name: rows}}]
        """), encoding="utf-8")
    with pytest.raises(ScenarioError, match="collection rows is not declared"):
        load_scenario(path)


def test_declared_collection_loads(tmp_path):
    write_image(tmp_path / "templates" / "t.png", np.random.default_rng(0).integers(0, 255, (8, 8, 3), dtype=np.uint8))
    path = tmp_path / "s.yaml"
    path.write_text(textwrap.dedent("""
        schema_version: 1
        id: c
        name: C
        viewport: [640, 360]
        collections: [{name: rows}]
        states:
          s:
            identify: [{node: core.match, params: {template: t}}]
            events:
              - id: e
                conditions: [{node: core.compare, params: {left: collection.rows.count, op: ">", right: 1}}]
                actions: [{node: core.clear, params: {name: rows}}]
        """), encoding="utf-8")
    assert load_scenario(path).scenario.collections[0].name == "rows"
