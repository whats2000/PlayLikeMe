# PlayLikeMe - keep near misses for re-cutting, and prune evidence folders
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""When a detection scores just under its bar, its crop is the best material
for re-cutting a template after a game update. The runner keeps those crops,
and keeps the evidence folders from growing without limit."""
import re
import shutil
from collections import deque
from pathlib import Path

from playlikeme.imageio import write_image


# Only names this module and the incident writer produce are ever pruned.
_SAMPLE = re.compile(r"^[A-Za-z0-9_.-]+_\d\.\d{3}_\d{10}_\d{4,}\.png$")
_BUNDLE = re.compile(r"^[a-z0-9][a-z0-9_-]*-\d{6}-[a-z_]+(-\d+)?$")


def save_near_misses(evidence, folder: Path, near_miss: float, t_ms: int, start: int = 0,
                     last: dict | None = None, per_node_ms: int = 0) -> list[str]:
    """Save every crop whose score is below its bar by at most near_miss, at most
    one per node every per_node_ms. Returns the names of the files saved."""
    saved: list[str] = []
    last = last if last is not None else {}
    for e in evidence:
        if e.crop is None or e.score is None or e.bar is None or not e.crop.size or e.score < 0:
            continue
        if t_ms - last.get(e.node, -10 ** 12) < per_node_ms:
            continue
        if e.bar - near_miss <= e.score < e.bar:
            last[e.node] = t_ms
            name = re.sub(r"[^A-Za-z0-9_.-]", "_", e.node)
            file = f"{name}_{e.score:.3f}_{t_ms:010d}_{start + len(saved):04d}.png"
            write_image(Path(folder) / file, e.crop)
            saved.append(file)
    return saved


def _by_age(entries: list[Path]) -> list[Path]:
    """Oldest first."""
    return sorted(entries, key=lambda p: (p.stat().st_mtime_ns, p.name))


class CropFolder:
    """The near-miss crops in one folder, oldest first. The folder is listed once, at the first
    use: a run saves a crop every second or so, and listing thousands of files each time made its
    writer fall behind. Anything PlayLikeMe did not write there is never touched."""

    def __init__(self, folder: Path, batch: int = 200):
        self.folder, self.batch = Path(folder), batch   # batch: the most one save deletes
        self._names: deque[str] | None = None

    def added(self, names: list[str], keep: int) -> None:
        """`names` were just saved: keep the newest `keep` of all. Far too many (left by an
        earlier version) go a batch at a time, so that no step's record waits for all of them."""
        if self._names is None:
            new = set(names)
            self._names = deque(p.name for p in _by_age(
                [p for p in self.folder.iterdir() if _SAMPLE.match(p.name) and p.name not in new and p.is_file()]))
        self._names.extend(names)
        for _ in range(min(self.batch, len(self._names) - keep)):
            (self.folder / self._names[0]).unlink(missing_ok=True)
            self._names.popleft()


def prune_bundles(folder: Path, keep: int) -> None:
    """Keep the newest `keep` incident bundles, oldest removed first. Anything PlayLikeMe did
    not write there is never touched."""
    folder = Path(folder)
    if not folder.is_dir():
        return
    entries = _by_age([p for p in folder.iterdir()
                       if p.is_dir() and _BUNDLE.match(p.name) and (p / "incident.json").is_file()])
    for old in entries[:max(0, len(entries) - keep)]:
        shutil.rmtree(old, ignore_errors=True)
