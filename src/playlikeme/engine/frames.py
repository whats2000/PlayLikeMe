# PlayLikeMe - frame store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Step frames kept on disk by content id, within a byte budget."""
import hashlib
from pathlib import Path

import cv2
import numpy as np

from playlikeme.frame import Frame
from playlikeme.imageio import read_image


class FrameStore:
    def __init__(self, dir: Path, max_bytes: int = 200_000_000,
                 keep_recent: int = 50):
        self.dir = Path(dir)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.max_bytes = max_bytes
        self.keep_recent = keep_recent
        # Oldest first. Files from an earlier session have no recorded order,
        # so they start in mtime order and this session's puts follow them.
        existing = sorted(self.dir.glob("*.png"), key=lambda p: p.stat().st_mtime)
        self._order: list[str] = [p.stem for p in existing]

    def put(self, frame: Frame) -> str:
        ok, buf = cv2.imencode(".png", frame.image)
        if not ok:
            raise ValueError("could not encode frame")
        data = buf.tobytes()
        fid = hashlib.sha1(data).hexdigest()[:16]
        target = self.dir / f"{fid}.png"
        if not target.is_file():
            target.write_bytes(data)
        if fid in self._order:
            self._order.remove(fid)
        self._order.append(fid)
        self._prune()
        return fid

    def path(self, id: str) -> Path | None:
        p = self.dir / f"{id}.png"
        return p if p.is_file() else None

    def get(self, id: str) -> np.ndarray | None:
        p = self.path(id)
        return read_image(p) if p is not None else None

    def _prune(self) -> None:
        sizes = {p.stem: p.stat().st_size for p in self.dir.glob("*.png")}
        total = sum(sizes.values())
        protected = set(self._order[-self.keep_recent:]) if self.keep_recent > 0 else set()
        for fid in list(self._order):
            if total <= self.max_bytes:
                break
            if fid in protected:
                continue
            total -= sizes.get(fid, 0)
            (self.dir / f"{fid}.png").unlink(missing_ok=True)
            self._order.remove(fid)
