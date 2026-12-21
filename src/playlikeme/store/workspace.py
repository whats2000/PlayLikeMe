# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The workspace layout on disk."""
import json
import os
import re
import shutil
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from playlikeme.engine.frames import RULE_VERSION, STREAK_MS, FrameStore, Keep, hold
from playlikeme.engine.rundb import DB_FILE, RunDb, RunReader, open_run
from playlikeme.store.frame_settings import FrameSettings, read_settings
from playlikeme.store.git import StoreBroken
from playlikeme.store.handoffs import HandoffQueue
from playlikeme.store.records import INCIDENT_OWNER, INCIDENTS, PLM, RUN_OWNER, RUNS, ensure_excluded
from playlikeme.imageio import read_image

_RUN_NAME = re.compile(r"(?P<scenario>.+)-(?P<n>\d{4,})")
RUN_ID = re.compile(r"[^\W_][\w.-]*")   # of a run or an incident: it begins with its scenario's name
RUN_REF = re.compile(r"run/(?P<run>[^\W_][\w.-]*)/(?P<fid>[0-9a-f]{16})")
_INCIDENT_REF = re.compile(r"incident/(?P<bundle>[^\W_][\w.-]*)/(?P<seq>\d{1,9})")


@dataclass
class Run:
    id: str
    dir: Path
    log: RunDb
    frames: FrameStore


class Workspace:
    def __init__(self, root: Path, janitor=None, scenarios: Path | None = None):
        self.root = Path(root)
        self.scenarios_dir = Path(scenarios) if scenarios is not None else self.root / "scenarios"
        self.janitor = janitor   # a store.janitor.Janitor: frame cleanup then runs off the caller's thread

    # -- what a scenario recorded: in its own folder (store/records.py) -----------------------
    # A run is `<scenario>-NNNN`, an incident `<scenario>-<seq>-<kind>`: the id names its scenario,
    # so these turn an id into a path, and nothing else builds one. A record whose scenario is not
    # in the folder (gone, or never moved in) is read where a workspace laid out the old way kept it.

    @property
    def old_runs_dir(self) -> Path:
        """Where the runs were before they lived in their scenario: only read, never written."""
        return self.root / RUNS

    @property
    def old_incidents_dir(self) -> Path:
        return self.root / INCIDENTS

    def scenario_dir(self, scenario: str) -> Path:
        return self.scenarios_dir / scenario

    def _records(self, scenario: str, kind: str) -> Path:
        folder = self.scenario_dir(scenario)
        ensure_excluded(folder)   # before the first run, incident or .plm/ goes in
        return folder / kind

    def runs_folder(self, scenario: str) -> Path:
        return self._records(scenario, RUNS)

    def incidents_folder(self, scenario: str) -> Path:
        """Where the engine writes `scenario`'s incident bundles."""
        return self._records(scenario, INCIDENTS)

    def _record(self, rid: str, owner: re.Pattern, kind: str, old: Path) -> Path:
        m = owner.fullmatch(rid) if RUN_ID.fullmatch(rid) else None   # never a path of another folder
        if m and self.scenario_dir(m["scenario"]).is_dir():
            here = self.scenario_dir(m["scenario"]) / kind / rid
            if here.exists() or not (old / rid).exists():
                return here
        return old / rid

    def run_dir(self, rid: str) -> Path:
        """The folder of run `rid`."""
        return self._record(rid, RUN_OWNER, RUNS, self.old_runs_dir)

    def incident_dir(self, iid: str) -> Path:
        """The folder of incident bundle `iid`."""
        return self._record(iid, INCIDENT_OWNER, INCIDENTS, self.old_incidents_dir)

    def incidents(self, scenario: str | None = None) -> list[str]:
        """The incident bundles kept (of `scenario` only, when given): in their scenarios' folders,
        then any left in the old folder."""
        names: set[str] = set()
        for s in [scenario] if scenario is not None else self.scenario_ids():
            d = self.scenario_dir(s) / INCIDENTS
            if d.is_dir():
                names |= {p.name for p in d.iterdir() if p.is_dir() and
                          (m := INCIDENT_OWNER.fullmatch(p.name)) and m["scenario"] == s}
        if self.old_incidents_dir.is_dir():
            names |= {p.name for p in self.old_incidents_dir.iterdir() if p.is_dir() and (
                scenario is None or ((m := INCIDENT_OWNER.fullmatch(p.name)) and m["scenario"] == scenario))}
        return sorted(names)

    @property
    def queue_file(self) -> Path:
        return self.root / "queue" / "handoffs.jsonl"

    def samples_dir(self, scenario: str) -> Path:
        return self.root / "samples" / scenario

    def drafts_dir(self, scenario: str) -> Path:
        """Draft trial results: what this computer keeps for the scenario (`.plm/`)."""
        return self._records(scenario, PLM) / "drafts"

    def state_file(self, scenario: str) -> Path:
        return self._records(scenario, PLM) / "state.json"

    def cache_dir(self, scenario: str) -> Path:
        return self._records(scenario, PLM) / "cache"

    @property
    def runs_keep(self) -> int:
        """How many runs of each scenario are kept: `runs_keep` in workspace.json at the
        workspace root. Missing or not a whole number: 3. Below 1: clamped to 1."""
        return self.frame_settings.runs_keep

    @property
    def settings_file(self) -> Path:
        return self.root / "workspace.json"

    @property
    def frame_settings(self) -> FrameSettings:
        """What is kept of the recorded frames (store/frame_settings.py)."""
        return read_settings(self.settings_file)

    @property
    def chrome_port(self) -> int | None:
        """The debug Chrome's port the author last used here: `chrome_port` in workspace.json.
        Missing, not a whole number or not a user port (1024-65535): None."""
        try:
            v = json.loads((self.root / "workspace.json").read_text(encoding="utf-8"))["chrome_port"]
        except (OSError, ValueError, KeyError, TypeError):
            return None
        if isinstance(v, bool) or not isinstance(v, int) or not 1024 <= v <= 65535:
            return None
        return v

    def save_chrome_port(self, port: int) -> None:
        """Remember `port` in workspace.json."""
        self._change_settings(lambda data: data.update(chrome_port=port))

    def launch_choice(self, scenario: str) -> dict:
        """The page and window this computer opens for `scenario` instead of the ones it declares
        (`launch` in workspace.json): any of `url` and `window`, as kept."""
        try:
            kept = json.loads((self.root / "workspace.json").read_text(encoding="utf-8"))["launch"][scenario]
        except (OSError, ValueError, KeyError, TypeError):
            return {}
        return {k: kept[k] for k in ("url", "window") if kept.get(k) is not None} if isinstance(kept, dict) else {}

    def save_launch_choice(self, scenario: str, choice: dict) -> None:
        """Keep `choice` for `scenario`; an empty one is forgotten."""
        def change(data: dict) -> None:
            every = data.get("launch")
            every = dict(every) if isinstance(every, dict) else {}
            every.pop(scenario, None)
            if choice:
                every[scenario] = choice
            data.pop("launch", None)
            if every:
                data["launch"] = every
        self._change_settings(change)

    def _change_settings(self, change) -> None:
        """`change` workspace.json's settings in place, keeping the others. A file that is not a
        JSON object is the author's to fix: it is refused, never overwritten."""
        path = self.root / "workspace.json"
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            data = {}
        except (OSError, ValueError):
            data = None
        if not isinstance(data, dict):
            raise StoreBroken("workspace.json is not a JSON object")
        change(data)
        self.root.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
        tmp.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, path)

    def scenario_ids(self) -> list[str]:
        if not self.scenarios_dir.is_dir():
            return []
        return sorted(p.name for p in self.scenarios_dir.iterdir() if p.is_dir() and not p.name.startswith("."))

    def runs(self, scenario: str | None = None) -> list[str]:
        """The runs kept (of `scenario` only, when given): in their scenarios' folders, then any
        left in the old folder."""
        names: set[str] = set()
        for s in [scenario] if scenario is not None else self.scenario_ids():
            d = self.scenario_dir(s) / RUNS
            if d.is_dir():
                names |= {p.name for p in d.iterdir() if p.is_dir() and
                          (m := RUN_OWNER.fullmatch(p.name)) and m["scenario"] == s}
        if self.old_runs_dir.is_dir():
            old = (p.name for p in self.old_runs_dir.iterdir() if p.is_dir())
            if scenario is not None:
                pat = re.compile(re.escape(scenario) + r"-\d{4,}")
                old = (n for n in old if pat.fullmatch(n))
            names |= set(old)
        return sorted(names)

    def frame(self, ref: str) -> np.ndarray | None:
        """The frame a ref names (`run/<run>/<frame id>` or `incident/<bundle>/<seq>`).
        A malformed ref is a ValueError; a frame that is gone is None."""
        if m := RUN_REF.fullmatch(ref):
            path = self.run_dir(m["run"]) / "frames" / f"{m['fid']}.png"
            if not path.is_file():   # the run is deleted (or the frame cleared): a handoff's copy
                path = HandoffQueue(self.queue_file).find_frame(ref) or path
        elif m := _INCIDENT_REF.fullmatch(ref):
            path = self.incident_dir(m["bundle"]) / "frames" / f"{int(m['seq']):06d}.png"
        else:
            raise ValueError(f"not a frame ref: {ref!r}")
        return read_image(path) if path.is_file() else None

    def hold_frames(self, refs: Iterable[str]) -> int:
        """Keep the run frames `refs` name (`run/<run>/<frame id>`) as long as their run: an
        unsent draft in the panel references them, and an ordinary frame would otherwise be
        cleared. Other refs, frames already gone and runs not kept are left out. Returns how
        many frames are held."""
        by_run: dict[str, set[str]] = {}
        for ref in refs:
            if isinstance(ref, str) and (m := RUN_REF.fullmatch(ref)):
                by_run.setdefault(m["run"], set()).add(m["fid"])
        n = 0
        for rid, ids in by_run.items():
            d = self.run_dir(rid) / "frames"
            if d.is_dir():
                n += hold(d, ids)
        return n

    def run_frame_path(self, ref: str) -> Path | None:
        """The file of the run frame `ref` names (run/<run>/<frame id>); None for another ref."""
        m = RUN_REF.fullmatch(ref)
        return self.run_dir(m["run"]) / "frames" / f"{m['fid']}.png" if m else None

    def new_run(self, scenario: str, max_bytes: int | None = None,
                keep: Keep | None = None) -> Run:
        pat = re.compile(re.escape(scenario) + r"-(\d+)")
        used = [int(m.group(1)) for n in self.runs(scenario) if (m := pat.fullmatch(n))]
        rid = f"{scenario}-{max(used, default=0) + 1:04d}"
        d = self.runs_folder(scenario) / rid
        d.mkdir(parents=True)
        return Run(rid, d, RunDb(d / DB_FILE),
                   FrameStore(d / "frames", max_bytes, keep or self.frame_settings.keep, self.janitor,
                              settings=None if keep else self.settings_file))

    def read_run(self, rid: str) -> RunReader | None:
        """To ask about run `rid` (close it again); None: there is no such run, or it left nothing."""
        return open_run(self.run_dir(rid))

    def finish_runs(self, scenario: str | None = None, skip=()) -> None:
        """End-of-run cleanup for every run of `scenario` (all runs when None) except
        those in `skip` (runs in progress): only pinned frames (a warning's, the ones around
        an error), the latest frames of each state and the window (the last minutes, or the newest
        frames) stay. A run that never recorded its pins is read from its log."""
        for rid in self.runs(scenario):
            if rid not in skip:
                try:
                    self._finish_run(rid)
                except OSError:
                    pass   # a file in use stays; the next cleanup gets it

    def _finish_run(self, rid: str) -> None:
        d = self.run_dir(rid)
        if not (d / "frames").is_dir():
            return
        store = FrameStore(d / "frames", keep=self.frame_settings.keep)   # runs on whatever thread the caller chose (the host: the janitor)
        db = self.read_run(rid)
        lines = []
        if db is not None:
            with db:
                lines = list(db.lines())
        on_disk = {p.stem for p in (d / "frames").glob("*.png")}
        # "the newest frames" is the log's order, not the files' mtimes (which can tie or lie)
        named = [ln for ln in lines if ln.get("frame") in on_disk]
        # a run recorded since frames have times is kept by the time window: the log has them;
        # an older one keeps its newest 50, as it did
        times = {ln["frame"]: ln["t_ms"] for ln in named if isinstance(ln.get("t_ms"), int)} if store.timed else None
        store.adopt_order([ln["frame"] for ln in named], times)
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
        # a warning keeps its own frame: the first step of an unidentified spell (the log warns
        # on it) unless that step only waits for the screen its event expects. A spell that
        # lasted past STREAK_MS is an error and was pinned with its surroundings above.
        in_spell = False
        for i in with_frame:
            ln = lines[i]
            unknown = not ln.get("state")
            if unknown and not in_spell and ln.get("status") == "running":
                pinned.add(ln["frame"])
            in_spell = unknown
        store.finalize(recent, pinned)

    def prune_runs(self, scenario: str | None = None, skip=(), leaving: int = 0) -> None:
        """Delete the oldest runs (log and frames) beyond the newest `runs_keep` of each
        scenario (of `scenario` only, when given), by run number. Never a run in `skip`
        (in progress). `leaving` makes room for runs about to start. A handoff protects no
        run: it keeps its own copies of the frames it names."""
        keep = max(0, self.runs_keep - leaving)
        protected = set(skip)
        by_scenario: dict[str, list[tuple[int, str]]] = {}
        for rid in self.runs(scenario):
            if m := _RUN_NAME.fullmatch(rid):
                by_scenario.setdefault(m["scenario"], []).append((int(m["n"]), rid))
        for runs in by_scenario.values():
            runs.sort()
            for _, rid in runs[:max(0, len(runs) - keep)]:
                if rid not in protected:
                    shutil.rmtree(self.run_dir(rid), ignore_errors=True)
