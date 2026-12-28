# PlayLikeMe - what a scenario recorded lives in its own folder
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs, incidents and what this computer keeps for a scenario (`.plm/`) are in the scenario's
folder, never versioned (docs/superpowers/specs/2026-12-22-records-in-the-scenario.md):

- `ensure_excluded` adds `runs/`, `incidents/` and `.plm/` to a scenario repository's local
  `.git/info/exclude` before the engine first writes one of them there, so nothing recorded can
  be committed whatever the scenario's own `.gitignore` says (the engine never edits that one);
- `migrate` moves what a folder laid out an old way holds (`runs/`, `incidents/`, `cache/`,
  `state/`, `drafts/`, `samples/` at the workspace's root, incidents in a scenario's
  `incidents/`) into the scenarios and their runs, once, when `serve` starts;
- `move_workspace` moves a workspace kept in the user data folder into the app's folder, once;
- `sweep` deletes what a crash left half-written (docs/design.md, What the engine stores)."""
import errno
import json
import logging
import os
import re
import shutil
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger(__name__)

RUNS, INCIDENTS, PLM, MARKS = "runs", "incidents", ".plm", "marks"
# (what Python leaves beside a scenario's own nodes, when a person tests them there, is no version either)
EXCLUDED = (f"{RUNS}/", f"{INCIDENTS}/", f"{PLM}/", "__pycache__/")
# a record's folder, in its scenario's; its id is the scenario's name before that
RUN_FOLDER = re.compile(r"[0-9]+")                                 # NNNN
INCIDENT_FOLDER = re.compile(r"[0-9]+-[A-Za-z_]+(?:-[0-9]+)?")     # <seq>-<kind>[-n]
RUN_OWNER = re.compile(rf"(?P<scenario>.+)-(?P<name>{RUN_FOLDER.pattern})")
INCIDENT_OWNER = re.compile(rf"(?P<scenario>.+)-(?P<name>{INCIDENT_FOLDER.pattern})")
_MOVING = ".moving"

_checked: set[str] = set()   # scenario folders whose exclude this process already saw complete
_lock = threading.Lock()


def _git_dir(folder: Path) -> Path | None:
    """The folder's repository directory (`.git`, or where a `.git` file points); None: not one."""
    dot = folder / ".git"
    if dot.is_dir():
        return dot
    if dot.is_file():
        try:
            text = dot.read_text(encoding="utf-8").strip()
        except OSError:
            return None
        if text.startswith("gitdir:"):
            gd = Path(text[len("gitdir:"):].strip())
            gd = gd if gd.is_absolute() else folder / gd
            try:   # a linked worktree's exclude is its main repository's
                common = (gd / "commondir").read_text(encoding="utf-8").strip()
                return (gd / common).resolve()
            except OSError:
                return gd
    return None


_CLONED = re.compile(r"\tclone: from (\S.*)$")


def cloned_from(folder: Path) -> str | None:
    """The address a person cloned the repository in `folder` from, when this engine never opened it
    before; None for one made here, copied in, or used already. It is git's own word: the first line
    of the repository's log, which never comes with a clone."""
    gd = _git_dir(Path(folder))
    if gd is None:
        return None
    try:
        text = (gd / "info" / "exclude").read_text(encoding="utf-8", errors="replace")
    except OSError:
        text = ""
    if f"{PLM}/" in {ln.strip() for ln in text.splitlines()}:   # ensure_excluded was here
        return None
    try:
        with (gd / "logs" / "HEAD").open(encoding="utf-8", errors="replace") as f:
            m = _CLONED.search(f.readline().rstrip("\r\n"))
    except OSError:
        return None
    return re.sub(r"(?<=//)[^/@]*@", "", m.group(1)) if m else None   # no name or password in it


def ensure_excluded(folder: Path) -> None:
    """Add the lines of EXCLUDED that `folder`'s repository's `.git/info/exclude` lacks. A folder
    that is not a repository yet is checked again next time (it gets them when it becomes one).
    Once per folder per process: cheap enough for the host thread, never on a run's."""
    key = str(Path(folder).resolve())
    if key in _checked:
        return
    with _lock:
        if key in _checked:
            return
        gd = _git_dir(Path(folder))
        if gd is None:
            return
        path = gd / "info" / "exclude"
        try:
            text = path.read_text(encoding="utf-8")
        except FileNotFoundError:
            text = ""
        except OSError as e:
            log.warning("could not read %s: %s", path, e)
            return
        have = {ln.strip() for ln in text.splitlines()}
        missing = [x for x in EXCLUDED if x not in have and x.rstrip("/") not in have]
        if missing:
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                lead = "" if not text or text.endswith("\n") else "\n"
                with path.open("a", encoding="utf-8", newline="\n") as f:
                    f.write(lead + "# PlayLikeMe: what this computer recorded for the scenario\n"
                            + "".join(x + "\n" for x in missing))
            except OSError as e:
                log.warning("could not write %s: %s", path, e)
                return
        _checked.add(key)


# -- moving a workspace laid out the old way ----------------------------------------------------

@dataclass
class Moved:
    moved: list[Path] = field(default_factory=list)     # where each one went
    failed: list[Path] = field(default_factory=list)    # stayed where it was: named in the log
    orphans: list[Path] = field(default_factory=list)   # no scenario (or run) of this name: stays, unread
    deleted: list[Path] = field(default_factory=list)   # incidents whose run is gone: they went with it


def _same_disk(a: Path, b: Path) -> bool:
    try:
        return os.stat(a).st_dev == os.stat(b).st_dev
    except OSError:
        return False


def _size(path: Path) -> tuple[int, int] | int:
    """Bytes and files under `path` (a file: its bytes)."""
    if path.is_file():
        return path.stat().st_size
    files = [p for p in path.rglob("*") if p.is_file()]
    return sum(p.stat().st_size for p in files), len(files)


def _rename(src: Path, dest: Path) -> None:
    for wait in (0.1, 0.2, 0.4, None):   # a virus scanner may still hold a file
        try:
            os.rename(src, dest)
            return
        except PermissionError:
            if wait is None:
                raise
            time.sleep(wait)


def _move(src: Path, dest: Path) -> None:
    """Move `src` to `dest` (which must not exist). Within one disk a rename; across disks a copy
    beside `dest`, checked against the original's size, renamed into place, and only then the
    original deleted. A copy that does not check out is taken back and the original stays."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    if _same_disk(src, dest.parent):
        try:
            _rename(src, dest)
            return
        except OSError as e:
            if e.errno != errno.EXDEV and getattr(e, "winerror", None) != 17:   # ERROR_NOT_SAME_DEVICE
                raise
    tmp = dest.with_name(dest.name + _MOVING)
    _remove(tmp)
    try:
        if src.is_dir():
            shutil.copytree(src, tmp)
        else:
            shutil.copy2(src, tmp)
        if _size(tmp) != _size(src):
            raise OSError(f"the copy of {src} is not the same size")
        _rename(tmp, dest)
    except BaseException:
        _remove(tmp)
        raise
    try:
        _remove(src, strict=True)
    except OSError as e:   # the copy is in place; what is left of the original is only a leftover
        log.warning("moved %s, but could not delete all of the original: %s", src, e)


def _remove(path: Path, strict: bool = False) -> None:
    if path.is_dir():
        shutil.rmtree(path, ignore_errors=not strict)
    elif path.exists():
        path.unlink()


def _one(src: Path, dest: Path, scenario_dir: Path, out: Moved) -> None:
    if not dest.exists():
        ensure_excluded(scenario_dir)
    _put(src, dest, out)


def _put(src: Path, dest: Path, out: Moved) -> None:
    if dest.exists():
        log.warning("%s stays where it is: %s already exists", src, dest)
        out.failed.append(src)
        return
    try:
        _move(src, dest)
    except OSError as e:
        log.warning("%s could not move to %s and stays where it is: %s", src, dest, e)
        out.failed.append(src)
    else:
        out.moved.append(dest)


def _into(src: Path, dest: Path, scenario_dir: Path, out: Moved) -> None:
    """A folder of `src`'s kind (a cache, the draft results) into `dest`: whole when `dest` is
    new, else each entry `dest` does not have yet."""
    if not dest.exists():
        return _one(src, dest, scenario_dir, out)
    for child in sorted(src.iterdir()):
        _one(child, dest / child.name, scenario_dir, out)
    _rmdir(src)


def _rmdir(path: Path) -> None:
    try:
        path.rmdir()   # only when empty
    except OSError:
        pass


def _bundle_run(bundle: Path) -> str | None:
    """The run an incident bundle names (`run` in its incident.json); None when it names none."""
    try:
        info = json.loads((bundle / "incident.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    run = info.get("run") if isinstance(info, dict) else None
    return run if isinstance(run, str) and RUN_OWNER.fullmatch(run) else None


def _drop_names(scenario_dir: Path, out: Moved) -> None:
    """Runs and incidents an earlier version named after their scenario (`<scenario>-NNNN`) lose the
    name: the folder they are in says whose they are, whatever it was called then. The scenario's own
    come first; one whose number is taken stays and is named in the log."""
    runs = scenario_dir / RUNS
    if not runs.is_dir():
        return
    named = [(p, m) for p in sorted(runs.iterdir()) if p.is_dir() and (m := RUN_OWNER.fullmatch(p.name))]
    for p, m in sorted(named, key=lambda x: x[1]["scenario"] != scenario_dir.name):
        _one(p, runs / m["name"], scenario_dir, out)
    for run in sorted(runs.iterdir()):
        d = run / INCIDENTS
        if RUN_FOLDER.fullmatch(run.name) and d.is_dir():
            for p in sorted(d.iterdir()):
                if p.is_dir() and (m := INCIDENT_OWNER.fullmatch(p.name)):
                    _one(p, d / m["name"], scenario_dir, out)


def _incidents_into_runs(ws, sources: list[Path], known: set[str], out: Moved) -> None:
    """Incident bundles kept apart from their runs go into the run each names: they are its
    evidence. One whose run is gone goes with it (deleted); one that names no run, or whose
    scenario is not in the folder, stays where it is and is named in the log."""
    for old in sources:
        if not old.is_dir():
            continue
        for p in sorted(old.iterdir()):
            if not p.is_dir():
                continue
            m = INCIDENT_OWNER.fullmatch(p.name)
            run = _bundle_run(p)
            if m is None or m["scenario"] not in known or run is None:
                out.orphans.append(p)
                continue
            owner = RUN_OWNER.fullmatch(run)["scenario"]
            if owner != m["scenario"] or not (ws.scenarios_dir / owner).is_dir():
                out.orphans.append(p)
                continue
            run_dir = ws.run_dir(run)
            if run_dir.is_dir():
                _one(p, run_dir / INCIDENTS / m["name"], ws.scenarios_dir / owner, out)
            elif any((d / RUNS / run).is_dir() for d in (ws.root, ws.scenarios_dir / owner)):
                # its run could not move: it waits for it
                out.orphans.append(p)
            else:
                try:
                    _remove(p, strict=True)
                except OSError as e:
                    log.warning("%s names run %s, which is gone, and could not be deleted: %s", p, run, e)
                    out.failed.append(p)
                else:
                    log.info("deleted incident %s: its run %s is gone", p.name, run)
                    out.deleted.append(p)
        _rmdir(old)


def migrate(ws) -> Moved:
    """Move the records of a folder laid out an old way into the scenarios of `ws`, by exact
    name: `runs/<s>-NNNN/`, `cache/<s>/`, `state/<s>.json`, `drafts/<s>/` and `samples/<s>/` at
    the workspace's root; incident bundles, at its root or in `scenarios/<s>/incidents/`, into
    the run each names (deleted when that run is gone). In a scenario's folder, runs and incidents
    still named after a scenario lose that name. What names no scenario of the folder (or
    no run) stays where it is and is named in the log, never read; so does what fails to move.
    A second start finds nothing more to move."""
    out = Moved()
    root, scenarios = ws.root, ws.scenarios_dir
    known = set(ws.scenario_ids())

    old = root / RUNS
    if old.is_dir():
        for p in sorted(old.iterdir()):
            if not p.is_dir():
                continue
            m = RUN_OWNER.fullmatch(p.name)
            if m is None or m["scenario"] not in known:
                out.orphans.append(p)
                continue
            _one(p, scenarios / m["scenario"] / RUNS / m["name"], scenarios / m["scenario"], out)
        _rmdir(old)
    for s in sorted(known):
        _drop_names(scenarios / s, out)
    _incidents_into_runs(ws, [root / INCIDENTS] + [scenarios / s / INCIDENTS for s in sorted(known)], known, out)
    for kind, name in (("cache", "cache"), ("drafts", "drafts"), ("samples", MARKS)):
        old = root / kind
        if not old.is_dir():
            continue
        for p in sorted(old.iterdir()):
            if p.is_dir() and p.name in known:
                _into(p, scenarios / p.name / PLM / name, scenarios / p.name, out)
            elif p.is_dir():
                out.orphans.append(p)
        _rmdir(old)
    old = root / "state"
    if old.is_dir():
        for p in sorted(old.glob("*.json")):
            if p.stem in known:
                _one(p, scenarios / p.stem / PLM / "state.json", scenarios / p.stem, out)
        _rmdir(old)
    if out.moved:
        log.info("moved %d records of the workspace %s into place in their scenarios' folders", len(out.moved), root)
    if out.orphans:
        log.warning("these records name no scenario or run in %s, are not read, and stay where they are "
                    "for you to move or delete: %s", scenarios, ", ".join(str(p) for p in out.orphans))
    return out


# -- a workspace in the user data folder ---------------------------------------------------------

# the old daemon's own files: this one has made its own; they go once the rest has moved
_ITS_OWN = ("daemon.json", "daemon.lock", "restart.json", "token")
# what a workspace keeps per scenario: entries the app's workspace lacks join it
_BY_SCENARIO = (RUNS, INCIDENTS, "cache", "state", "drafts", "samples")
PROFILE = "chrome-profile"


def _its_own(name: str) -> bool:
    return name in _ITS_OWN or name.startswith("daemon.log") or name.endswith(".tmp")


def move_workspace(old: Path, workspace: Path, scenarios: Path, in_use=lambda profile: False) -> Moved:
    """Move the workspace an earlier version kept in the user data folder (`old`) into the app's
    `workspace`, once: its `scenarios/` into `scenarios`, everything else into `workspace`, by
    the same rules as the records (a rename on one disk, across disks a checked copy). What the
    app's folder already has, and a Chrome profile a Chrome holds (`in_use`), stays and is named
    in the log. The old daemon's own files (lock, token, log) are deleted once nothing else is
    left, and then the folder."""
    out = Moved()
    old, workspace, scenarios = Path(old), Path(workspace), Path(scenarios)
    if not old.is_dir() or old.resolve() == workspace.resolve():
        return out
    for p in sorted(old.iterdir()):
        if _its_own(p.name):
            continue
        if p.name == "scenarios" and p.is_dir():
            for sc in sorted(p.iterdir()):
                _put(sc, scenarios / sc.name, out)
            _rmdir(p)
            continue
        if p.name == PROFILE and in_use(p):
            log.warning("%s stays where it is: a Chrome has it open (close it, then start again)", p)
            out.failed.append(p)
            continue
        dest = workspace / p.name
        if p.is_dir() and dest.is_dir() and p.name in _BY_SCENARIO:
            for child in sorted(p.iterdir()):
                _put(child, dest / child.name, out)
            _rmdir(p)
        else:
            _put(p, dest, out)
    if old.is_dir() and all(_its_own(p.name) for p in old.iterdir()):
        for p in old.iterdir():
            try:
                _remove(p, strict=True)
            except OSError as e:
                log.warning("could not delete %s: %s", p, e)
        _rmdir(old)
    if out.moved:
        log.info("moved %d things of the workspace %s into %s", len(out.moved), old, workspace)
    return out


def move_profile(old: Path, workspace: Path, in_use=lambda profile: False) -> Moved:
    """The debug Chrome's profile an earlier version kept elsewhere (the local app data on
    Windows) into `workspace`, once, so the author stays signed in. One a Chrome holds waits for
    a start when none does. Its folder goes when it is left empty."""
    out = Moved()
    old = Path(old)
    if not old.is_dir():
        return out
    if in_use(old):
        log.warning("%s stays where it is: a Chrome has it open (close it, then start again)", old)
        out.failed.append(old)
        return out
    _put(old, Path(workspace) / PROFILE, out)
    _rmdir(old.parent)
    return out


# -- what a crash left half-written --------------------------------------------------------------

LEFTOVER_AGE_S = 300   # a temporary file this old belongs to no write still going on


def sweep(ws, now: float | None = None) -> list[Path]:
    """Delete what a crash left half-written: exports of a version (`.plm/cache/*.tmp-*`) and
    packages (`.plm/packages/*.tmp-*`) older than LEFTOVER_AGE_S, and handoff files the queue has no handoff for. Returns what went."""
    from playlikeme.store.handoffs import HandoffQueue
    now = time.time() if now is None else now
    gone: list[Path] = []
    for s in ws.scenario_ids():
        kept = [d for x in ("cache", "packages") if (d := ws.scenarios_dir / s / PLM / x).is_dir()]
        for p in [p for d in kept for p in d.iterdir()]:
            try:
                old = ".tmp-" in p.name and now - p.stat().st_mtime > LEFTOVER_AGE_S
            except OSError:
                continue
            if old:
                _remove(p)
                if not p.exists():
                    gone.append(p)
    gone += HandoffQueue(ws.queue_file).drop_strays()
    if gone:
        log.info("deleted %d files a crash left: %s", len(gone), ", ".join(str(p) for p in gone))
    return gone
