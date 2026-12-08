# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The workspace layout on disk."""
import re
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from playlikeme.engine.frames import RULE_VERSION, STREAK_MS, FrameStore
from playlikeme.engine.runlog import RunLog
from playlikeme.imageio import read_image

_RUN_REF = re.compile(r"run/(?P<run>[A-Za-z0-9][\w.-]*)/(?P<fid>[0-9a-f]{16})")
_INCIDENT_REF = re.compile(r"incident/(?P<bundle>[A-Za-z0-9][\w.-]*)/(?P<seq>\d{1,9})")


@dataclass
class Run:
    id: str
    dir: Path
    log: RunLog
    frames: FrameStore


class Workspace:
    def __init__(self, root: Path):
        self.root = Path(root)

    @property
    def scenarios_dir(self) -> Path:
        return self.root / "scenarios"

    @property
    def incidents_dir(self) -> Path:
        return self.root / "incidents"

    @property
    def runs_dir(self) -> Path:
        return self.root / "runs"

    @property
    def queue_file(self) -> Path:
        return self.root / "queue" / "handoffs.jsonl"

    def samples_dir(self, scenario: str) -> Path:
        return self.root / "samples" / scenario

    def drafts_dir(self, scenario: str) -> Path:
        return self.root / "drafts" / scenario

    def state_file(self, scenario: str) -> Path:
        return self.root / "state" / f"{scenario}.json"

    def cache_dir(self, scenario: str) -> Path:
        return self.root / "cache" / scenario

    def scenario_ids(self) -> list[str]:
        if not self.scenarios_dir.is_dir():
            return []
        return sorted(p.name for p in self.scenarios_dir.iterdir() if p.is_dir())

    def runs(self, scenario: str | None = None) -> list[str]:
        if not self.runs_dir.is_dir():
            return []
        names = sorted(p.name for p in self.runs_dir.iterdir() if p.is_dir())
        if scenario is None:
            return names
        pat = re.compile(re.escape(scenario) + r"-\d{4,}")
        return [n for n in names if pat.fullmatch(n)]

    def frame(self, ref: str) -> np.ndarray | None:
        """The frame a ref names (`run/<run>/<frame id>` or `incident/<bundle>/<seq>`).
        A malformed ref is a ValueError; a frame that is gone is None."""
        if m := _RUN_REF.fullmatch(ref):
            path = self.runs_dir / m["run"] / "frames" / f"{m['fid']}.png"
        elif m := _INCIDENT_REF.fullmatch(ref):
            path = self.incidents_dir / m["bundle"] / "frames" / f"{int(m['seq']):06d}.png"
        else:
            raise ValueError(f"not a frame ref: {ref!r}")
        return read_image(path) if path.is_file() else None

    def new_run(self, scenario: str, max_bytes: int = 200_000_000,
                keep_recent: int = 50) -> Run:
        pat = re.compile(re.escape(scenario) + r"-(\d+)")
        used = [int(m.group(1)) for n in self.runs(scenario) if (m := pat.fullmatch(n))]
        rid = f"{scenario}-{max(used, default=0) + 1:04d}"
        d = self.runs_dir / rid
        d.mkdir(parents=True)
        return Run(rid, d, RunLog(d / "log.jsonl"),
                   FrameStore(d / "frames", max_bytes, keep_recent))

    def finish_runs(self, scenario: str | None = None, skip=()) -> None:
        """End-of-run cleanup for every run of `scenario` (all runs when None) except
        those in `skip` (runs in progress): only pinned frames and the latest frames
        of each state stay. A run that never recorded its pins is read from its log."""
        for rid in self.runs(scenario):
            if rid not in skip:
                try:
                    self._finish_run(rid)
                except OSError:
                    pass   # a file in use stays; the next cleanup gets it

    def _finish_run(self, rid: str) -> None:
        d = self.runs_dir / rid
        if not (d / "frames").is_dir():
            return
        store = FrameStore(d / "frames")
        lines = list(RunLog.read(d / "log.jsonl")) if (d / "log.jsonl").is_file() else []
        if store.has_record and (store.version >= RULE_VERSION or not lines):
            store.finalize()
            return
        # No record, or one made under an older rule: read the log.
        store.pinned.clear()
        store.state_recent.clear()
        recent: dict[str, list[str]] = {}
        with_frame = [i for i, ln in enumerate(lines) if ln.get("frame")]
        for i in with_frame:
            if lines[i].get("state"):   # an unidentified screen is not a state
                recent.setdefault(lines[i]["state"], []).append(lines[i]["frame"])
        pinned: set[str] = set()

        def pin_from(first: int, last: int) -> None:
            """Ten frames before line `first`, those of lines first..last, ten after."""
            before = [lines[i]["frame"] for i in with_frame if i < first]
            during = [lines[i]["frame"] for i in with_frame if first <= i <= last]
            after = [lines[i]["frame"] for i in with_frame if i > last]
            pinned.update(before[-10:] + during + after[:10])

        def streaks(on) -> None:
            run_start = None
            for k in range(len(lines) + 1):
                hit = k < len(lines) and on(lines[k])
                if hit and run_start is None:
                    run_start = k
                elif not hit and run_start is not None:
                    if lines[k - 1]["t_ms"] - lines[run_start]["t_ms"] > STREAK_MS:
                        pin_from(run_start, k - 1)
                    run_start = None

        def settle_only(ln) -> bool:
            r = ln.get("refused") or []
            return bool(r) and all(x[1] == "did not settle" for x in r)

        for k, ln in enumerate(lines):
            if ln.get("pause") or any(x[1] != "did not settle" for x in ln.get("refused") or []):
                pin_from(k, k)
        streaks(lambda ln: not ln.get("state") and ln.get("status") in ("running", "expecting"))
        streaks(settle_only)
        store.finalize(recent, pinned)
