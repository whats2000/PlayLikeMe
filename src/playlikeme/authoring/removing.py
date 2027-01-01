# PlayLikeMe - authoring
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Taking a scenario out of the folder of scenarios. Its folder goes whole, with its git history, so
nothing in it is lost: it is set aside under a name nothing lists while the panel offers to undo,
and then goes to the system's recycle bin, from where it was. A drive with no recycle bin (a network
or removable one) has nothing to undo it from: there it is deleted for good at once, which the panel
asks about first. What the bin refuses stays set aside. A scenario that is a link to a folder
elsewhere loses only the link: that folder is never emptied."""
import logging
import os
import re
import sys
import threading
import time
from pathlib import Path

from playlikeme.authoring.adding import AddError, _remove, move_folder
from playlikeme.store.git import StoreError

log = logging.getLogger(__name__)

HOLD_S = 60.0      # set aside this long: longer than the panel offers to undo
_ASIDE = re.compile(r"\.deleted-(?P<at>\d+)-(?P<name>.+)")
_GONE = re.compile(r"\.gone-\d+-.+")   # deleted for good, but a file in it was held open


def is_link(path: Path) -> bool:
    """A symbolic link or (Windows) a junction to a folder elsewhere."""
    p = Path(path)
    return p.is_symlink() or p.is_junction()


def has_bin(path: Path) -> bool:
    """Windows empties what it "recycles" on a network or removable drive. A link is judged where it
    is, not where it points: only the link goes."""
    if sys.platform != "win32":
        return True
    import ctypes
    p = Path(path)
    where = p.parent.resolve() / p.name if is_link(p) else p.resolve()
    return ctypes.windll.kernel32.GetDriveTypeW(where.anchor) == 3   # DRIVE_FIXED


def to_bin(path: Path) -> None:
    from send2trash import send2trash
    send2trash(str(path))


def delete_for_good(path: Path) -> None:
    """What it cannot delete (a file held open) stays, for a later try. A link goes alone."""
    if is_link(path):
        return os.rmdir(path) if sys.platform == "win32" else os.unlink(path)
    _remove(path)


class Removing:
    def __init__(self, auth):
        self._auth = auth
        self._lock = threading.Lock()
        self._timer: threading.Timer | None = None
        self._closed = False
        self._sweep()              # a daemon that ended meanwhile left these
        self._forget()
        self._later()

    def _aside(self) -> list[tuple[int, str, Path]]:
        """What is set aside, oldest first: when (ms), the scenario's name, its folder."""
        d = self._auth.ws.scenarios_dir
        found = [(m, p) for p in (d.iterdir() if d.is_dir() else []) if (m := _ASIDE.fullmatch(p.name))]
        return sorted((int(m["at"]), m["name"], p) for m, p in found)

    @staticmethod
    def has_bin(folder: Path) -> bool:
        """Whether deleting what is in `folder` can be undone: its disk has a recycle bin."""
        return has_bin(folder)

    def remove(self, scenario: str) -> bool:
        """Out of the list. True: it can be undone, and then goes to the recycle bin. False: its disk
        has none, so it is deleted for good now."""
        with self._auth._lock:
            folder = self._auth._repo(scenario).dir
            binned = has_bin(folder)
            kind = "deleted" if binned else "gone"
            try:
                move_folder(folder, folder.parent / f".{kind}-{time.time_ns() // 1_000_000}-{scenario}")
            except OSError:
                raise AddError("inUse", f"a program is using the folder of {scenario}", scenario) from None
            self._auth._repos.pop(scenario, None)
        if not binned:
            self._sweep()
            self._forget()
        self._later()
        return binned

    def _gone(self) -> list[Path]:
        d = self._auth.ws.scenarios_dir
        return [p for p in (d.iterdir() if d.is_dir() else []) if _GONE.fullmatch(p.name)]

    def _sweep(self) -> bool:
        """Delete for good what was deleted with no recycle bin; True when some of it is still held."""
        for p in self._gone():
            try:
                delete_for_good(p)
            except OSError:
                log.exception("%s could not be deleted yet", p.name)
        return bool(self._gone())

    def _forget(self) -> None:
        """What this computer set for a scenario (workspace.json) goes with it, once its deletion can
        no longer be undone. So does what one removed or renamed by hand left. Anything in the folder
        of scenarios counts, a link to a drive not there now included; with no such folder, nothing goes."""
        d = self._auth.ws.scenarios_dir
        try:
            with self._auth._lock:
                present = {p.name for p in d.iterdir()} | {name for _, name, _ in self._aside()}
                gone = self._auth.ws.drop_choices(present)
        except (OSError, StoreError) as e:
            log.warning("what this computer set for scenarios no longer there was kept: %s", e)
            return
        if gone:
            log.info("forgot what this computer set for %s: no longer there", ", ".join(gone))

    def restore(self, scenario: str) -> None:
        """Undo the last `remove` of it."""
        with self._auth._lock:
            mine = [p for _, name, p in self._aside() if name == scenario]
            if not mine:
                where = "it is in the recycle bin" if has_bin(self._auth.ws.scenarios_dir) else "it was deleted for good"
                raise AddError("gone", f"{scenario} is not set aside any more: {where}")
            if there := self._auth.adding.named(scenario):
                raise AddError("taken", f"there is already a scenario {there}", there)
            try:
                move_folder(mine[-1], self._auth.ws.scenarios_dir / scenario)
            except OSError:
                raise AddError("inUse", f"a program is using the folder of {scenario}", scenario) from None

    def _later(self) -> None:
        if not self._aside() and not self._gone():
            return
        with self._lock:
            if self._closed or self._timer is not None:
                return
            self._timer = threading.Timer(HOLD_S, self._settle)
            self._timer.daemon = True
            self._timer.start()

    def _settle(self) -> None:
        with self._lock:
            self._timer = None
        due = time.time() * 1000 - HOLD_S * 1000
        waiting = self._sweep()
        for at, name, _ in self._aside():
            if at > due:
                waiting = True
                continue
            try:
                self._recycle(at, name)
            except Exception:
                log.exception("%s could not go to the recycle bin: it stays set aside", name)
        self._forget()
        if waiting:
            self._later()

    def _recycle(self, at: int, name: str) -> None:
        with self._auth._lock:   # an undo or a new scenario of that name waits
            aside = self._auth.ws.scenarios_dir / f".deleted-{at}-{name}"
            if is_link(aside):       # what it points at stays: the link needs no bin
                return delete_for_good(aside)
            if not aside.is_dir() or not has_bin(aside):
                return
            place = self._auth.ws.scenarios_dir / name
            if place.exists():       # another one took the name since
                return to_bin(aside)
            os.rename(aside, place)  # binned from where it was, so that is where the bin puts it back
            try:
                to_bin(place)
            finally:
                if place.exists():
                    os.rename(place, aside)

    def close(self) -> None:
        """The daemon ends. What is set aside stays so, and the next one goes on from there."""
        with self._lock:
            self._closed = True
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
