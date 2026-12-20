# PlayLikeMe - authoring
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Taking a scenario out of the folder of scenarios. Its folder goes whole, with its git history, so
nothing in it is lost: it is set aside under a name nothing lists while the panel offers to undo,
and then goes to the system's recycle bin, from where it was. What cannot go to a bin (a drive
without one) stays set aside: it is never deleted for good here."""
import logging
import os
import re
import sys
import threading
import time
from pathlib import Path

from playlikeme.authoring.adding import AddError, move_folder

log = logging.getLogger(__name__)

HOLD_S = 60.0      # set aside this long: longer than the panel offers to undo
_ASIDE = re.compile(r"\.deleted-(?P<at>\d+)-(?P<name>.+)")


def has_bin(path: Path) -> bool:
    """Windows empties what it "recycles" on a network or removable drive."""
    if sys.platform != "win32":
        return True
    import ctypes
    return ctypes.windll.kernel32.GetDriveTypeW(Path(path).resolve().anchor) == 3   # DRIVE_FIXED


def to_bin(path: Path) -> None:
    from send2trash import send2trash
    send2trash(str(path))


class Removing:
    def __init__(self, auth):
        self._auth = auth
        self._lock = threading.Lock()
        self._timer: threading.Timer | None = None
        self._closed = False
        if self._aside():          # a daemon that ended meanwhile left these
            self._later()

    def _aside(self) -> list[tuple[int, str, Path]]:
        """What is set aside, oldest first: when (ms), the scenario's name, its folder."""
        d = self._auth.ws.scenarios_dir
        found = [(m, p) for p in (d.iterdir() if d.is_dir() else []) if (m := _ASIDE.fullmatch(p.name))]
        return sorted((int(m["at"]), m["name"], p) for m, p in found)

    def remove(self, scenario: str) -> None:
        with self._auth._lock:
            folder = self._auth._repo(scenario).dir
            try:
                move_folder(folder, folder.parent / f".deleted-{time.time_ns() // 1_000_000}-{scenario}")
            except OSError:
                raise AddError("inUse", f"a program is using the folder of {scenario}", scenario) from None
            self._auth._repos.pop(scenario, None)
        self._later()

    def restore(self, scenario: str) -> None:
        """Undo the last `remove` of it."""
        with self._auth._lock:
            mine = [p for _, name, p in self._aside() if name == scenario]
            if not mine:
                raise AddError("gone", f"{scenario} is not set aside any more: it is in the recycle bin")
            if there := self._auth.adding.named(scenario):
                raise AddError("taken", f"there is already a scenario {there}", there)
            try:
                move_folder(mine[-1], self._auth.ws.scenarios_dir / scenario)
            except OSError:
                raise AddError("inUse", f"a program is using the folder of {scenario}", scenario) from None

    def _later(self) -> None:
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
        waiting = False
        for at, name, _ in self._aside():
            if at > due:
                waiting = True
                continue
            try:
                self._recycle(at, name)
            except Exception:
                log.exception("%s could not go to the recycle bin: it stays set aside", name)
        if waiting:
            self._later()

    def _recycle(self, at: int, name: str) -> None:
        with self._auth._lock:   # an undo or a new scenario of that name waits
            aside = self._auth.ws.scenarios_dir / f".deleted-{at}-{name}"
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
