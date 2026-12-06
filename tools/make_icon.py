# PlayLikeMe - generate the app icon (SVG, PNG sizes, ICO)
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Generate the PlayLikeMe app icon.

    uv run --with pillow python tools/make_icon.py

Writes assets/icon/: icon.svg and icon-small.svg (the sources), PNGs at
16-1024 px, and icon.ico. The full icon is a browser window holding a play
triangle built from nodes, with a cursor clicking a node. Sizes of 32 px and
below use the small variant, which keeps only the node-built play triangle,
because the window and cursor turn to noise at that size.
"""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "assets" / "icon"
BG = "#6C63FF"
INK = "#111111"
WHITE = "#FFFFFF"
S = 1024                       # design grid
SS = 4                         # supersampling for raster output

# Geometry on the 1024 grid, shared by the SVG and the raster drawing.
RADIUS = 190
WINDOW = (130, 170, 760, 700, 56)          # x0, y0, x1, y1, corner radius
SCREEN = (166, 268, 724, 664)
DOTS = ((198, 219), (250, 219), (302, 219))
DOT_R = 16
TRI = ((290, 350), (290, 590), (520, 470))
NODE_R, HOLE_R = 40, 17
RIPPLE_OUT, RIPPLE_IN = 90, 70
CURSOR = [(0, 0), (0, 300), (74, 232), (128, 350), (182, 326), (128, 210), (226, 210)]
CURSOR_GAP = 20                            # background ring around the cursor
SMALL_TRI = ((300, 220), (300, 804), (806, 512))
# The window sits upper left and the cursor reaches lower right; this shift
# centres the pictogram horizontally; vertically it sits a little lower than
# its bounding box, because the black window carries most of the weight.
OFFSET = (57, 36)
SMALL_NODE_R, SMALL_HOLE_R = 92, 40


def cursor_points():
    tx, ty = TRI[2][0] + 6, TRI[2][1] + 6
    return [(tx + x, ty + y) for x, y in CURSOR]


def svg_full():
    x0, y0, x1, y1, r = WINDOW
    sx0, sy0, sx1, sy1 = SCREEN
    tri = " ".join(f"{x},{y}" for x, y in TRI)
    cur = " ".join(f"{x},{y}" for x, y in cursor_points())
    cx, cy = TRI[2]
    parts = [
        f'<rect width="{S}" height="{S}" rx="{RADIUS}" fill="{BG}"/>',
        f'<g transform="translate({OFFSET[0]} {OFFSET[1]})">',
        f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" rx="{r}" fill="{INK}"/>',
        f'<rect x="{sx0}" y="{sy0}" width="{sx1 - sx0}" height="{sy1 - sy0}" fill="{BG}"/>',
        *[f'<circle cx="{x}" cy="{y}" r="{DOT_R}" fill="{BG}"/>' for x, y in DOTS],
        f'<polygon points="{tri}" fill="{WHITE}"/>',
        *[f'<circle cx="{x}" cy="{y}" r="{NODE_R}" fill="{WHITE}"/>'
          f'<circle cx="{x}" cy="{y}" r="{HOLE_R}" fill="{BG}"/>' for x, y in TRI],
        f'<circle cx="{cx}" cy="{cy}" r="{(RIPPLE_OUT + RIPPLE_IN) / 2}" fill="none" '
        f'stroke="{WHITE}" stroke-width="{RIPPLE_OUT - RIPPLE_IN}"/>',
        f'<polygon points="{cur}" fill="{BG}" stroke="{BG}" '
        f'stroke-width="{CURSOR_GAP * 2}" stroke-linejoin="round"/>',
        f'<polygon points="{cur}" fill="{WHITE}"/>',
        '</g>',
    ]
    return _svg(parts)


def svg_small():
    tri = " ".join(f"{x},{y}" for x, y in SMALL_TRI)
    parts = [
        f'<rect width="{S}" height="{S}" rx="{RADIUS}" fill="{BG}"/>',
        f'<polygon points="{tri}" fill="{WHITE}"/>',
        *[f'<circle cx="{x}" cy="{y}" r="{SMALL_NODE_R}" fill="{WHITE}"/>'
          f'<circle cx="{x}" cy="{y}" r="{SMALL_HOLE_R}" fill="{BG}"/>' for x, y in SMALL_TRI],
    ]
    return _svg(parts)


def _svg(parts):
    body = "\n  ".join(parts)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {S} {S}" '
            f'width="{S}" height="{S}">\n  {body}\n</svg>\n')


def _k(v):
    return int(round(v * SS))


def _circle(d, x, y, r, fill):
    d.ellipse([_k(x - r), _k(y - r), _k(x + r), _k(y + r)], fill=fill)


def raster(small=False):
    im = Image.new("RGBA", (S * SS, S * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, S * SS - 1, S * SS - 1], radius=_k(RADIUS), fill=BG)
    if small:
        d.polygon([(_k(x), _k(y)) for x, y in SMALL_TRI], fill=WHITE)
        for x, y in SMALL_TRI:
            _circle(d, x, y, SMALL_NODE_R, WHITE)
            _circle(d, x, y, SMALL_HOLE_R, BG)
        return im.resize((S, S), Image.LANCZOS)
    # The pictogram is drawn on its own layer and pasted at OFFSET.
    bg_layer = im
    im = Image.new("RGBA", bg_layer.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    x0, y0, x1, y1, r = WINDOW
    d.rounded_rectangle([_k(x0), _k(y0), _k(x1), _k(y1)], radius=_k(r), fill=INK)
    d.rectangle([_k(v) for v in SCREEN], fill=BG)
    for x, y in DOTS:
        _circle(d, x, y, DOT_R, BG)
    d.polygon([(_k(x), _k(y)) for x, y in TRI], fill=WHITE)
    for x, y in TRI:
        _circle(d, x, y, NODE_R, WHITE)
        _circle(d, x, y, HOLE_R, BG)
    cx, cy = TRI[2]
    _circle(d, cx, cy, RIPPLE_OUT, WHITE)
    _circle(d, cx, cy, RIPPLE_IN, BG)
    _circle(d, cx, cy, NODE_R, WHITE)
    _circle(d, cx, cy, HOLE_R, BG)
    pts = [(_k(x), _k(y)) for x, y in cursor_points()]
    d.polygon(pts, fill=BG)
    d.line(pts + [pts[0]], fill=BG, width=_k(CURSOR_GAP * 2), joint="curve")
    d.polygon(pts, fill=WHITE)
    bg_layer.alpha_composite(im, (_k(OFFSET[0]), _k(OFFSET[1])))
    return bg_layer.resize((S, S), Image.LANCZOS)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "icon.svg").write_text(svg_full(), encoding="utf-8")
    (OUT / "icon-small.svg").write_text(svg_small(), encoding="utf-8")
    full, small = raster(), raster(small=True)
    images = {}
    for n in (1024, 512, 256, 128, 64, 48, 32, 16):
        images[n] = (small if n <= 32 else full).resize((n, n), Image.LANCZOS)
        images[n].save(OUT / f"icon-{n}.png")
    images[256].save(OUT / "icon.ico", sizes=[(n, n) for n in (256, 128, 64, 48, 32, 16)],
                     append_images=[images[n] for n in (128, 64, 48, 32, 16)])
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
