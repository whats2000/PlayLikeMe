# PlayLikeMe - a backend that replays recorded frames
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Replays a fixed list of frames and records the input it is sent."""
from collections.abc import Sequence

import numpy as np

from playlikeme.backends.base import Capabilities, Health
from playlikeme.clock import FakeClock
from playlikeme.frame import Frame
from playlikeme.geometry import Point


class ReplayBackend:
    name = "replay"
    recording = True        # nobody plays beside it (Runner._beside_user)
    capabilities = Capabilities(background_input=True, needs_focus=False,
                                survives_minimise=True, parallel_safe=True)

    def __init__(self, frames: Sequence[np.ndarray], clock: FakeClock, interval_ms: int = 100):
        if len(frames) == 0:
            raise ValueError("no frames to replay")
        self._frames = frames  # not copied: a lazy sequence stays lazy
        self._clock = clock
        self._interval = interval_ms
        self._next = 0
        self.inputs: list[tuple[str, tuple]] = []
        self.plans: list = []

    def attach(self, target: str) -> None:
        pass

    def detach(self) -> None:
        pass

    def capture(self) -> Frame:
        self._clock.advance(self._interval)
        seq = min(self._next, len(self._frames) - 1)
        self._next += 1
        return Frame(self._frames[seq], self._clock.now_ms(), seq)

    def click(self, p: Point, button: str = "left", plan=None) -> None:
        self.inputs.append(("click", (p, button)))
        self.plans.append(plan)

    def drag(self, a: Point, b: Point, plan=None) -> None:
        self.inputs.append(("drag", (a, b)))
        self.plans.append(plan)

    def wheel(self, p: Point, dy: int, plan=None) -> None:
        self.inputs.append(("wheel", (p, dy)))
        self.plans.append(plan)

    def key(self, k: str, plan=None) -> None:
        self.inputs.append(("key", (k,)))
        self.plans.append(plan)

    def health(self) -> Health:
        return Health(alive=True, visible=True, rendering=True)
