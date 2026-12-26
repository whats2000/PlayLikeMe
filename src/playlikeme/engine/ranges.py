# PlayLikeMe - which steps of a run still show a frame
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A step shows its own frame, else the nearest earlier step's. A step is in one of three
states: kept (the frame it shows is still on disk), cleared (that frame existed and was
deleted) or never had a frame (it comes before the run's first saved frame; a run that
saved none is that throughout)."""
from collections.abc import Container, Iterable, Mapping


def frame_ranges(lines: Iterable[Mapping], on_disk: Container[str]) -> list[list]:
    """`[first step, last step, state]` ranges covering every step, by its place in `lines`: the
    state is `True` (kept), `False` (cleared) or `None` (never had a frame)."""
    out: list[list] = []
    kept = None
    for i, ln in enumerate(lines):
        if fid := ln.get("frame"):
            kept = fid in on_disk
        if out and out[-1][2] is kept:
            out[-1][1] = i
        else:
            out.append([i, i, kept])
    return out
