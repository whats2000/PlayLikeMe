# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Marks: the boxes the author marked on a frame, "should match" or "a look-alike", each kept
with a copy of its frame in `scenarios/<s>/.plm/marks/<template>/`. Every draft is checked
against them (authoring/verify.py)."""
import hashlib
import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import cv2
import numpy as np

from playlikeme.imageio import write_image
from playlikeme.store.git import StoreError

LABELS = ("should_match", "look_alike")


class FrameGone(StoreError):
    pass


@dataclass(frozen=True)
class Mark:
    frame: str
    box: tuple[int, int, int, int]  # x, y, w, h in frame pixels
    label: Literal["should_match", "look_alike"]
    template: str


@dataclass(frozen=True)
class KeptMark:
    id: str  # "<frame id>-<i>"
    frame_file: Path
    crop_file: Path
    label: str
    box: tuple[int, int, int, int]
    source: Literal["auto", "author", "agent"]
    added: str
    origin: str  # the frame ref


class MarkSet:
    """The marks of one template: <dir>/<frame id>.png, crops/<frame id>-<i>.png, labels.json."""

    def __init__(self, dir: Path):
        self.dir = Path(dir)

    @property
    def _labels(self) -> Path:
        return self.dir / "labels.json"

    def _rows(self) -> list[dict]:
        if not self._labels.is_file():
            return []
        return json.loads(self._labels.read_text(encoding="utf-8"))

    def _sample(self, row: dict) -> KeptMark:
        return KeptMark(row["id"], self.dir / row["frame"], self.dir / row["crop"], row["label"],
                      tuple(row["box"]), row["source"], row["added"], row["origin"])

    def list(self) -> list[KeptMark]:
        return [self._sample(r) for r in self._rows()]

    def add(self, image: np.ndarray, mark: Mark, source: str, added: str) -> KeptMark:
        ok, buf = cv2.imencode(".png", image)
        if not ok:
            raise ValueError("could not encode frame")
        fid = hashlib.sha1(buf.tobytes()).hexdigest()[:16]
        box = tuple(int(v) for v in mark.box)
        rows = self._rows()
        for r in rows:
            if r["id"].rpartition("-")[0] == fid and tuple(r["box"]) == box and r["label"] == mark.label:
                return self._sample(r)
        frame_rel = f"{fid}.png"
        if not (self.dir / frame_rel).is_file():
            self.dir.mkdir(parents=True, exist_ok=True)
            tmp = self.dir / f"{frame_rel}.tmp"
            tmp.write_bytes(buf.tobytes())
            os.replace(tmp, self.dir / frame_rel)
        i = sum(1 for r in rows if r["id"].rpartition("-")[0] == fid)
        sid = f"{fid}-{i}"
        x, y, w, h = box
        write_image(self.dir / "crops" / f"{sid}.png", image[y:y + h, x:x + w])
        row = {"id": sid, "frame": frame_rel, "crop": f"crops/{sid}.png", "label": mark.label,
               "box": list(box), "source": source, "added": added, "origin": mark.frame}
        tmp = self._labels.with_name("labels.json.tmp")
        tmp.write_text(json.dumps(rows + [row], indent=2), encoding="utf-8")
        os.replace(tmp, self._labels)
        return self._sample(row)
