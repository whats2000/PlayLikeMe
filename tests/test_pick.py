# PlayLikeMe - tests for core.pick
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import textwrap

import cv2
import pytest
import numpy as np

from fixtures.toy_list import (BADGE, BUTTON, CARD, CARD_CELLS, ICON, ICONS, SLOTS, TITLE, VALUE, VIEW, Card,
                               render_cards)
from playlikeme.imageio import write_image
from playlikeme.nodes.protocol import Verdict
from playlikeme.scenario.load import load_scenario
from test_colour import GREEN_RULE, TAG_RULE, TEXT_RULE

VIEW_BOX = {"anchor": "result.t", "box": [VIEW.x - TITLE.x, VIEW.y - TITLE.y,
                                          VIEW.x - TITLE.x + VIEW.w, VIEW.y - TITLE.y + VIEW.h]}


def rel(r, pad=0):
    return [r.x - pad, r.y - pad, r.x + r.w + pad, r.y + r.h + pad]


def slot(i):
    return {"node": "core.classify", "params": {"classes": {"empty": "slot_empty", "filled": "slot_filled"},
                                                "region": {"anchor": "item", "box": rel(SLOTS[i], 2)}}}


ROW_FIELDS = {
    "icon": {"node": "core.classify", "params": {"classes": {k: f"icon_{k}" for k in ICONS},
                                                 "region": {"anchor": "item", "box": rel(ICON, 3)}}},
    "value": {"node": "core.read_glyphs", "params": {"glyphs": "digits", "region": {"anchor": "item", "box": rel(VALUE)}}},
    "empty": {"node": "core.count_true", "params": {"checks": [slot(0), slot(1)], "equals": "empty"}},
    "button": {"node": "core.match", "params": {"template": "button", "region": {"anchor": "item", "box": rel(BUTTON, 4)}}},
}


def read_rows(lw):
    lw.image = lw.world.render()
    t = lw.run("core.match", template="title")
    rows = lw.run("core.find_all", {"t": t}, template="row_header", region=VIEW_BOX, fully_inside=(0, 0, 0, 74))
    return lw.run("core.each", {"rows": rows}, items="result.rows", fields=ROW_FIELDS)


def test_pick_first_row_meeting_rules(list_world):
    list_world.world.offset = 450                       # rows 5, 6, 7 in view
    read = read_rows(list_world)
    r = list_world.run("core.pick", {"read": read}, items="result.read", target="button", where=[
        {"field": "icon", "equals": "star"}, {"field": "value", "op": ">=", "value": 500},
        {"field": "empty", "op": ">=", "value": 1}])
    assert r.verdict is Verdict.TRUE
    b = list_world.world.button_rect(6)
    assert r.position == b.center()


def test_pick_target_field_position(list_world):
    list_world.world.offset = 450
    r = list_world.run("core.pick", {"read": read_rows(list_world)}, items="result.read", target="button",
                       where=[{"field": "icon", "equals": "circle"}])
    assert r.position == list_world.world.button_rect(7).center()


# --- cards ------------------------------------------------------------------

def card_fields():
    badge = [BADGE.x, BADGE.y, BADGE.x + BADGE.w, BADGE.y + BADGE.h]
    return {
        "mask": {"node": "core.preprocess", "params": {"region": {"anchor": "item", "box": badge}, "ops": [
            {"op": "rule_mask", "rule": TEXT_RULE}, {"op": "mask_within", "rule": TAG_RULE, "min_row_pixels": 5}]}},
        "bonus": {"node": "core.read_glyphs", "params": {
            "glyphs": "badge", "source": "result.mask", "metric": "jaccard", "threshold": 0.6, "min_margin": 0.025,
            "pattern": r"\+(\d+)%", "region": {"x": 0, "y": 0, "w": BADGE.w, "h": BADGE.h}}},
        "busy": {"node": "core.color_fraction", "params": {"rule": GREEN_RULE,
                                                           "region": {"anchor": "item", "box": [10, 24, 56, 56]}}},
    }


def read_cards(cw, cards, scribble=()):
    img = render_cards(cards)
    for i in scribble:                                   # make a badge unreadable
        cx, cy = CARD_CELLS[i]
        x, y = TITLE.x + cx + BADGE.x, TITLE.y + cy + BADGE.y
        cv2.rectangle(img, (x + 8, y + 3), (x + 40, y + 15), (240, 235, 150), -1)
    cw.image = img
    t = cw.run("core.match", template="grid_title")
    cells = [(cx, cy, cx + CARD[0], cy + CARD[1]) for cx, cy in CARD_CELLS[:len(cards)]]
    grid = cw.run("core.grid", {"t": t}, anchor="result.t", cells=cells)
    return cw.run("core.each", {"grid": grid}, items="result.grid", fields=card_fields())


def best(cw, read, **kw):
    kw.setdefault("where", [{"field": "busy", "op": "<", "value": 0.25}])
    return cw.run("core.pick", {"read": read}, items="result.read", rank_by="bonus", **kw)


def free_cards():
    return [Card(160), Card(155, busy=True), Card(150), Card(140), Card(130), Card(125), Card(120, busy=True), Card(110)]


def test_card_fields_read(card_world):
    read = read_cards(card_world, free_cards())
    assert [it.fields["bonus"].value for it in read.value] == ["160", "155", "150", "140", "130", "125", "120", "110"]


def test_pick_best_by_rank(card_world):
    r = best(card_world, read_cards(card_world, free_cards()))
    assert r.verdict is Verdict.TRUE and r.value.fields["bonus"].value == "160"


def test_pick_skips_busy(card_world):
    cards = [Card(150), Card(160, busy=True)]
    r = best(card_world, read_cards(card_world, cards))
    assert r.value.fields["bonus"].value == "150"


def test_pick_tie_earlier_wins(card_world):
    read = read_cards(card_world, [Card(130), Card(150), Card(150), Card(120)])
    r = best(card_world, read)
    assert r.value.box == read.value[1].box


def test_pick_all_unknown_is_unknown(card_world):
    read = read_cards(card_world, [Card(130), Card(150)], scribble=(0, 1))
    assert best(card_world, read).verdict is Verdict.UNKNOWN


def test_pick_none_qualifies_is_false(card_world):
    read = read_cards(card_world, free_cards())
    r = best(card_world, read, where=[{"field": "bonus", "op": ">=", "value": 999}])
    assert r.verdict is Verdict.FALSE


def test_pick_refuses_below_while_unread(card_world):
    read = read_cards(card_world, free_cards(), scribble=(0,))
    r = best(card_world, read, refuse_when_unknown_below=160)
    assert r.verdict is Verdict.UNKNOWN and "might be better" in r.evidence[-1].note
    assert best(card_world, read).value.fields["bonus"].value == "150"     # without the guard


def test_pick_monotonic_marks_outlier_unknown(card_world):
    read = read_cards(card_world, [Card(140), Card(150), Card(130)])        # 150 after 140 breaks desc order
    r = best(card_world, read, monotonic="desc")
    assert r.value.fields["bonus"].value == "140"


def test_loader_field_can_use_earlier_field(tmp_path):
    for name in ("grid_title",):
        write_image(tmp_path / "templates" / f"{name}.png", np.random.default_rng(0).integers(0, 255, (8, 8, 3), dtype=np.uint8))
    write_image(tmp_path / "templates" / "badge" / "1.png", np.random.default_rng(1).integers(0, 255, (8, 6, 3), dtype=np.uint8))
    path = tmp_path / "s.yaml"
    path.write_text(textwrap.dedent("""
        schema_version: 1
        id: p
        name: P
        viewport: [640, 360]
        states:
          s:
            identify:
              - {node: core.match, as: t, params: {template: grid_title}}
              - {node: core.grid, as: g, params: {anchor: result.t, cells: [[0, 0, 70, 70]]}}
              - node: core.each
                params:
                  items: result.g
                  fields:
                    mask: {node: core.preprocess, params: {region: {anchor: item, box: [0, 0, 60, 20]}, ops: [{op: grayscale}]}}
                    text: {node: core.read_glyphs, params: {glyphs: badge, source: result.mask, region: {x: 0, y: 0, w: 60, h: 20}}}
        """), encoding="utf-8")
    load_scenario(path)


def item_with(**fields):
    from playlikeme.geometry import Rect
    from playlikeme.nodes.items import Item
    from playlikeme.nodes.protocol import Result
    out = {}
    for k, v in fields.items():
        out[k] = Result(Verdict.UNKNOWN) if v is None else Result(Verdict.TRUE, value=v)
    return Item(Rect(0, 0, 1, 1), 1.0, out)


def pick_on(items, **params):
    from conftest import DictValues
    from playlikeme.nodes.protocol import NodeContext, Result
    from playlikeme.nodes.registry import resolve
    cls = resolve("core.pick", 1)
    ctx = NodeContext(cls.spec, None, None, DictValues(), {"l": Result(Verdict.TRUE, value=tuple(items))})
    return cls().run(ctx, cls.spec.params(items="result.l", **params))


def test_a_failed_clause_disqualifies_even_when_another_is_unread():
    rows = [item_with(icon="coin", digit=None), item_with(icon="star", digit="3")]
    r = pick_on(rows, where=[{"field": "icon", "equals": "star"}, {"field": "digit", "equals": "6"}])
    assert r.verdict is Verdict.FALSE                 # row 0 fails on its icon; row 1 on its digit


def test_guard_counts_only_the_labelled_items():
    """guard_by names the field that holds an item's label; here it is `slot`."""
    cards = [item_with(slot="top0", bonus=None), item_with(slot="low0", bonus=None),
             item_with(slot="low1", bonus=150)]
    guard = dict(rank_by="bonus", refuse_when_unknown_below=160, guard_labels=["top0"], guard_by="slot")
    assert pick_on(cards, **guard).verdict is Verdict.UNKNOWN   # the unread top card might be better
    cards[0] = item_with(slot="top0", bonus=140)
    r = pick_on(cards, **guard)
    assert r.verdict is Verdict.TRUE and r.value.fields["bonus"].value == 150   # unread low0 does not block


def test_guard_counts_an_item_whose_label_is_unread():
    """An item whose label was not read might be a guarded one: it is not
    decided to be unguarded from a missing reading."""
    cards = [item_with(slot=None, bonus=None), item_with(slot="low1", bonus=150)]
    r = pick_on(cards, rank_by="bonus", refuse_when_unknown_below=160, guard_labels=["top0"], guard_by="slot")
    assert r.verdict is Verdict.UNKNOWN


def test_guard_labels_need_the_guard_and_the_field_they_are_read_from():
    from pydantic import ValidationError
    from playlikeme.nodes.registry import resolve
    params = resolve("core.pick", 1).spec.params
    with pytest.raises(ValidationError, match="guard_labels needs refuse_when_unknown_below"):
        params(items="result.l", rank_by="bonus", guard_labels=["top0"], guard_by="slot")
    with pytest.raises(ValidationError, match="guard_labels and guard_by go together"):
        params(items="result.l", rank_by="bonus", refuse_when_unknown_below=1, guard_labels=["top0"])
    with pytest.raises(ValidationError, match="guard_labels and guard_by go together"):
        params(items="result.l", rank_by="bonus", refuse_when_unknown_below=1, guard_by="slot")
    p = params(items="result.l", rank_by="bonus", refuse_when_unknown_below=1,
               guard_labels=["top0"], guard_by="slot")
    assert "slot" in p.fields_used() and "label" not in p.fields_used()
