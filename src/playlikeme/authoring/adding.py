# PlayLikeMe - authoring
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Adding a scenario to the folder of scenarios: a new empty one, or one cloned from a git
address. An installed one is someone else's work: nothing in it is executed here, and it carries a
mark (in its own .git/config, which a clone never brings along) that keeps
it from running until the person trusts it (authoring/trusting.py)."""
import os
import re
import shutil
import stat
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit

import yaml

from playlikeme.scenario.load import ScenarioError, load_scenario
from playlikeme.scenario.schema import SCHEMA_VERSION
from playlikeme.store.git import CloneCancelled, CloneFailed, StoreError
from playlikeme.store.repo import SOURCE_KEY, TRUSTED_KEY, ScenarioRepo

_NAME = re.compile(r"[^\W_][\w-]{0,63}")
_RESERVED = re.compile(r"con|prn|aux|nul|com[0-9]|lpt[0-9]", re.IGNORECASE)
_USER = r"[A-Za-z0-9][\w.-]*"
_HOST = r"[A-Za-z0-9][A-Za-z0-9.-]*"
_SCP = re.compile(rf"(?P<user>{_USER})@(?P<host>{_HOST}):(?P<path>[^/-].*)")
_STAGE = ".installing-"      # a name scenario_ids never lists
_STALE_S = 24 * 3600
VIEWPORT = [1280, 720]       # of a new scenario, until the agent sets the game's
FILE = "scenario.yaml"
_STATUS = {"badName": 400, "badAddr": 400, "no_scenario": 400, "not_found": 404, "gone": 404, "failed": 502}


class AddError(StoreError):
    """The folder of scenarios stays as it was. `code` is what the panel words; `scenario` the one in the way."""
    def __init__(self, code: str, message: str, scenario: str | None = None):
        self.code, self.scenario = code, scenario
        self.status = _STATUS.get(code, 409)
        super().__init__(message)


def address_of(text: str) -> str | None:
    """The address to clone, or None: https or ssh only. One typed without a scheme gets https.
    A name or password in an https address is refused: signing in is git's own business, and an
    address is shown and kept."""
    s = text.strip()
    if not s or any(c.isspace() or ord(c) < 32 for c in s):
        return None
    if _SCP.fullmatch(s):
        return s
    if "://" not in s:
        if "." not in s.split("/")[0].strip("."):
            return None
        s = f"https://{s}"
    try:
        u = urlsplit(s)
        u.port   # raises for one that is no number
    except ValueError:
        return None
    if u.scheme not in ("https", "ssh") or not re.fullmatch(_HOST, u.hostname or "") or not u.path.strip("/"):
        return None
    if u.password is not None or (u.username is not None and
                                  (u.scheme == "https" or not re.fullmatch(_USER, u.username))):
        return None
    return s


def _place(address: str) -> str:
    """Host and path: what stays the same however a repository's address is written."""
    if m := _SCP.fullmatch(address):
        host, path = m["host"], m["path"]
    else:
        u = urlsplit(address)
        host, path = u.hostname or "", u.path
    return f"{host.lower()}/{path.strip('/').removesuffix('.git').rstrip('/')}"


def same_address(a: str, b: str) -> bool:
    return _place(a) == _place(b)


def folder_name(address: str) -> str:
    """A folder name made of the repository's own name."""
    last = _place(address).rsplit("/", 1)[-1]
    name = re.sub(r"[^\w-]+", "-", last).strip("-_")[:60]
    return name if _NAME.fullmatch(name) and not _RESERVED.fullmatch(name) else "scenario"


def _remove(path: Path) -> None:
    """Delete a folder with a git repository in it (git keeps its objects read-only)."""
    def unlock(fn, p, _exc) -> None:
        try:
            os.chmod(p, stat.S_IWRITE)
            fn(p)
        except OSError:
            pass   # held open: a later start's sweep gets it
    shutil.rmtree(path, onexc=unlock)


def move_folder(src: Path, dest: Path) -> None:
    for wait in (0.1, 0.2, 0.4, 0.8, 1.6, None):   # a virus scanner may still hold a fresh file
        try:
            os.rename(src, dest)
            return
        except PermissionError:
            if wait is None:
                raise
            time.sleep(wait)


class Adding:
    def __init__(self, auth):
        self._auth = auth
        self._lock = threading.Lock()
        self._going: dict[str, threading.Event] = {}   # the repository being cloned -> its cancel
        self._closed = False
        self._sweep()

    def _sweep(self) -> None:
        """What a daemon that died mid-install left. Only old ones: another daemon may share the folder."""
        d = self._auth.ws.scenarios_dir
        for p in (d.glob(f"{_STAGE}*") if d.is_dir() else []):
            try:
                if time.time() - p.stat().st_mtime > _STALE_S:
                    _remove(p)
            except OSError:
                pass

    def named(self, name: str) -> str | None:
        """The scenario whose folder is `name` on a disk that ignores case."""
        return next((s for s in self._auth.scenario_ids() if s.casefold() == name.casefold()), None)

    # -- a new one ----------------------------------------------------------
    def create(self, name: str) -> str:
        if not _NAME.fullmatch(name) or _RESERVED.fullmatch(name):
            raise AddError("badName", "a name is letters, digits, - and _, beginning with a letter or digit")
        with self._auth._lock:
            if there := self.named(name):
                raise AddError("taken", f"there is already a scenario {there}", there)
            folder = self._auth.ws.scenarios_dir / name
            folder.mkdir(parents=True)
            try:
                # the file's own id is plain ASCII; the folder's name is what it goes by here
                plain = re.sub(r"[^a-z0-9_-]+", "", name.lower()).lstrip("-_") or "scenario"
                (folder / FILE).write_text(yaml.safe_dump(
                    {"schema_version": SCHEMA_VERSION, "id": plain, "name": name, "viewport": VIEWPORT, "states": {}},
                    sort_keys=False, allow_unicode=True), encoding="utf-8", newline="\n")
                self._auth._repos[name] = ScenarioRepo.open(folder, self._auth.git, reason="created")
            except BaseException:
                _remove(folder)
                raise
        return name

    # -- one from an address --------------------------------------------------
    def _installed(self, address: str) -> str | None:
        for sid in self._auth.scenario_ids():
            try:
                origin = self._auth._repo(sid).origin
            except StoreError:
                continue   # a folder that is no scenario
            if origin and same_address(origin, address):
                return sid
        return None

    def install(self, text: str) -> str:
        """Clone the scenario at `text` and answer its id. Takes as long as the transfer does;
        `cancel` ends it. Until it is whole nothing lists it."""
        address = address_of(text)
        if address is None:
            raise AddError("badAddr", "a scenario is installed from an https or ssh address")
        if there := self._installed(address):
            raise AddError("installed", f"it is already installed: {there}", there)
        place, cancel = _place(address), threading.Event()
        with self._lock:
            if self._closed:
                raise AddError("cancelled", "the daemon is shutting down")
            if place in self._going:
                raise AddError("installing", "it is being installed already")
            self._going[place] = cancel
        folder = self._auth.ws.scenarios_dir
        stage = folder / f"{_STAGE}{uuid.uuid4().hex}"
        try:
            folder.mkdir(parents=True, exist_ok=True)
            self._fetch(address, stage, cancel)
            self._auth.git.run(stage, "config", SOURCE_KEY, address)
            self._auth.git.run(stage, "config", TRUSTED_KEY, "false")
            with self._auth._lock:
                if cancel.is_set():
                    raise AddError("cancelled", "the install was cancelled")
                name = base = folder_name(address)
                n = 1
                while self.named(name) or (folder / name).exists():
                    n += 1
                    name = f"{base}-{n}"
                move_folder(stage, folder / name)   # whole, and already marked
            return name
        finally:
            if stage.exists():
                _remove(stage)
            with self._lock:
                del self._going[place]

    def _fetch(self, address: str, stage: Path, cancel: threading.Event) -> None:
        """The repository at `address` in `stage`, with the one scenario that loads in it."""
        try:
            self._auth.git.clone(address, stage, cancel)
        except CloneCancelled:
            raise AddError("cancelled", "the install was cancelled") from None
        except CloneFailed as e:
            if e.missing:
                raise AddError("not_found", "there is no repository at that address, or no access to it") from None
            raise AddError("failed", f"the install did not finish: {e}") from None
        files = [p for p in stage.glob("*.yaml") if p.is_file()]
        if len(files) != 1:
            raise AddError("no_scenario", "the repository holds no scenario")
        try:
            load_scenario(files[0])
        except (ScenarioError, UnicodeDecodeError) as e:
            raise AddError("no_scenario", f"the repository holds no scenario that loads: {e}") from None

    def cancel(self, text: str) -> None:
        """End the install of `text`, if one is going."""
        address = address_of(text)
        with self._lock:
            going = self._going.get(_place(address)) if address else None
        if going is not None:
            going.set()

    def close(self) -> None:
        """The daemon ends: so do the installs, and none begins."""
        with self._lock:
            self._closed = True
            going = list(self._going.values())
        for cancel in going:
            cancel.set()
