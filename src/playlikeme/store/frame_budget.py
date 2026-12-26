# PlayLikeMe - the storage limit for all recorded frames
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""What crosses runs: how much the recorded frames take, the optional storage limit for all of
them together, and clearing them now (Settings > Advanced).

A run's own store keeps its window as it goes (engine/frames.py); the daemon runs `sweep` on its
janitor after a run ends and now and then while one is live, never on a run's thread:

- finished runs are finalized again with the current settings when workspace.json changed;
- with a limit set and the frames above it, ordinary frames go oldest first by file time, from
  any run, live ones included, until they are under it; each run that lost one gets CUT_FILE, so
  its replay says the limit cleared them.

Ordinary: a frame neither pinned (a warning's, those around an error: PINS_FILE) nor held (a
draft uses it: HELD_FILE). Those are never deleted here; they count in the total."""
import json
import os
import shutil
import threading
import time
from dataclasses import asdict, dataclass
from pathlib import Path

from playlikeme.engine.frames import HELD_FILE, PINS_FILE

CUT_FILE = "limit_cut.json"   # in a run's frames folder: the storage limit deleted some of its frames
GB = 1_000_000_000
RATE_S = 60   # the rate is of frames saved this many seconds back


@dataclass
class Usage:
    used: int        # bytes of every run's frames
    protected: int   # of which pinned or held: never cleared
    free: int        # the disk's free bytes
    total: int       # and its size
    rate: float      # frames saved a second lately, across runs

    def as_json(self) -> dict:
        return asdict(self)


@dataclass
class _File:
    path: Path
    size: int
    mtime: float
    protected: bool


def _ids(path: Path, key: str) -> set[str]:
    try:
        return {str(i) for i in json.loads(path.read_text(encoding="utf-8"))[key]}
    except (OSError, ValueError, KeyError, TypeError):
        return set()


class FrameBudget:
    def __init__(self, ws, live=lambda: set()):
        self.ws = ws
        self.live = live   # the runs in progress: their store keeps its own window
        self._stamp: tuple[int, int] | None = None   # workspace.json when finished runs were last finalized
        self._lock = threading.Lock()

    def _folders(self) -> list[tuple[str, Path]]:
        return [(rid, d) for rid in self.ws.runs() if (d := self.ws.run_dir(rid) / "frames").is_dir()]

    def _scan(self) -> dict[str, list[_File]]:
        out: dict[str, list[_File]] = {}
        for rid, d in self._folders():
            keep = _ids(d / PINS_FILE, "pinned") | _ids(d / HELD_FILE, "held")
            files = []
            try:
                with os.scandir(d) as it:
                    for e in it:
                        if not e.name.endswith(".png"):
                            continue
                        try:
                            st = e.stat()
                        except OSError:
                            continue
                        files.append(_File(Path(e.path), st.st_size, st.st_mtime, e.name[:-4] in keep))
            except OSError:
                continue
            out[rid] = files
        return out

    def _usage(self, scan: dict[str, list[_File]]) -> Usage:
        files = [f for fs in scan.values() for f in fs]
        try:
            # the frames are in the scenarios' folders: that disk's room
            disk = shutil.disk_usage(self.ws.scenarios_dir if self.ws.scenarios_dir.is_dir() else self.ws.root)
            free, total = disk.free, disk.total
        except OSError:
            free = total = 0
        since = time.time() - RATE_S
        return Usage(used=sum(f.size for f in files), protected=sum(f.size for f in files if f.protected),
                     free=free, total=total, rate=sum(1 for f in files if f.mtime >= since) / RATE_S)

    def usage(self) -> Usage:
        return self._usage(self._scan())

    @staticmethod
    def _delete(f: _File) -> int:
        try:
            f.path.unlink()
        except FileNotFoundError:
            return 0
        except OSError:
            return 0   # in use: it stays; the next sweep gets it
        return f.size

    def sweep(self, skip=()) -> int:
        """Apply the settings across runs (never to those in `skip` or in progress); the bytes
        freed by the limit."""
        with self._lock:
            settings = self.ws.frame_settings
            try:
                st = self.ws.settings_file.stat()
                stamp = (st.st_mtime_ns, st.st_size)
            except OSError:
                stamp = (0, 0)
            if stamp != self._stamp:   # a changed window reaches the finished runs
                self.ws.finish_runs(skip=set(self.live()) | set(skip))
                self._stamp = stamp
            if settings.limit_gb is None:
                return 0
            limit = int(settings.limit_gb * GB)
            scan = self._scan()
            used = sum(f.size for fs in scan.values() for f in fs)
            if used <= limit:
                return 0
            ordinary = sorted(((f.mtime, rid, f) for rid, fs in scan.items() for f in fs if not f.protected),
                              key=lambda x: x[0])
            freed, cut = 0, set()
            for _, rid, f in ordinary:
                if used - freed <= limit:
                    break
                n = self._delete(f)
                if n:
                    freed += n
                    cut.add(rid)
            at = int(time.time() * 1000)
            for rid in cut:
                try:
                    (self.ws.run_dir(rid) / "frames" / CUT_FILE).write_text(json.dumps({"at": at}), encoding="utf-8")
                except OSError:
                    pass
            return freed

    def clear(self) -> int:
        """Delete every ordinary frame of every run now; the bytes freed. No cut mark: the author
        cleared them."""
        with self._lock:
            return sum(self._delete(f) for fs in self._scan().values() for f in fs if not f.protected)
