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


# Only names this module and the incident writer produce are ever pruned.
_SAMPLE = re.compile(r"^[A-Za-z0-9_.-]+_\d\.\d{3}_\d{10}_\d{4}\.png$")
_BUNDLE = re.compile(r"^[a-z0-9][a-z0-9_-]*-\d{6}-[a-z_]+(-\d+)?$")


def save_near_misses(evidence, folder: Path, near_miss: float, t_ms: int, start: int = 0,
                     last: dict | None = None, per_node_ms: int = 0) -> int:
    """Save every crop whose score is below its bar by at most near_miss, at most
    one per node every per_node_ms. Returns how many were saved."""
    saved = 0
    last = last if last is not None else {}
    for e in evidence:
        if e.crop is None or e.score is None or e.bar is None or not e.crop.size or e.score < 0:
            continue
        if t_ms - last.get(e.node, -10 ** 12) < per_node_ms:
            continue
        if e.bar - near_miss <= e.score < e.bar:
            last[e.node] = t_ms
            name = re.sub(r"[^A-Za-z0-9_.-]", "_", e.node)
            write_image(Path(folder) / f"{name}_{e.score:.3f}_{t_ms:010d}_{start + saved:04d}.png", e.crop)
            saved += 1
    return saved


def prune(folder: Path, keep: int, dirs: bool = False) -> None:
    """Keep the newest `keep` near-miss samples (or incident bundles), oldest
    removed first. Anything PlayLikeMe did not write there is never touched."""
    folder = Path(folder)
    if not folder.is_dir():
        return
    if dirs:
        entries = [p for p in folder.iterdir()
                   if p.is_dir() and _BUNDLE.match(p.name) and (p / "incident.json").is_file()]
    else:
        entries = [p for p in folder.iterdir() if p.is_file() and _SAMPLE.match(p.name)]
    entries.sort(key=lambda p: (p.stat().st_mtime_ns, p.name))
    for old in entries[:max(0, len(entries) - keep)]:
        if dirs:
            shutil.rmtree(old, ignore_errors=True)
        else:
            old.unlink(missing_ok=True)
