# PlayLikeMe - a toy world drawn from shapes, for engine tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A toy world drawn only from filled shapes, so fixtures are identical on
every platform and contain no game assets."""
import cv2
import numpy as np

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
