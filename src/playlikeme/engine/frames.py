# PlayLikeMe - frame store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Step frames kept on disk by content id.

Ordinary frames form a rolling window (the newest `keep_recent`); older ones are
deleted at once. Frames around an anomaly are pinned and kept, as are the
latest ten seen in each state. Anomalies are of two classes. One that held up the
run (a pause, an incident, an unknown or unsettled screen that outlasts STREAK_MS)
pins its step's frame plus `around_blocking` frames before and after (default 10).
A warning that did not hold up the run pins its step's frame plus `around_warning`
before and after (default 0: only that frame). Both counts are scenario settings.
A byte budget remains as a final backstop. When a run ends, only the pinned frames,
the latest ten of each state and the run's newest `keep_recent` frames stay.
Pinned frames (a warning's frame, the frames around an error) are never deleted,
not even by the byte budget. Neither are held frames: the ones an unsent draft in the
panel references, which the daemon records in HELD_FILE beside the frames (`hold`) while
the run may still be writing its own record; they go with the run."""
import hashlib
import json
import os
import threading
from collections.abc import Iterable, Mapping
from pathlib import Path

import cv2
import numpy as np

from playlikeme.frame import Frame
from playlikeme.imageio import read_image

PINS_FILE = "pins.json"
HELD_FILE = "held.json"   # frames an unsent draft references (`hold`): kept as pinned ones
_OLD_INDEX = "ranges.json"   # an older version kept which steps still show a frame here
_AROUND = 10   # frames pinned before and after an anomaly, unless the caller says otherwise
_PER_STATE = 10   # latest frames kept per state

# An unknown screen, or an event that does not settle, is an anomaly only once the
# streak lasts longer than this. Measured on a real run: normal transitions peaked
# at about 1.9 s (longest unknown streak 1.84 s, longest settle 1.94 s).
STREAK_MS = 5000

# Bumped when the rule for what counts as an anomaly changes: runs finalized under
# an older rule are re-finalized from their log.
# Not bumped for the two-class frame counts (`flag`'s `around`): that rule applies
# to new runs only, so a finished run is never re-finalized and none of its kept
# frames are deleted.
RULE_VERSION = 2


_held_lock = threading.Lock()


def hold(dir: Path, ids: Iterable[str]) -> int:
    """Keep frames `ids` of the frame folder `dir` as long as the run: an unsent draft in the
    panel references them. Added to what is held there already; a frame no longer on disk is
    left out. The run's own store (it may be running) reads the file before it deletes
    anything. Returns how many of `ids` are held now."""
    dir = Path(dir)
    there = {i for i in ids if (dir / f"{i}.png").is_file()}
    if not there:
        return 0
    with _held_lock:
        held = _read_held(dir) or set()
        if not there <= held:
            tmp = dir / f"{HELD_FILE}.tmp"
            try:
                tmp.write_text(json.dumps({"held": sorted(held | there)}), encoding="utf-8")
                os.replace(tmp, dir / HELD_FILE)
            except OSError:
                tmp.unlink(missing_ok=True)
                raise
    return len(there)


def _read_held(dir: Path) -> set[str] | None:
    try:
        raw = json.loads((dir / HELD_FILE).read_text(encoding="utf-8"))
        return {str(i) for i in raw["held"]}
    except (OSError, ValueError, KeyError, TypeError):
        return None


class FrameStore:
    def __init__(self, dir: Path, max_bytes: int = 200_000_000,
                 keep_recent: int = 50, janitor=None):
        self.dir = Path(dir)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.max_bytes = max_bytes
        self.keep_recent = keep_recent
        self.pinned: set[str] = set()
        self.state_recent: dict[str, list[str]] = {}
        self.version = 0
        self.janitor = janitor   # None: frames are deleted at once, on the caller's thread
        self._cv = threading.Condition()
        self._doomed: set[str] = set()      # frames to delete
        self._unlinking: set[str] = set()
        self._sweep: set[str] | None = None   # a finished run: delete every frame but these
        self.has_record = self._load()
        self._held: set[str] = set()   # frames a draft references (HELD_FILE), never deleted
        self._held_stamp: tuple[int, int] | None = None
        self._take_held()
        self._count = 0                   # frames put this session
        self._seqno: dict[str, int] = {}  # frame id -> the count at its latest put
        self._after = 0   # frames still to pin after the latest anomaly
        # Oldest first. Files from an earlier session have no recorded order,
        # so they start in mtime order and this session's puts follow them.
        existing = sorted(self.dir.glob("*.png"), key=lambda p: p.stat().st_mtime)
        self._order: list[str] = [p.stem for p in existing]
        # what is on disk and not being deleted, kept up here: the folder is listed only now
        self._sizes: dict[str, int] = {p.stem: p.stat().st_size for p in existing}

    # -- the record of what to keep ------------------------------------------

    def _load(self) -> bool:
        try:
            raw = json.loads((self.dir / PINS_FILE).read_text(encoding="utf-8"))
            pinned = {str(i) for i in raw["pinned"]}
            last = {str(k): [str(i) for i in v] for k, v in raw["state_recent"].items()}
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            return False
        self.pinned, self.state_recent = pinned, last
        v = raw.get("version", 1)
        self.version = v if isinstance(v, int) else 1
        return True

    def _save(self) -> None:
        tmp = self.dir / f"{PINS_FILE}.tmp"
        try:
            tmp.write_text(json.dumps({"pinned": sorted(self.pinned),
                                       "state_recent": self.state_recent,
                                       "version": RULE_VERSION}, ensure_ascii=False),
                           encoding="utf-8")
            os.replace(tmp, self.dir / PINS_FILE)
            self.has_record, self.version = True, RULE_VERSION
        except OSError:
            tmp.unlink(missing_ok=True)   # keeping frames is best effort; the run goes on

    def _take_held(self) -> None:
        """Read HELD_FILE again if the daemon has written it since (one stat when it has not)."""
        try:
            st = (self.dir / HELD_FILE).stat()
        except OSError:
            return
        stamp = (st.st_mtime_ns, st.st_size)
        if stamp == self._held_stamp:
            return
        held = _read_held(self.dir)
        if held is not None:
            self._held, self._held_stamp = held, stamp

    # -- putting and pinning -------------------------------------------------

    def put(self, frame: Frame, state: str | None = None) -> str:
        ok, buf = cv2.imencode(".png", frame.image)
        if not ok:
            raise ValueError("could not encode frame")
        data = buf.tobytes()
        fid = hashlib.sha1(data).hexdigest()[:16]
        target = self.dir / f"{fid}.png"
        with self._cv:   # the same picture again: a deletion still waiting for it is called off
            while fid in self._unlinking:
                self._cv.wait()
            self._doomed.discard(fid)
        if not target.is_file():
            tmp = self.dir / f"{fid}.png.tmp"
            tmp.write_bytes(data)
            os.replace(tmp, target)
        if fid in self._order:
            self._order.remove(fid)
        self._order.append(fid)
        self._sizes[fid] = len(data)
        self._count += 1
        self._seqno[fid] = self._count
        changed = False
        if state is not None:
            seen = self.state_recent.setdefault(state, [])
            if not seen or seen[-1] != fid:
                if fid in seen:
                    seen.remove(fid)
                seen.append(fid)
                del seen[:-_PER_STATE]
                changed = True
        if self._after > 0:
            self._after -= 1
            if fid not in self.pinned:
                self.pinned.add(fid)
                changed = True
        self._prune()
        if changed:
            self._save()
        return fid

    # -- deleting -------------------------------------------------------------

    def _drop(self, fid: str) -> None:
        """Delete frame `fid`, on the janitor's thread when there is one."""
        self._sizes.pop(fid, None)
        with self._cv:
            self._doomed.add(fid)
        self._schedule()

    def _schedule(self) -> None:
        if self.janitor is None:
            self._flush()
        else:
            self.janitor.submit(self._flush, key=("frames", str(self.dir)))

    def _unlink(self, fid: str) -> None:
        (self.dir / f"{fid}.png").unlink(missing_ok=True)

    def _flush(self) -> None:
        """Delete what waits to be deleted."""
        with self._cv:
            batch = set(self._doomed)
            sweep, self._sweep = self._sweep, None
        for fid in batch:
            with self._cv:
                if fid not in self._doomed:
                    continue
                self._doomed.discard(fid)
                self._unlinking.add(fid)
            try:
                self._unlink(fid)
            except OSError:
                pass   # in use: it stays; the run's end gets it
            finally:
                with self._cv:
                    self._unlinking.discard(fid)
                    self._cv.notify_all()
        if sweep is not None:
            for p in self.dir.glob("*.png"):
                if p.stem not in sweep:
                    try:
                        self._unlink(p.stem)
                    except OSError:
                        pass
            for p in self.dir.glob("*.tmp"):
                p.unlink(missing_ok=True)
            (self.dir / _OLD_INDEX).unlink(missing_ok=True)
            self.pinned = {f for f in self.pinned if (self.dir / f"{f}.png").is_file()}
            self.state_recent = {s: [f for f in ids if (self.dir / f"{f}.png").is_file()]
                                 for s, ids in self.state_recent.items()}
            self._save()

    def mark(self) -> int:
        """A token for the present: pass it as `since` to `flag` to pin from here on."""
        return self._count

    def flag(self, current: str | None = None, since: int | None = None,
             around: int = _AROUND) -> None:
        """An anomaly happened on the step whose frame is `current` (None: that
        step kept none). Pin that frame, the `around` kept before it, and the
        `around` kept after (0: only that frame). With `since` (from `mark`), a
        streak began then: pin every frame kept since, and the `around` before it.
        If the after-pins of an earlier flag are still pending, the larger count wins."""
        if since is not None:
            start = next((i for i, f in enumerate(self._order)
                          if self._seqno.get(f, 0) > since), len(self._order))
            before = self._order[max(0, start - around):start] if around else []
            current = None
            during = self._order[start:]
        elif current in self._order:
            before = self._order[:self._order.index(current)][-around:] if around else []
            during = []
        else:
            current, before, during = None, (self._order[-around:] if around else []), []
        new = set(before) | set(during) | ({current} if current else set())
        self._after = max(self._after, around)
        if not new <= self.pinned:
            self.pinned |= new
            self._save()

    def adopt_order(self, ids: Iterable[str]) -> None:
        """Take the order a run log gives (oldest first, a repeated frame counts at its
        latest use) as the frames' order, for the frames of an earlier session: their
        file times are no record of it. Files the log does not name stay before them."""
        last = {fid: n for n, fid in enumerate(ids)}
        named = sorted(last, key=last.__getitem__)
        self._order = [f for f in self._order if f not in last] + named

    def _recent_ids(self) -> set[str]:
        return {f for ids in self.state_recent.values() for f in ids}

    def finalize(self, state_recent: Mapping[str, list[str]] | None = None,
                 pinned: Iterable[str] = ()) -> None:
        """The run is over: delete every frame but the pinned ones and the last
        of each state. `state_recent` and `pinned` add what a run that kept no
        record of its own (an older one) is known by from elsewhere."""
        for s, ids in (state_recent or {}).items():
            self.state_recent.setdefault(s, list(ids)[-_PER_STATE:])
        # the newest `keep_recent` frames (the screens right before the run ended) stay:
        # pinned, so finalizing the run again later (a restart) keeps them too
        tail = self._order[-self.keep_recent:] if self.keep_recent > 0 else []
        self.pinned |= set(pinned) | set(tail)
        self._save()
        self._take_held()
        keep = self.pinned | self._recent_ids() | self._held
        self._sizes = {f: n for f, n in self._sizes.items() if f in keep}
        self._order = [f for f in self._order if f in keep]
        self._after = 0
        with self._cv:
            self._sweep = set(keep)
        self._schedule()

    # -- reading -------------------------------------------------------------

    def path(self, id: str) -> Path | None:
        p = self.dir / f"{id}.png"
        return p if p.is_file() else None

    def get(self, id: str) -> np.ndarray | None:
        p = self.path(id)
        return read_image(p) if p is not None else None

    # -- pruning -------------------------------------------------------------

    def _prune(self) -> None:
        self._take_held()
        recent = set(self._order[-self.keep_recent:]) if self.keep_recent > 0 else set()
        spared = recent | self.pinned | self._recent_ids() | self._held
        if self.keep_recent > 0:   # the rolling window: older ordinary frames go at once
            for fid in [f for f in self._order if f not in spared]:
                self._drop(fid)
                self._order.remove(fid)
        total = sum(self._sizes.values())
        if total <= self.max_bytes:
            return
        # The byte budget is a backstop for ordinary frames only, oldest first, never
        # the recent window: a warning's or an error's pinned frames, and held ones, always stay.
        tracked = set(self._order)
        never = self.pinned | self._held
        keepers = never | self._recent_ids()
        order = [f for f in self._sizes if f not in tracked and f not in never] \
            + [f for f in self._order if f not in keepers] \
            + [f for f in self._order if f in keepers and f not in never]
        for fid in order:
            if total <= self.max_bytes:
                break
            if fid in recent:
                continue
            total -= self._sizes.get(fid, 0)
            self._drop(fid)
            if fid in tracked:
                self._order.remove(fid)
            self.pinned.discard(fid)
            self.state_recent = {s: [f for f in ids if f != fid]
                                 for s, ids in self.state_recent.items()}
