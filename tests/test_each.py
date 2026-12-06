# PlayLikeMe - tests for core.each and core.count_true
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import textwrap

import numpy as np
import pytest

from fixtures.toy_list import TITLE, VALUE, VIEW
from playlikeme.imageio import write_image
from playlikeme.nodes.protocol import Verdict
from playlikeme.scenario.load import ScenarioError, load_scenario

VIEW_BOX = {"anchor": "result.t", "box": [VIEW.x - TITLE.x, VIEW.y - TITLE.y,
                                          VIEW.x - TITLE.x + VIEW.w, VIEW.y - TITLE.y + VIEW.h]}


def rel(r):
    return [r.x, r.y, r.x + r.w, r.y + r.h]


def rows(lw):
    t = lw.run("core.match", template="title")
    found = lw.run("core.find_all", {"t": t}, template="row_header", region=VIEW_BOX)
    return {"t": t, "rows": found}


VALUE_FIELD = {"node": "core.read_glyphs",
               "params": {"glyphs": "digits", "region": {"anchor": "item", "box": rel(VALUE)}}}


def test_each_reads_fields_per_row(list_world):
    r = list_world.run("core.each", rows(list_world), items="result.rows", fields={"value": VALUE_FIELD})
    assert r.verdict is Verdict.TRUE
    assert [it.fields["value"].value for it in r.value] == ["812", "300", "640"]


def test_each_field_unknown_is_kept_not_fatal(list_world):
    bad = {"node": "core.read_glyphs",
           "params": {"glyphs": "digits", "region": {"anchor": "item", "box": [400, 0, 460, 20]}}}
    r = list_world.run("core.each", rows(list_world), items="result.rows", fields={"value": bad})
    assert r.verdict is Verdict.TRUE
    assert all(it.fields["value"].verdict is Verdict.UNKNOWN for it in r.value)


def test_each_needs_a_confirmed_list(list_world):
    r = list_world.run("core.each", {}, items="result.rows", fields={"value": VALUE_FIELD})
    assert r.verdict is Verdict.UNKNOWN


def cmp(left, op, right):
    return {"node": "core.compare", "params": {"left": left, "op": op, "right": right}}


def test_count_true_counts_holding_checks(list_world):
    r = list_world.run("core.count_true", checks=[cmp(1, "<", 2), cmp(2, "<", 1), cmp(3, "==", 3)])
    assert (r.verdict, r.value) == (Verdict.TRUE, 2)


def test_count_true_unknown_if_any_unknown(list_world):
    r = list_world.run("core.count_true", checks=[cmp(1, "<", 2), cmp("result.none", "<", 1)])
    assert r.verdict is Verdict.UNKNOWN


BASE = """
schema_version: 1
id: e
name: E
viewport: [640, 360]
states:
  s:
    identify:
      - node: core.match
        as: t
        params: {{template: title}}
      - node: core.find_all
        as: rows
        params: {{template: row_header}}
      - node: core.each
        params:
          items: result.rows
          fields:
            f: {field}
"""


def scenario(tmp_path, field):
    rng = np.random.default_rng(0)
    for name in ("title", "row_header", "slot_empty"):
        write_image(tmp_path / "templates" / f"{name}.png", rng.integers(0, 255, (8, 8, 3), dtype=np.uint8))
    path = tmp_path / "s.yaml"
    path.write_text(textwrap.dedent(BASE).format(field=field), encoding="utf-8")
    return path


def test_loader_accepts_item_anchor_in_fields(tmp_path):
    load_scenario(scenario(tmp_path, "{node: core.match, params: {template: slot_empty, region: {anchor: item, box: [0, 0, 30, 30]}}}"))


def test_child_cannot_send_input(tmp_path):
    with pytest.raises(ScenarioError, match="fields.f: core.click .*cannot run inside"):
        load_scenario(scenario(tmp_path, "{node: core.click, params: {point: {x: 1, y: 1}}}"))


def test_loader_validates_nested_params(tmp_path):
    with pytest.raises(ScenarioError, match=r"identify\[2\]\.fields\.f: invalid params"):
        load_scenario(scenario(tmp_path, "{node: core.match, params: {template: slot_empty, threshold: high}}"))
