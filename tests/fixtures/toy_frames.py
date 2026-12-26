# PlayLikeMe - toy frames
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Frame folders drawn from the toy world, for replays."""
from fixtures.toy import render
from playlikeme.imageio import write_image


def frames(tmp_path, n, name="frames", screens=("menu", "list", "result")):
    d = tmp_path / name
    for i in range(n):
        write_image(d / f"{i:04d}.png", render(screens[i % len(screens)]))
    return d
