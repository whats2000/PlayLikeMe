# PlayLikeMe - humanised input: pointer paths, timings and delays
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Pure planning functions for humanised input. They take the scenario's
Humanize settings and a seeded random generator, so plans are reproducible.

The default path is straight (real pointer paths measured straight, not bowed)
with a Beta(2.2, 2.96) velocity profile; the duration grows with the log of the
distance and varies by a lognormal factor."""
import math
from dataclasses import dataclass, field

import numpy as np

from playlikeme.geometry import Point
from playlikeme.scenario.schema import Humanize

_GRID = np.linspace(0.0, 1.0, 1001)
_PDF = _GRID ** 1.2 * (1 - _GRID) ** 1.96        # Beta(2.2, 2.96)
_CDF = np.cumsum(_PDF)
_CDF = (_CDF - _CDF[0]) / (_CDF[-1] - _CDF[0])


@dataclass(frozen=True)
class GesturePlan:
    path: list = field(default_factory=list)   # [(Point, ms from the start)]
    dwell_ms: int = 0
    hold_ms: int = 0
    gaps_ms: list = field(default_factory=list)   # between wheel notches


def _uniform(rng, lo_hi) -> int:
    lo, hi = lo_hi
    return int(round(rng.uniform(lo, hi)))


def plan_path(a: Point, b: Point, h: Humanize, rng) -> list[tuple[Point, int]]:
    """Points from near a to exactly b, with millisecond offsets from the start."""
    dx, dy = b.x - a.x, b.y - a.y
    d = math.hypot(dx, dy)
    if d < 1:
        return [(b, 0)]
    lo, hi = h.move_ms
    base = (-14 + 49 * math.log2(d + 1)) if h.move_log_scale else (lo + hi) / 2
    duration = min(hi, max(lo, base * rng.lognormvariate(-0.186, 0.44)))
    side = rng.choice((-1, 1))
    nx, ny = -dy / d, dx / d
    out, t = [], 0.0
    while True:
        t += rng.uniform(*h.step_ms)
        if t >= duration:
            break
        progress = float(np.interp(t / duration, _GRID, _CDF))
        x, y = a.x + dx * progress, a.y + dy * progress
        if h.path == "bow":
            off = side * h.bow * d * math.sin(math.pi * progress)
            x, y = x + nx * off, y + ny * off
        out.append((Point(round(x), round(y)), int(t)))
    end = int(round(duration))
    if h.overshoot_chance and d > 90 and rng.random() < h.overshoot_chance:
        over = rng.uniform(*h.overshoot_px)
        out.append((Point(round(b.x + dx / d * over), round(b.y + dy / d * over)), end))
        end += _uniform(rng, (30, 60))
    out.append((b, end))
    return out


def click_timing(h: Humanize, rng) -> tuple[int, int]:
    return _uniform(rng, h.dwell_ms), hold_time(h, rng)


def hold_time(h: Humanize, rng) -> int:
    """How long a button or a key stays down."""
    return _uniform(rng, h.hold_ms)


def delay(range_ms, h: Humanize, rng) -> int:
    lo, hi = range_ms
    if hi <= 0:
        return 0
    ms = _uniform(rng, (lo, hi))
    if h.extra_pause_chance and rng.random() < h.extra_pause_chance:
        ms += _uniform(rng, h.extra_pause_ms)
    return ms


def jitter(radius: int, h: Humanize | None, rng) -> tuple[int, int]:
    """A centre-biased offset within radius."""
    if radius <= 0:
        return 0, 0
    bias = h.jitter_center_bias if h else 0.7
    r = radius * math.sqrt(rng.random()) * bias
    angle = rng.uniform(0, 2 * math.pi)
    return round(r * math.cos(angle)), round(r * math.sin(angle))
