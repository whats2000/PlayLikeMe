# PlayLikeMe - the interface every game backend implements
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The backend interface: everything game-facing goes through it."""
from dataclasses import dataclass
from typing import Protocol

from playlikeme.frame import Frame
from playlikeme.geometry import Point


@dataclass(frozen=True)
class Capabilities:
    background_input: bool
    needs_focus: bool
    survives_minimise: bool
    parallel_safe: bool


@dataclass(frozen=True)
class Health:
    alive: bool
    visible: bool
    rendering: bool


class BackendError(Exception):
    """The backend could not capture or send input."""
    gone = False    # the game itself is gone (its tab or browser was closed): it will not come back by itself


class Backend(Protocol):
    name: str
    capabilities: Capabilities

    def attach(self, target: str) -> None: ...
    def detach(self) -> None: ...
    def capture(self) -> Frame: ...
    def click(self, p: Point, button: str = "left", plan=None) -> None: ...  # plan: GesturePlan
    def drag(self, a: Point, b: Point, plan=None) -> None: ...
    def wheel(self, p: Point, dy: int, plan=None) -> None: ...   # dy: 120 per notch, + is down
    def key(self, k: str, plan=None) -> None: ...             # plan: only its hold_ms
    def health(self) -> Health: ...
