# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The workspace layout on disk."""
import re
from dataclasses import dataclass
from pathlib import Path

from playlikeme.engine.frames import FrameStore
from playlikeme.engine.runlog import RunLog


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

    def new_run(self, scenario: str, max_bytes: int = 200_000_000,
                keep_recent: int = 50) -> Run:
        pat = re.compile(re.escape(scenario) + r"-(\d+)")
        used = [int(m.group(1)) for n in self.runs(scenario) if (m := pat.fullmatch(n))]
        rid = f"{scenario}-{max(used, default=0) + 1:04d}"
        d = self.runs_dir / rid
        d.mkdir(parents=True)
        return Run(rid, d, RunLog(d / "log.jsonl"),
                   FrameStore(d / "frames", max_bytes, keep_recent))
