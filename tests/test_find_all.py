# PlayLikeMe - tests for core.find_all and core.grid
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import textwrap

import numpy as np
import pytest

from fixtures.toy_list import (CARD, CARD_CELLS, GRID_TITLE, HEADER, ROW_H, ROW_X, TITLE, VIEW,
                               render_cards, sample_cards)
from playlikeme.geometry import Rect
from playlikeme.imageio import write_image
from playlikeme.nodes.items import Item
from playlikeme.nodes.protocol import Verdict
from playlikeme.scenario.load import ScenarioError, load_scenario

VIEW_BOX = {"anchor": "result.t", "box": [VIEW.x - TITLE.x, VIEW.y - TITLE.y,
                                          VIEW.x - TITLE.x + VIEW.w, VIEW.y - TITLE.y + VIEW.h]}


def title(lw):
    t = lw.run("core.match", template="title")
    assert t.verdict is Verdict.TRUE
    return {"t": t}


def test_find_all_returns_every_row_in_order(list_world):
    r = list_world.run("core.find_all", title(list_world), template="row_header", region=VIEW_BOX)
    assert r.verdict is Verdict.TRUE
    ys = [it.box.y for it in r.value]
    assert ys == sorted(ys) and len(ys) == 3          # row 3's header shows only 4 px at the bottom
    assert all(isinstance(it, Item) and it.score > 0.95 for it in r.value)
    assert r.value[0].box == Rect(ROW_X, VIEW.y + 6, HEADER.w, HEADER.h)


def test_find_all_suppresses_duplicates(list_world):
    r = list_world.run("core.find_all", title(list_world), template="row_header", region=VIEW_BOX,
                       threshold=0.5)
    ys = [it.box.y for it in r.value]
    assert all(b - a >= ROW_H - 2 for a, b in zip(ys, ys[1:]))


def test_find_all_fully_inside_drops_cut_rows(list_world):
    list_world.world.offset = 50                      # row 4's header in view, the rest of row 4 cut off
    list_world.image = list_world.world.render()
    every = list_world.run("core.find_all", title(list_world), template="row_header", region=VIEW_BOX)
    assert len(every.value) == 3
    r = list_world.run("core.find_all", title(list_world), template="row_header", region=VIEW_BOX,
                       fully_inside=(0, 0, 0, 74))   # the whole row (74 px below the header) must be in view
    assert len(r.value) == 2


def test_find_all_empty_is_true_with_no_items(list_world):
    list_world.image = np.full_like(list_world.image, 90)
    list_world.image[TITLE.y:TITLE.y + TITLE.h, TITLE.x:TITLE.x + TITLE.w] = \
        list_world.world.render()[TITLE.y:TITLE.y + TITLE.h, TITLE.x:TITLE.x + TITLE.w]
    r = list_world.run("core.find_all", title(list_world), template="row_header", region=VIEW_BOX)
    assert r.verdict is Verdict.TRUE and r.value == ()


def test_find_all_unknown_region_is_unknown(list_world):
    r = list_world.run("core.find_all", {}, template="row_header", region=VIEW_BOX)
    assert r.verdict is Verdict.UNKNOWN


def test_find_all_over_max_items_is_unknown_not_cut(list_world):
    r = list_world.run("core.find_all", title(list_world), template="row_header", region=VIEW_BOX, max_items=2)
    assert r.verdict is Verdict.UNKNOWN


def test_grid_positions_follow_anchor(card_world):
    card_world.image = render_cards(sample_cards(), dx=25, dy=12)
    t = card_world.run("core.match", template="grid_title")
    cells = [(cx, cy, cx + CARD[0], cy + CARD[1]) for cx, cy in CARD_CELLS]
    g = card_world.run("core.grid", {"t": t}, anchor="result.t", cells=cells)
    assert g.verdict is Verdict.TRUE and len(g.value) == 8
    assert g.value[0].box == Rect(GRID_TITLE.x + 25 + CARD_CELLS[0][0], GRID_TITLE.y + 12 + CARD_CELLS[0][1], *CARD)


def test_grid_unknown_anchor(card_world):
    g = card_world.run("core.grid", {}, anchor="result.t", cells=[(0, 0, 10, 10)])
    assert g.verdict is Verdict.UNKNOWN


def test_find_all_cannot_identify_a_state(tmp_path):
    write_image(tmp_path / "templates" / "x.png", np.random.default_rng(0).integers(0, 255, (8, 8, 3), dtype=np.uint8))
    path = tmp_path / "s.yaml"
    path.write_text(textwrap.dedent("""
        schema_version: 1
        id: f
        name: F
        viewport: [640, 360]
        states:
          s:
            identify:
              - node: core.find_all
                params: {template: x}
        """), encoding="utf-8")
    with pytest.raises(ScenarioError, match="needs at least one condition that reads the screen"):
        load_scenario(path)
