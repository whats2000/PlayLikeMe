# PlayLikeMe - which steps of a run still show a frame
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A step shows its own frame, else the nearest earlier step's; steps before the first
frame show none. A step is `kept` while the frame it shows is still on disk.

The index is a list of `[first step, last step, kept]` ranges covering every step, in
step order (the position of the line in the run log). The frame store updates it as it
deletes frames, so nobody has to derive it from tens of thousands of steps again."""
import threading
from collections.abc import Callable, Iterable, Mapping

_COMPACT_AT = 2048   # segments; cleared neighbours are merged when the list grows past this


class FrameRanges:
    def __init__(self):
        self._segs: list[list] = []        # [first step, frame id or None]; a segment lasts to the next one
        self._by: dict[str, list[list]] = {}   # frame id -> its segments
        self.n = 0                         # steps added
        self._lock = threading.Lock()

    def add(self, idx: int, frame_id: str | None) -> None:
        """Step `idx` (the next one in order) has been logged with `frame_id`, or none."""
        with self._lock:
            if frame_id is not None:
                seg = [idx, frame_id]
                self._segs.append(seg)
                self._by.setdefault(frame_id, []).append(seg)
            elif not self._segs:
                self._segs.append([idx, None])
            self.n = idx + 1
            if len(self._segs) > _COMPACT_AT:
                self._compact()

    def add_cleared(self, idx: int) -> None:
        """Step `idx` has a frame of its own, already gone: it and the steps after it show none."""
        with self._lock:
            self._segs.append([idx, None])
            self.n = idx + 1

    def gone(self, frame_id: str) -> None:
        """The file of `frame_id` is (about to be) deleted: every step showing it is cleared."""
        with self._lock:
            for seg in self._by.pop(frame_id, ()):
                seg[1] = None

    def keep_only(self, keep: Iterable[str]) -> None:
        """Every frame but those in `keep` is going."""
        keep = set(keep)
        with self._lock:
            for fid in [f for f in self._by if f not in keep]:
                for seg in self._by.pop(fid):
                    seg[1] = None
            self._compact()

    def _compact(self) -> None:
        out: list[list] = []
        for seg in self._segs:
            if out and out[-1][1] is None and seg[1] is None:
                continue
            out.append(seg)
        self._segs = out

    def ranges(self) -> list[list]:
        with self._lock:
            out: list[list] = []
            for k, (start, fid) in enumerate(self._segs):
                end = (self._segs[k + 1][0] if k + 1 < len(self._segs) else self.n) - 1
                kept = fid is not None
                if out and out[-1][2] is kept:
                    out[-1][1] = end
                else:
                    out.append([start, end, kept])
            return out


def build_ranges(lines: Iterable[Mapping], exists: Iterable[str] | Callable[[str], bool]) -> FrameRanges:
    """The index of a run from its log lines and the frame ids still on disk (a set, or a
    predicate). A frame id that is not on disk is cleared from the start."""
    has = exists if callable(exists) else set(exists).__contains__
    r = FrameRanges()
    for i, ln in enumerate(lines):
        fid = ln.get("frame") or None
        if fid is not None and not has(fid):
            r.add_cleared(i)
        else:
            r.add(i, fid)
    r._compact()
    return r
