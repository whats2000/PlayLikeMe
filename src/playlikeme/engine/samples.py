# PlayLikeMe - keep near misses for re-cutting, and prune evidence folders
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""When a detection scores just under its bar, its crop is the best material
for re-cutting a template after a game update. The runner keeps those crops,
and keeps the evidence folders from growing without limit."""
import re
import shutil
from pathlib import Path

from playlikeme.imageio import write_image


def save_near_misses(evidence, folder: Path, near_miss: float, t_ms: int, start: int = 0) -> int:
    """Save every crop whose score is below its bar by at most near_miss.
    Returns how many were saved."""
    saved = 0
    for e in evidence:
        if e.crop is None or e.score is None or e.bar is None or not e.crop.size:
            continue
        if e.bar - near_miss <= e.score < e.bar:
            name = re.sub(r"[^A-Za-z0-9_.-]", "_", e.node)
            write_image(Path(folder) / f"{name}_{e.score:.3f}_{t_ms:010d}_{start + saved:04d}.png", e.crop)
            saved += 1
    return saved


def prune(folder: Path, keep: int, dirs: bool = False) -> None:
    """Keep the newest `keep` files (or folders), oldest removed first."""
    folder = Path(folder)
    if not folder.is_dir():
        return
    entries = [p for p in folder.iterdir() if (p.is_dir() if dirs else p.is_file())]
    entries.sort(key=lambda p: (p.stat().st_mtime_ns, p.name))
    for old in entries[:max(0, len(entries) - keep)]:
        if dirs:
            shutil.rmtree(old, ignore_errors=True)
        else:
            old.unlink(missing_ok=True)
