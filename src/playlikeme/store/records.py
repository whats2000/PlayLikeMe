# PlayLikeMe - what a scenario recorded lives in its own folder
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs, incidents and what this computer keeps for a scenario (`.plm/`) are in the scenario's
folder, never versioned (docs/superpowers/specs/2026-12-22-records-in-the-scenario.md):

- `ensure_excluded` adds `runs/`, `incidents/` and `.plm/` to a scenario repository's local
  `.git/info/exclude` before the engine first writes one of them there, so nothing recorded can
  be committed whatever the scenario's own `.gitignore` says (the engine never edits that one);
- `migrate` moves what a workspace laid out the old way holds (`runs/`, `incidents/`, `cache/`,
  `state/`, `drafts/` at its root) into the scenarios, once, when `serve` starts;
- `left_behind` names the records an earlier default workspace still holds."""
import errno
import logging
import os
import re
import shutil
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger(__name__)

RUNS, INCIDENTS, PLM = "runs", "incidents", ".plm"
EXCLUDED = (f"{RUNS}/", f"{INCIDENTS}/", f"{PLM}/")
RUN_OWNER = re.compile(r"(?P<scenario>.+)-\d+")                               # <scenario>-NNNN
INCIDENT_OWNER = re.compile(r"(?P<scenario>.+)-\d+-[A-Za-z_]+(?:-\d+)?")     # <scenario>-<seq>-<kind>[-n]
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
    orphans: list[Path] = field(default_factory=list)   # no scenario of this name: stays, readable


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
    if dest.exists():
        log.warning("%s stays where it is: %s already exists", src, dest)
        out.failed.append(src)
        return
    ensure_excluded(scenario_dir)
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


def migrate(ws) -> Moved:
    """Move the records of a workspace laid out the old way into the scenarios of `ws`, by exact
    name: `runs/<s>-NNNN/`, `incidents/<s>-<seq>-<kind>/`, `cache/<s>/`, `state/<s>.json` and
    `drafts/<s>/`. What names no scenario of the folder stays where it is, readable, and is named
    in the log; so does what fails to move. A second start finds nothing more to move."""
    out = Moved()
    root, scenarios = ws.root, ws.scenarios_dir
    known = set(ws.scenario_ids())

    def owner(name: str, pattern: re.Pattern) -> str | None:
        m = pattern.fullmatch(name)
        return m["scenario"] if m and m["scenario"] in known else None

    for kind, pattern in ((RUNS, RUN_OWNER), (INCIDENTS, INCIDENT_OWNER)):
        old = root / kind
        if not old.is_dir():
            continue
        for p in sorted(old.iterdir()):
            if not p.is_dir():
                continue
            s = owner(p.name, pattern)
            if s is None:
                out.orphans.append(p)
                continue
            _one(p, scenarios / s / kind / p.name, scenarios / s, out)
        _rmdir(old)
    for kind, name in (("cache", "cache"), ("drafts", "drafts")):
        old = root / kind
        if not old.is_dir():
            continue
        for p in sorted(old.iterdir()):
            if p.is_dir() and p.name in known:
                _into(p, scenarios / p.name / PLM / name, scenarios / p.name, out)
        _rmdir(old)
    old = root / "state"
    if old.is_dir():
        for p in sorted(old.glob("*.json")):
            if p.stem in known:
                _one(p, scenarios / p.stem / PLM / "state.json", scenarios / p.stem, out)
        _rmdir(old)
    if out.moved:
        log.info("moved %d records of the workspace %s into their scenarios' folders", len(out.moved), root)
    if out.orphans:
        log.info("these records name no scenario in %s and stay where they are: %s",
                 scenarios, ", ".join(str(p) for p in out.orphans))
    return out


def left_behind(folder: Path) -> str | None:
    """What to say when `folder`, a workspace this clone no longer uses by default, still holds
    runs or incidents; None when it holds none. They are never moved from here: they may be
    another clone's."""
    found = [k for k in (RUNS, INCIDENTS) if (Path(folder) / k).is_dir() and any((Path(folder) / k).iterdir())]
    if not found:
        return None
    return (f"Runs and incidents from before are in {folder} ({', '.join(found)}): this clone now keeps "
            f"its own in each scenario's folder. Start with --workspace {folder} to use that one.")
