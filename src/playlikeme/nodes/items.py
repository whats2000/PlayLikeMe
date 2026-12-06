# PlayLikeMe - items: the elements a list-reading node returns
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""An item is one instance of an element on screen (a row, a card), with the
fields read on it. A list result's value is a tuple of items."""
from dataclasses import dataclass, field

from playlikeme.geometry import Point, Rect


@dataclass(frozen=True)
class Item:
    box: Rect                                   # frame pixels
    score: float
    fields: dict = field(default_factory=dict)  # name -> Result

    def center(self) -> Point:
        return self.box.center()


ItemList = tuple[Item, ...]
