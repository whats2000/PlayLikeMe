# PlayLikeMe - a scrolling list and a card grid, drawn from shapes, for tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A toy world for perception patterns: a panel with a scrolling list of rows,
and a grid of cards with "+NN%" badges. Shapes, seven-segment digits and
OpenCV's built-in vector font only, so it renders identically everywhere."""
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np
import yaml

from fixtures.toy import digit_exemplar, draw_digits
from playlikeme.backends.base import Capabilities, Health
from playlikeme.frame import Frame
from playlikeme.geometry import Rect
from playlikeme.imageio import write_image

W, H = 640, 360
TITLE = Rect(40, 16, 120, 30)              # panel anchor
VIEW = Rect(30, 60, 470, 280)              # list viewport (frame px)
ROW_H = 90
ROW_X = 40
ICONS = ("star", "circle", "square", "triangle")
DIGIT_BG = (30, 30, 30)
# Row-relative boxes (from the row header's top-left).
HEADER = Rect(0, 0, 200, 16)
ICON = Rect(10, 24, 28, 28)
VALUE = Rect(46, 22, 108, 48)              # three scale-2 digits on DIGIT_BG
SLOTS = (Rect(160, 26, 30, 30), Rect(196, 26, 30, 30))
NAME = Rect(236, 30, 100, 20)
BUTTON = Rect(350, 24, 70, 34)
REFRESH = Rect(400, 18, 80, 30)            # frame px, beside the title


@dataclass
class Row:
    icon: str
    value: int
    slots: tuple[bool, bool]               # True = empty
    name_seed: int


@dataclass
class ListWorld:
    rows: list[Row]
    offset: int = 0                        # px scrolled
    picked: list[int] = field(default_factory=list)

    @property
    def max_offset(self) -> int:
        return max(0, len(self.rows) * ROW_H - VIEW.h + 10)

    def row_top(self, i: int) -> int:
        return VIEW.y + 6 + i * ROW_H - self.offset

    def render(self) -> np.ndarray:
        img = _noise(11)
        _title(img)
        _button(img, REFRESH, (60, 150, 60))
        # Rows are drawn on a tall layer (rows above and below the view fit on
        # it), then the view is cut out of it.
        pad = len(self.rows) * ROW_H + H
        layer = np.full((H + 2 * pad, W, 3), (55, 50, 45), np.uint8)
        for i, row in enumerate(self.rows):
            draw_row(layer, ROW_X, self.row_top(i) + pad, row)
        img[VIEW.y:VIEW.y + VIEW.h, VIEW.x:VIEW.x + VIEW.w] = \
            layer[pad + VIEW.y:pad + VIEW.y + VIEW.h, VIEW.x:VIEW.x + VIEW.w]
        return img

    def wheel(self, notches: int) -> None:
        self.offset = int(np.clip(self.offset + 45 * notches, 0, self.max_offset))

    def button_rect(self, i: int) -> Rect:
        return Rect(ROW_X + BUTTON.x, self.row_top(i) + BUTTON.y, BUTTON.w, BUTTON.h)


def _noise(seed: int) -> np.ndarray:
    return np.random.default_rng(seed).integers(70, 110, (H, W, 3), dtype=np.uint8)


def _title(img):
    r = TITLE
    cv2.rectangle(img, (r.x, r.y), (r.x + r.w - 1, r.y + r.h - 1), (150, 90, 30), -1)
    cv2.rectangle(img, (r.x + 10, r.y + 10), (r.x + 90, r.y + 18), (255, 255, 255), -1)


def _button(img, r: Rect, colour):
    cv2.rectangle(img, (r.x, r.y), (r.x + r.w - 1, r.y + r.h - 1), colour, -1)
    cv2.rectangle(img, (r.x + 12, r.y + r.h // 2 - 3), (r.x + r.w - 12, r.y + r.h // 2 + 3), (255, 255, 255), -1)


def _at(r: Rect, x: int, y: int) -> Rect:
    return Rect(x + r.x, y + r.y, r.w, r.h)


def draw_icon(img, r: Rect, kind: str):
    x, y, w, h = r.x, r.y, r.w, r.h
    cv2.rectangle(img, (x, y), (x + w - 1, y + h - 1), (40, 40, 40), -1)
    c = (x + w // 2, y + h // 2)
    if kind == "star":
        pts = []
        for k in range(10):
            rad = 12 if k % 2 == 0 else 5
            a = -np.pi / 2 + k * np.pi / 5
            pts.append((int(c[0] + rad * np.cos(a)), int(c[1] + rad * np.sin(a))))
        cv2.fillPoly(img, [np.array(pts)], (40, 220, 250))
    elif kind == "circle":
        cv2.circle(img, c, 11, (60, 180, 240), -1)
    elif kind == "square":
        cv2.rectangle(img, (x + 5, y + 5), (x + w - 6, y + h - 6), (230, 120, 60), -1)
    else:
        cv2.fillPoly(img, [np.array([(x + 4, y + h - 5), (x + w - 5, y + h - 5), (c[0], y + 4)])], (200, 80, 200))


def draw_row(img, x: int, y: int, row: Row):
    h = _at(HEADER, x, y)
    cv2.rectangle(img, (h.x, h.y), (h.x + h.w - 1, h.y + h.h - 1), (120, 70, 160), -1)
    cv2.rectangle(img, (h.x + 6, h.y + 5), (h.x + 60, h.y + 10), (255, 255, 255), -1)
    cv2.rectangle(img, (h.x + 150, h.y + 5), (h.x + 190, h.y + 10), (255, 255, 255), -1)
    draw_icon(img, _at(ICON, x, y), row.icon)
    v = _at(VALUE, x, y)
    cv2.rectangle(img, (v.x, v.y), (v.x + v.w - 1, v.y + v.h - 1), DIGIT_BG, -1)
    draw_digits(img, f"{row.value:03d}", v.x + 4, v.y + 4, scale=2)
    for s, empty in zip(SLOTS, row.slots):
        r = _at(s, x, y)
        cv2.rectangle(img, (r.x, r.y), (r.x + r.w - 1, r.y + r.h - 1), (35, 35, 35), -1)
        if empty:
            cv2.rectangle(img, (r.x + 6, r.y + 6), (r.x + r.w - 7, r.y + r.h - 7), (200, 200, 200), 1)
            cv2.line(img, (r.x + 10, r.y + r.h // 2), (r.x + r.w - 11, r.y + r.h // 2), (200, 200, 200), 1)
        else:
            cv2.circle(img, (r.x + r.w // 2, r.y + r.h // 2), 10, (90, 160, 90), -1)
    n = _at(NAME, x, y)
    rng = np.random.default_rng(1000 + row.name_seed)
    img[n.y:n.y + n.h, n.x:n.x + n.w] = rng.integers(0, 255, (n.h, n.w, 3), dtype=np.uint8)
    _button(img, _at(BUTTON, x, y), (200, 120, 40))


def sample_rows() -> list[Row]:
    """Ten rows; only row 6 qualifies (star, value >= 500, an empty slot)."""
    spec = [("circle", 812, (True, False)), ("star", 300, (True, True)), ("square", 640, (True, True)),
            ("star", 720, (False, False)), ("triangle", 905, (True, False)), ("star", 120, (True, False)),
            ("star", 650, (False, True)), ("circle", 500, (True, True)), ("star", 999, (False, False)),
            ("square", 51, (False, True))]
    return [Row(icon, value, slots, seed) for seed, (icon, value, slots) in enumerate(spec)]


def write_list_templates(dir: Path) -> None:
    world = ListWorld(sample_rows())
    img = world.render()
    top = world.row_top(0)
    crop = lambda r: img[r.y:r.y + r.h, r.x:r.x + r.w]  # noqa: E731
    write_image(dir / "title.png", crop(TITLE))
    write_image(dir / "row_header.png", crop(_at(HEADER, ROW_X, top)))
    write_image(dir / "button.png", crop(_at(BUTTON, ROW_X, top)))
    write_image(dir / "refresh.png", crop(REFRESH))
    for kind in ICONS:
        icon = np.zeros((ICON.h, ICON.w, 3), np.uint8)
        draw_icon(icon, Rect(0, 0, ICON.w, ICON.h), kind)
        write_image(dir / f"icon_{kind}.png", icon)
    write_image(dir / "slot_empty.png", crop(_at(SLOTS[0], ROW_X, world.row_top(1))))   # row 1: both empty
    write_image(dir / "slot_filled.png", crop(_at(SLOTS[1], ROW_X, world.row_top(0))))  # row 0: second filled
    for ch in "0123456789":
        write_image(dir / "digits" / f"{ch}.png", digit_exemplar(ch, 2, bg=DIGIT_BG))


# ---------------------------------------------------------------------------
# The card grid.

GRID_TITLE = Rect(40, 16, 120, 30)
CARD = (70, 70)
CARD_CELLS = [(20 + col * 90, 50 + row * 100) for row in range(2) for col in range(4)]  # relative to title
BADGE = Rect(3, 4, 64, 18)                 # card-relative
FONT = cv2.FONT_HERSHEY_PLAIN
TEXT_COLOUR = (150, 235, 240)              # pale yellow (BGR)
TAG_COLOUR = (60, 170, 40)                 # green (BGR)
BUSY_COLOUR = (40, 200, 40)


@dataclass
class Card:
    bonus: int
    busy: bool = False


def draw_badge(img, x: int, y: int, text: str):
    b = Rect(x + BADGE.x, y + BADGE.y, BADGE.w, BADGE.h)
    slant = 5
    pts = np.array([(b.x + slant, b.y), (b.x + b.w, b.y), (b.x + b.w - slant, b.y + b.h), (b.x, b.y + b.h)])
    cv2.fillPoly(img, [pts], TAG_COLOUR)
    cv2.putText(img, text, (b.x + 6, b.y + 14), FONT, 1.0, TEXT_COLOUR, 1, cv2.LINE_8)


def render_cards(cards: list[Card], dx: int = 0, dy: int = 0) -> np.ndarray:
    img = _noise(21)
    t = Rect(GRID_TITLE.x + dx, GRID_TITLE.y + dy, GRID_TITLE.w, GRID_TITLE.h)
    cv2.rectangle(img, (t.x, t.y), (t.x + t.w - 1, t.y + t.h - 1), (90, 40, 140), -1)
    cv2.circle(img, (t.x + 20, t.y + 15), 8, (255, 255, 255), -1)
    for (cx, cy), card in zip(CARD_CELLS, cards):
        x, y = t.x + cx, t.y + cy
        cv2.rectangle(img, (x, y), (x + CARD[0] - 1, y + CARD[1] - 1), (110, 100, 120), -1)
        cv2.circle(img, (x + 35, y + 45), 14, (200, 190, 210), -1)
        if card.busy:
            cv2.rectangle(img, (x + 10, y + 26), (x + 56, y + 56), BUSY_COLOUR, -1)
        draw_badge(img, x, y, f"+{card.bonus}%")
    return img


def sample_cards() -> list[Card]:
    return [Card(160), Card(155, busy=True), Card(150), Card(140),
            Card(130), Card(125), Card(120, busy=True), Card(110)]


def write_card_templates(dir: Path) -> None:
    img = render_cards(sample_cards())
    t = GRID_TITLE
    write_image(dir / "grid_title.png", img[t.y:t.y + t.h, t.x:t.x + t.w])
    for ch in "+%0123456789":
        # Exemplars are raw crops like any template (text colour on the tag),
        # so they go through the same preprocessing as the frame.
        tile = np.zeros((20, 14, 3), np.uint8)
        tile[:] = TAG_COLOUR
        cv2.putText(tile, ch, (2, 15), FONT, 1.0, TEXT_COLOUR, 1, cv2.LINE_8)
        ys, xs = np.nonzero((tile != TAG_COLOUR).any(axis=2))
        # Keep 3 px of tag either side, as a box drawn around a glyph on the frame
        # would: every row then still contains the tag the mask is clipped to.
        glyph = tile[ys.min():ys.max() + 1, max(0, xs.min() - 3):xs.max() + 4]
        write_image(dir / "badge" / f"{ch}.png", glyph)   # the stem's first character is the glyph


# ---------------------------------------------------------------------------
# A world that reacts: list -> (refresh) -> pick a row -> card grid -> pick a card -> done.

DONE = Rect(250, 150, 140, 60)


def first_rows() -> list[Row]:
    """The first three rows in view: none qualifies."""
    return sample_rows()


def refreshed_rows() -> list[Row]:
    """After a refresh, row 1 qualifies (star, 650, one empty slot)."""
    rows = sample_rows()
    rows[1] = Row("star", 650, (False, True), 21)
    return rows


def render_done() -> np.ndarray:
    img = _noise(31)
    cv2.rectangle(img, (DONE.x, DONE.y), (DONE.x + DONE.w - 1, DONE.y + DONE.h - 1), (30, 120, 30), -1)
    cv2.circle(img, (DONE.x + 30, DONE.y + 30), 14, (255, 255, 255), -1)
    return img


class ListBackend:
    name = "toy-list"
    capabilities = Capabilities(True, False, True, True)

    def __init__(self, clock, cards=None, interval_ms=100, ignore_cards=(), start="list"):
        self.clock, self.interval_ms = clock, interval_ms
        self.world = ListWorld(first_rows())
        self.cards = cards or sample_cards()
        self.screen = start
        self.ignore_cards = set(ignore_cards)   # clicks on these cards do nothing
        self.card_clicks = []
        self.refreshes = 0
        self.chosen_row = None
        self.chosen_card = None
        self.seq = -1
        self.inputs = []

    def attach(self, target): pass
    def detach(self): pass
    def health(self): return Health(True, True, True)
    def drag(self, a, b, plan=None): self.inputs.append(("drag", (a, b)))
    def key(self, k, plan=None): self.inputs.append(("key", (k,)))

    def wheel(self, p, dy, plan=None):
        self.inputs.append(("wheel", (p, dy)))
        self.world.wheel(round(dy / 120))

    def capture(self) -> Frame:
        self.clock.advance(self.interval_ms)
        self.seq += 1
        img = {"list": self.world.render, "grid": lambda: render_cards(self.cards),
               "done": render_done}[self.screen]()
        return Frame(img, self.clock.now_ms(), self.seq)

    def click(self, p, button="left", plan=None):
        self.inputs.append(("click", (p, button)))
        if self.screen == "list":
            if REFRESH.contains(p):
                self.refreshes += 1
                self.world = ListWorld(refreshed_rows())
                return
            for i in range(len(self.world.rows)):
                if self.world.button_rect(i).contains(p) and VIEW.contains(p):
                    self.chosen_row, self.screen = i, "grid"
                    return
        elif self.screen == "grid":
            for i, (cx, cy) in enumerate(CARD_CELLS[:len(self.cards)]):
                cell = Rect(GRID_TITLE.x + cx, GRID_TITLE.y + cy, *CARD)
                if cell.contains(p):
                    self.card_clicks.append(i)
                    if i not in self.ignore_cards:
                        self.chosen_card, self.screen = i, "done"
                    return


def _rel(r: Rect, pad: int = 0) -> list[int]:
    return [r.x - pad, r.y - pad, r.x + r.w + pad, r.y + r.h + pad]


GREEN = [{"a": "g", "op": ">", "b": "r", "value": 12}, {"a": "g", "op": ">", "b": "b", "value": 12}]
TEXT = [{"a": "r", "op": ">", "value": 165}, {"a": "g", "op": ">", "value": 165},
        {"a": "r", "op": ">", "b": "b", "value": 45}]
TAG = [{"a": "g", "op": ">", "b": "r", "value": 18}, {"a": "g", "op": ">", "b": "b", "value": 18},
       {"a": "g", "op": ">", "value": 55}]


def list_doc(perceive: bool = False) -> dict:
    """The scenario, built only from core nodes. With perceive, the list state reads
    its rows once per step (State.perceive) and both events use the results."""
    view = {"anchor": "result.t", "box": [VIEW.x - TITLE.x, VIEW.y - TITLE.y,
                                          VIEW.x - TITLE.x + VIEW.w, VIEW.y - TITLE.y + VIEW.h]}

    def slot(i):
        return {"node": "core.classify", "params": {"classes": {"empty": "slot_empty", "filled": "slot_filled"},
                                                    "region": {"anchor": "item", "box": _rel(SLOTS[i], 2)}}}
    rows = [
        {"node": "core.match", "as": "t", "params": {"template": "title", "near_last": 40}},
        {"node": "core.find_all", "as": "rows", "params": {"template": "row_header", "region": view,
                                                           "fully_inside": [0, 0, 0, 74]}},
        {"node": "core.each", "as": "read", "params": {"items": "result.rows", "fields": {
            "icon": {"node": "core.classify", "params": {"classes": {k: f"icon_{k}" for k in ICONS},
                                                         "region": {"anchor": "item", "box": _rel(ICON, 3)}}},
            "value": {"node": "core.read_glyphs", "params": {"glyphs": "digits",
                                                             "region": {"anchor": "item", "box": _rel(VALUE)}}},
            "empty": {"node": "core.count_true", "params": {"checks": [slot(0), slot(1)], "equals": "empty"}},
            "button": {"node": "core.match", "params": {"template": "button",
                                                        "region": {"anchor": "item", "box": _rel(BUTTON, 4)}}}}}},
        {"node": "core.pick", "as": "choice", "params": {"items": "result.read", "target": "button", "where": [
            {"field": "icon", "equals": "star"}, {"field": "value", "op": ">=", "value": 500},
            {"field": "empty", "op": ">=", "value": 1}]}},
    ]
    badge = _rel(BADGE)
    cards = [
        {"node": "core.match", "as": "g", "params": {"template": "grid_title"}},
        {"node": "core.grid", "as": "cells", "params": {"anchor": "result.g", "cells": [
            [cx, cy, cx + CARD[0], cy + CARD[1]] for cx, cy in CARD_CELLS]}},
        {"node": "core.each", "as": "read", "params": {"items": "result.cells", "fields": {
            "mask": {"node": "core.preprocess", "params": {"region": {"anchor": "item", "box": badge}, "ops": [
                {"op": "rule_mask", "rule": TEXT}, {"op": "mask_within", "rule": TAG, "min_row_pixels": 5}]}},
            "bonus": {"node": "core.read_glyphs", "params": {
                "glyphs": "badge", "source": "result.mask", "metric": "jaccard", "threshold": 0.6,
                "min_margin": 0.025, "pattern": r"\+(\d+)%", "region": {"x": 0, "y": 0, "w": BADGE.w, "h": BADGE.h}}},
            "busy": {"node": "core.color_fraction", "params": {
                "rule": GREEN, "region": {"anchor": "item", "box": [10, 24, 56, 56]}}}}}},
        {"node": "core.pick", "as": "card", "params": {
            "items": "result.read", "rank_by": "bonus", "monotonic": "desc", "refuse_when_unknown_below": 160,
            "where": [{"field": "busy", "op": "<", "value": 0.25}]}},
    ]
    click = lambda at: {"node": "core.click", "irreversible": True, "params": {"at": at}}  # noqa: E731
    doc = {
        "schema_version": 1, "id": "toy-list", "name": "Toy list", "viewport": [W, H],
        "collections": [{"name": "rows"}],
        "states": {
            "list": {"identify": [{"node": "core.match", "params": {"template": "title"}}], "events": [
                {"id": "pick_row", "conditions": rows + [
                    {"node": "core.verdict_is", "params": {"result": "result.choice", "verdict": "true"}}],
                 "actions": [click("result.choice")],
                 "expect": {"state": "grid", "timeout_ms": 2000}},
                {"id": "refresh", "conditions": rows + [
                    {"node": "core.verdict_is", "params": {"result": "result.choice", "verdict": "false"}},
                    {"node": "core.unchanged", "params": {"region": view}},
                    {"node": "core.match", "as": "r", "params": {"template": "refresh"}}],
                 "actions": [click("result.r")], "expect": {"state": "list", "timeout_ms": 2000}}]},
            "grid": {"identify": [{"node": "core.match", "params": {"template": "grid_title"}}], "events": [
                {"id": "pick_card", "conditions": cards + [
                    {"node": "core.verdict_is", "params": {"result": "result.card", "verdict": "true"}}],
                 "actions": [click("result.card")],
                 "expect": {"state": "done", "timeout_ms": 2000}}]},
            "done": {"identify": [{"node": "core.match", "params": {"template": "done"}}]},
        },
    }
    if perceive:
        state = doc["states"]["list"]
        state["perceive"] = rows
        for event in state["events"]:
            event["conditions"] = [c for c in event["conditions"] if c not in rows]
    return doc


def write_list_scenario(dir: Path, doc: dict | None = None) -> Path:
    t = Path(dir) / "templates"
    write_list_templates(t)
    write_card_templates(t)
    done = render_done()
    write_image(t / "done.png", done[DONE.y:DONE.y + DONE.h, DONE.x:DONE.x + DONE.w])
    path = Path(dir) / "toy-list.yaml"
    path.write_text(yaml.safe_dump(doc or list_doc(), sort_keys=False), encoding="utf-8")
    return path
