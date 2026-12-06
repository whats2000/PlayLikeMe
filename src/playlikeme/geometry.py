# PlayLikeMe - points and rectangles in frame pixels
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Points and rectangles, in frame pixels."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Point:
    x: int
    y: int


@dataclass(frozen=True)
class Rect:
    x: int
    y: int
    w: int
    h: int

    def center(self) -> Point:
        return Point(self.x + self.w // 2, self.y + self.h // 2)

    def inside(self, w: int, h: int) -> bool:
        """True if the whole rectangle lies within a w x h frame."""
        return (self.x >= 0 and self.y >= 0 and self.w > 0 and self.h > 0
                and self.x + self.w <= w and self.y + self.h <= h)

    def contains(self, p: Point) -> bool:
        return self.x <= p.x < self.x + self.w and self.y <= p.y < self.y + self.h
