# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Marks: the boxes the author marked on a frame, "should match" or "a look-alike", each kept
with a copy of its frame in `scenarios/<s>/.plm/marks/<template>/`. Every draft is checked
against them (authoring/verify.py)."""
import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

import cv2
import numpy as np

from playlikeme.files import swap_in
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
    # where it came from: kind handoff (its id), sent_back (the draft's number), or, for a mark
    # saved before this was kept, its source (author, agent, auto)
    via: dict = field(default_factory=dict)
    archived: bool = False      # left out of verify; can be taken back, or deleted
    archived_at: str | None = None
    relabelled_at: str | None = None

    @property
    def frame_id(self) -> str:
        return self.frame_file.stem


VIA_KINDS = ("handoff", "sent_back", "author", "agent", "auto")


def _via(row: dict) -> dict:
    v = row.get("via") if isinstance(row.get("via"), dict) else {}
    kind = v.get("kind") if v.get("kind") in VIA_KINDS else row.get("source", "author")
    return {"kind": kind, "handoff": v.get("handoff"), "draft": v.get("draft")}


class MarkSet:
    """The marks of one template: <dir>/<frame id>.png, crops/<frame id>-<i>.png, labels.json.
    A row may carry `via`, `archived`, `archived_at` and `relabelled_at`; a row without them
    (saved before they existed) reads as not archived, from its source."""

    def __init__(self, dir: Path):
        self.dir = Path(dir)

    @property
    def _labels(self) -> Path:
        return self.dir / "labels.json"

    def _rows(self) -> list[dict]:
        if not self._labels.is_file():
            return []
        return json.loads(self._labels.read_text(encoding="utf-8"))

    def _write(self, rows: list[dict]) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self._labels.with_name("labels.json.tmp")
        tmp.write_text(json.dumps(rows, indent=2), encoding="utf-8")
        swap_in(tmp, self._labels)

    def _sample(self, row: dict) -> KeptMark:
        return KeptMark(row["id"], self.dir / row["frame"], self.dir / row["crop"], row["label"],
                        tuple(row["box"]), row["source"], row["added"], row["origin"], _via(row),
                        bool(row.get("archived", False)), row.get("archived_at"), row.get("relabelled_at"))

    def list(self) -> list[KeptMark]:
        return [self._sample(r) for r in self._rows()]

    def get(self, id: str) -> KeptMark:
        for r in self._rows():
            if r["id"] == id:
                return self._sample(r)
        raise KeyError(id)

    def _change(self, id: str, fn) -> KeptMark:
        rows = self._rows()
        for i, r in enumerate(rows):
            if r["id"] == id:
                rows[i] = fn(dict(r))
                self._write(rows)
                return self._sample(rows[i])
        raise KeyError(id)

    def relabel(self, id: str, label: str, at: str) -> KeptMark:
        if label not in LABELS:
            raise ValueError(f"unknown label {label!r}")
        return self._change(id, lambda r: r if r["label"] == label else {**r, "label": label, "relabelled_at": at})

    def set_archived(self, id: str, on: bool, at: str) -> KeptMark:
        def put(r):
            if bool(r.get("archived")) == on:
                return r
            return {**r, "archived": on, "archived_at": at if on else None}
        return self._change(id, put)

    def delete(self, id: str) -> None:
        """Delete an archived mark for good: its row, its crop, and its frame unless another mark
        of this template is on the same frame."""
        rows = self._rows()
        row = next((r for r in rows if r["id"] == id), None)
        if row is None:
            raise KeyError(id)
        if not row.get("archived"):
            raise StoreError(f"mark {id} is not archived: only an archived mark can be deleted")
        rest = [r for r in rows if r["id"] != id]
        self._write(rest)
        (self.dir / row["crop"]).unlink(missing_ok=True)
        if not any(r["frame"] == row["frame"] for r in rest):
            (self.dir / row["frame"]).unlink(missing_ok=True)

    def add(self, image: np.ndarray, mark: Mark, source: str, added: str, via: dict | None = None) -> KeptMark:
        """Keep a mark. A box is the same when its frame is the same picture (the frame id is
        its hash) and its x, y, w, h are exactly the same. The same box with the same label, not
        archived, is the mark already kept, as it was. The same box archived comes back by
        itself (one with the same label first): out of the archive, with this label, source,
        where it came from and time, instead of a second mark on it."""
        ok, buf = cv2.imencode(".png", image)
        if not ok:
            raise ValueError("could not encode frame")
        fid = hashlib.sha1(buf.tobytes()).hexdigest()[:16]
        box = tuple(int(v) for v in mark.box)
        rows = self._rows()
        same = [r for r in rows if r["id"].rpartition("-")[0] == fid and tuple(r["box"]) == box]
        for r in same:
            if not r.get("archived") and r["label"] == mark.label:
                return self._sample(r)
        archived = sorted((r for r in same if r.get("archived")), key=lambda r: r["label"] != mark.label)
        if archived:
            def back(r):
                r = {**r, "label": mark.label, "source": source, "added": added, "origin": mark.frame,
                     "archived": False, "archived_at": None}
                r.pop("via", None)
                if via:
                    r["via"] = {k: v for k, v in via.items() if k in ("kind", "handoff", "draft")}
                return r
            return self._change(archived[0]["id"], back)
        frame_rel = f"{fid}.png"
        if not (self.dir / frame_rel).is_file():
            self.dir.mkdir(parents=True, exist_ok=True)
            tmp = self.dir / f"{frame_rel}.tmp"
            tmp.write_bytes(buf.tobytes())
            swap_in(tmp, self.dir / frame_rel)
        # one past the highest index of this frame: a deleted mark's id is never given again
        # while a later one of the same frame is kept
        used = [int(n) for r in rows if (p := r["id"].rpartition("-"))[0] == fid and (n := p[2]).isdigit()]
        sid = f"{fid}-{max(used, default=-1) + 1}"
        x, y, w, h = box
        write_image(self.dir / "crops" / f"{sid}.png", image[y:y + h, x:x + w])
        row = {"id": sid, "frame": frame_rel, "crop": f"crops/{sid}.png", "label": mark.label,
               "box": list(box), "source": source, "added": added, "origin": mark.frame}
        if via:
            row["via"] = {k: v for k, v in via.items() if k in ("kind", "handoff", "draft")}
        self._write(rows + [row])
        return self._sample(row)
