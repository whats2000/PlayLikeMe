# PlayLikeMe - a toy world drawn from shapes, for engine tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A toy world drawn only from filled shapes, so fixtures are identical on
every platform and contain no game assets."""
from pathlib import Path

import cv2
import numpy as np
import yaml

from playlikeme.backends.base import BackendError, Capabilities, Health
from playlikeme.frame import Frame
from playlikeme.geometry import Point, Rect
from playlikeme.imageio import write_image

# Segments of a seven-segment digit: a b c d e f g.
_SEGMENTS = {
    "0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg",
    "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg", "9": "abcdfg",
}
INK = (235, 235, 235)


def digit_size(scale: int) -> tuple[int, int]:
    """(width, height) of one digit cell."""
    return 12 * scale, 20 * scale


def draw_digit(img: np.ndarray, ch: str, x: int, y: int, scale: int = 1, ink=INK) -> None:
    w, h = digit_size(scale)
    t = 2 * scale
    m = h // 2
    boxes = {
        "a": (x, y, x + w - 1, y + t - 1),
        "b": (x + w - t, y, x + w - 1, y + m),
        "c": (x + w - t, y + m, x + w - 1, y + h - 1),
        "d": (x, y + h - t, x + w - 1, y + h - 1),
        "e": (x, y + m, x + t - 1, y + h - 1),
        "f": (x, y, x + t - 1, y + m),
        "g": (x, y + m - t // 2, x + w - 1, y + m + t // 2 - 1),
    }
    for s in _SEGMENTS[ch]:
        x0, y0, x1, y1 = boxes[s]
        cv2.rectangle(img, (x0, y0), (x1, y1), ink, -1)


def draw_digits(img: np.ndarray, text: str, x: int, y: int, scale: int = 1, ink=INK) -> None:
    w, _ = digit_size(scale)
    for i, ch in enumerate(text):
        draw_digit(img, ch, x + i * (w + 4 * scale), y, scale, ink)


def digit_exemplar(ch: str, scale: int = 1, bg=(30, 30, 30)) -> np.ndarray:
    """One digit with a 2 * scale px background border, as a template would be cut."""
    w, h = digit_size(scale)
    pad = 2 * scale
    img = np.full((h + 2 * pad, w + 2 * pad, 3), bg, np.uint8)
    draw_digit(img, ch, pad, pad, scale)
    return img


# ---------------------------------------------------------------------------
# The toy world: menu -> list (pick a row) -> result, with an optional popup.

W, H = 640, 360
ROW_BG = (30, 30, 30)
MARKER = Rect(20, 20, 80, 40)
BUTTONS = {
    "menu": {"start": Rect(270, 260, 100, 50)},
    "list": {f"go{i}": Rect(450, 75 + 80 * i, 80, 40) for i in range(3)},
    "result": {"ok": Rect(270, 260, 100, 50)},
}
CLOSE = Rect(420, 100, 40, 40)
POPUP = Rect(170, 90, 300, 180)
_SEEDS = {"menu": 1, "list": 2, "result": 3, "blank": 4}


def _noise(seed: int) -> np.ndarray:
    return np.random.default_rng(seed).integers(70, 110, (H, W, 3), dtype=np.uint8)


def _box(img, r: Rect, colour):
    cv2.rectangle(img, (r.x, r.y), (r.x + r.w - 1, r.y + r.h - 1), colour, -1)


def _marker(img, screen: str):
    _box(img, MARKER, {"menu": (200, 90, 30), "list": (30, 140, 230), "result": (40, 210, 230)}[screen])
    if screen == "menu":
        cv2.circle(img, (40, 40), 12, (255, 255, 255), -1)
    elif screen == "list":
        _box(img, Rect(30, 28, 60, 6), (255, 255, 255))
        _box(img, Rect(30, 46, 40, 6), (255, 255, 255))
    else:
        _box(img, Rect(50, 30, 20, 20), (40, 40, 40))


def _button(img, r: Rect, kind: str):
    if kind == "start":
        _box(img, r, (60, 180, 60))
        pts = np.array([[r.x + 40, r.y + 12], [r.x + 40, r.y + 38], [r.x + 64, r.y + 25]])
        cv2.fillPoly(img, [pts], (20, 20, 20))
    elif kind == "go":
        _box(img, r, (170, 60, 150))
        _box(img, Rect(r.x + 20, r.y + 17, 30, 6), (255, 255, 255))
        pts = np.array([[r.x + 50, r.y + 10], [r.x + 50, r.y + 30], [r.x + 62, r.y + 20]])
        cv2.fillPoly(img, [pts], (255, 255, 255))
    elif kind == "ok":
        _box(img, r, (150, 150, 150))
        cv2.line(img, (r.x + 35, r.y + 25), (r.x + 47, r.y + 37), (255, 255, 255), 5)
        cv2.line(img, (r.x + 47, r.y + 37), (r.x + 68, r.y + 12), (255, 255, 255), 5)
    elif kind == "close":
        _box(img, r, (40, 40, 210))
        cv2.line(img, (r.x + 10, r.y + 10), (r.x + 29, r.y + 29), (255, 255, 255), 4)
        cv2.line(img, (r.x + 29, r.y + 10), (r.x + 10, r.y + 29), (255, 255, 255), 4)


def row_digits_rect(i: int) -> Rect:
    return Rect(90, 70 + 80 * i, 180, 60)


def render(screen: str, row_values=(12, 73, 40), popup: bool = False, cover_marker: bool = False) -> np.ndarray:
    img = _noise(_SEEDS[screen])
    if screen != "blank":
        _marker(img, screen)
    if screen == "menu":
        _button(img, BUTTONS["menu"]["start"], "start")
    elif screen == "list":
        for i, v in enumerate(row_values):
            _box(img, row_digits_rect(i), ROW_BG)
            draw_digits(img, str(v), 100, 80 + 80 * i, scale=2)
            _button(img, BUTTONS["list"][f"go{i}"], "go")
    elif screen == "result":
        _button(img, BUTTONS["result"]["ok"], "ok")
    if popup:
        _box(img, POPUP, (50, 50, 60))
        _button(img, CLOSE, "close")
        if cover_marker:
            _box(img, MARKER, (50, 50, 60))
    return img


class ToyBackend:
    """A world that reacts to clicks on its buttons."""
    name = "toy"
    capabilities = Capabilities(True, False, True, True)

    def __init__(self, clock, start: str = "menu", row_values=(12, 73, 40), popup_at_seq=None,
                 freeze_after=None, dead=(), size=None, flip_row1=None, interval_ms=100,
                 no_marker_at=None, popup_returns_to=None, sticky_popup=False, row1_from=None,
                 popup_covers_marker=False):
        self.clock, self.screen, self.row_values = clock, start, tuple(row_values)
        self.popup_at_seq, self.freeze_after = popup_at_seq, freeze_after
        self.dead, self.size, self.flip_row1 = set(dead), size, flip_row1
        self.interval_ms = interval_ms
        self.no_marker_at = no_marker_at
        self.popup_returns_to, self.sticky_popup = popup_returns_to, sticky_popup
        self.row1_from = row1_from          # (capture number, value): row 1 changes from then on
        self.popup_covers_marker = popup_covers_marker
        self.popup = False
        self.seq = -1
        self.captures = 0
        self.chosen_row = None
        self.inputs: list[tuple[str, tuple]] = []
        self.fail = False
        self._last = None

    def attach(self, target): pass
    def detach(self): pass
    def health(self): return Health(True, True, True)

    def capture(self) -> Frame:
        self.clock.advance(self.interval_ms)
        if self.fail:
            raise BackendError("toy capture failed")
        self.captures += 1
        if self.freeze_after is not None and self.captures > self.freeze_after and self._last is not None:
            return Frame(self._last, self.clock.now_ms(), self.seq)
        self.seq += 1
        if self.popup_at_seq is not None and self.seq == self.popup_at_seq:
            self.popup = True
        rows = self.row_values
        if self.flip_row1 is not None and self.captures % 2 == 0:
            rows = (rows[0], self.flip_row1, rows[2])
        if self.row1_from is not None and self.captures >= self.row1_from[0]:
            rows = (rows[0], self.row1_from[1], rows[2])
        img = render(self.screen, rows, self.popup, self.popup and self.popup_covers_marker)
        if self.no_marker_at == self.captures:
            _box(img, MARKER, (90, 90, 90))
        if self.size:
            img = cv2.resize(img, self.size)
        self._last = img
        return Frame(img, self.clock.now_ms(), self.seq)

    def click(self, p: Point, button: str = "left", plan=None) -> None:
        self.inputs.append(("click", (p, button)))
        if self.popup:
            if CLOSE.contains(p) and not self.sticky_popup:
                self.popup = False
                if self.popup_returns_to:
                    self.screen = self.popup_returns_to
            return
        for name, r in BUTTONS.get(self.screen, {}).items():
            if r.contains(p) and name not in self.dead:
                if name == "start":
                    self.screen = "list"
                elif name.startswith("go"):
                    self.chosen_row = int(name[2:])
                    self.screen = "result"
                elif name == "ok":
                    self.screen = "menu"

    def drag(self, a, b, plan=None): self.inputs.append(("drag", (a, b)))
    def wheel(self, p, dy, plan=None): self.inputs.append(("wheel", (p, dy)))
    def key(self, k, plan=None): self.inputs.append(("key", (k,)))


def _crop(img, r: Rect):
    return img[r.y:r.y + r.h, r.x:r.x + r.w]


def _pad(r: Rect, m: int) -> dict:
    return {"x": r.x - m, "y": r.y - m, "w": r.w + 2 * m, "h": r.h + 2 * m}


def toy_doc() -> dict:
    """The toy scenario as a dict, so tests can alter it before writing."""
    def match(t, region, as_=None):
        ref = {"node": "core.match", "params": {"template": t, "region": region}}
        if as_:
            ref["as"] = as_
        return ref

    def click(as_):
        return {"node": "core.click", "params": {"at": f"result.{as_}"}}

    marker_region = _pad(MARKER, 10)
    picks = []
    for i in range(3):
        picks.append({
            "id": f"pick_row_{i}",
            "conditions": [
                {"node": "core.read_glyphs", "as": "v",
                 "params": {"glyphs": "digits", "region": vars(row_digits_rect(i))}},
                {"node": "core.compare", "params": {"left": "result.v", "op": ">=", "right": 50}},
                match("go", _pad(BUTTONS["list"][f"go{i}"], 8), "go"),
            ],
            "actions": [dict(click("go"), irreversible=True)],
            "expect": {"state": "result", "timeout_ms": 2000},
        })
    return {
        "schema_version": 1, "id": "toy", "name": "Toy", "viewport": [W, H],
        "states": {
            "menu": {"identify": [match("menu_marker", marker_region)],
                     "events": [{"id": "start",
                                 "conditions": [match("start", _pad(BUTTONS["menu"]["start"], 10), "b")],
                                 "actions": [click("b")],
                                 "expect": {"state": "list", "timeout_ms": 2000}}]},
            "list": {"identify": [match("list_marker", marker_region)], "events": picks},
            "result": {"identify": [match("result_marker", marker_region)],
                       "events": [{"id": "ok",
                                   "conditions": [match("ok", _pad(BUTTONS["result"]["ok"], 10), "b")],
                                   "actions": [click("b")],
                                   "expect": {"state": "menu", "timeout_ms": 2000}}]},
        },
        "global_events": [{"id": "close_popup",
                           "conditions": [match("close", _pad(CLOSE, 10), "x")],
                           "actions": [click("x")]}],
    }


def write_toy_scenario(dir: Path, doc: dict | None = None) -> Path:
    dir = Path(dir)
    t = dir / "templates"
    menu, lst, res = render("menu"), render("list"), render("result")
    write_image(t / "menu_marker.png", _crop(menu, MARKER))
    write_image(t / "list_marker.png", _crop(lst, MARKER))
    write_image(t / "result_marker.png", _crop(res, MARKER))
    write_image(t / "start.png", _crop(menu, BUTTONS["menu"]["start"]))
    write_image(t / "go.png", _crop(lst, BUTTONS["list"]["go0"]))
    write_image(t / "ok.png", _crop(res, BUTTONS["result"]["ok"]))
    write_image(t / "close.png", _crop(render("menu", popup=True), CLOSE))
    for ch in "0123456789":
        write_image(t / "digits" / f"{ch}.png", digit_exemplar(ch, 2, bg=ROW_BG))
    path = dir / "toy.yaml"
    path.write_text(yaml.safe_dump(doc or toy_doc(), sort_keys=False), encoding="utf-8")
    return path
