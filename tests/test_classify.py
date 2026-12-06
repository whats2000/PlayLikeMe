# PlayLikeMe - tests for core.classify
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import shutil

from fixtures.toy_list import ICON, ICONS, ROW_X, SLOTS, TITLE, VALUE, VIEW
from playlikeme.geometry import Rect
from playlikeme.nodes.protocol import Verdict

VIEW_BOX = {"anchor": "result.t", "box": [VIEW.x - TITLE.x, VIEW.y - TITLE.y,
                                          VIEW.x - TITLE.x + VIEW.w, VIEW.y - TITLE.y + VIEW.h]}
ICON_CLASSES = {kind: f"icon_{kind}" for kind in ICONS}


def rel(r, pad=0):
    return [r.x - pad, r.y - pad, r.x + r.w + pad, r.y + r.h + pad]


def rows(lw):
    t = lw.run("core.match", template="title")
    return {"t": t, "rows": lw.run("core.find_all", {"t": t}, template="row_header", region=VIEW_BOX)}


def icon_region(lw, row):
    top = lw.world.row_top(row)
    return Rect(ROW_X + ICON.x - 3, top + ICON.y - 3, ICON.w + 6, ICON.h + 6)


def test_classify_picks_the_icon(list_world):
    r = list_world.run("core.classify", region=icon_region(list_world, 1), classes=ICON_CLASSES)
    assert (r.verdict, r.value) == (Verdict.TRUE, "star")
    assert r.confidence > 0.95
    assert "margin" in r.evidence[0].note


def test_classify_close_runner_up_is_unknown(list_world):
    shutil.copy(list_world.dir / "icon_star.png", list_world.dir / "icon_twin.png")
    r = list_world.run("core.classify", region=icon_region(list_world, 1),
                       classes={"star": "icon_star", "twin": "icon_twin"})
    assert r.verdict is Verdict.UNKNOWN


def test_classify_below_threshold_is_unknown(list_world):
    r = list_world.run("core.classify", region=Rect(560, 300, 60, 50), classes=ICON_CLASSES)
    assert r.verdict is Verdict.UNKNOWN


def test_classify_digit_against_rivals(list_world):
    top = list_world.world.row_top(2)                     # value 640
    first = Rect(ROW_X + VALUE.x, top + VALUE.y, 34, VALUE.h)
    r = list_world.run("core.classify", region=first,
                       classes={d: f"digits/{d}" for d in "2356"})
    assert (r.verdict, r.value) == (Verdict.TRUE, "6")


def test_classify_with_anchor_item(list_world):
    r = list_world.run("core.each", rows(list_world), items="result.rows", fields={
        "icon": {"node": "core.classify",
                 "params": {"classes": ICON_CLASSES, "region": {"anchor": "item", "box": rel(ICON, 3)}}}})
    assert [it.fields["icon"].value for it in r.value] == ["circle", "star", "square"]


def slot(i):
    return {"node": "core.classify",
            "params": {"classes": {"empty": "slot_empty", "filled": "slot_filled"},
                       "region": {"anchor": "item", "box": rel(SLOTS[i], 2)}}}


def test_count_empty_slots_positively(list_world):
    r = list_world.run("core.each", rows(list_world), items="result.rows", fields={
        "empty": {"node": "core.count_true", "params": {"checks": [slot(0), slot(1)], "equals": "empty"}}})
    assert [it.fields["empty"].value for it in r.value] == [1, 2, 2]
