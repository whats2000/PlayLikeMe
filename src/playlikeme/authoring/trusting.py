# PlayLikeMe - trusting a scenario from someone else
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A scenario that came from somewhere else does not run, and none of its code does, until the person
trusts it. Trusting installs the packages its own nodes ask for first, and is saved only when that
worked. Reading its code to decide is reading text: nothing here imports it."""
import ast
import threading
from pathlib import Path

from playlikeme.nodes.local import code_files
from playlikeme.store import packages
from playlikeme.store.git import StoreError

CODE_MAX = 256 * 1024       # a file of a scenario's code is shown up to this size


class NotTrustedYet(StoreError):
    status, code = 403, "untrusted"

    def __init__(self, scenario: str):
        super().__init__(f"{scenario} came from somewhere else and is not trusted yet: "
                         "a person has to trust it in the panel before it runs")


class _Going:
    def __init__(self):
        self.cancel, self.done = threading.Event(), threading.Event()
        self.error: BaseException | None = None


class Trusting:
    def __init__(self, auth):
        self._auth = auth
        self._lock = threading.Lock()
        self._going: dict[str, _Going] = {}
        self._closed = False

    def trust(self, scenario: str) -> None:
        """As long as its packages take. A second call meanwhile waits for the first one's end."""
        auth = self._auth
        repo = auth._repo(scenario)
        if repo.source is None:
            raise StoreError(f"{scenario} was made here: there is nothing to trust")
        with self._lock:
            if self._closed:
                raise packages.PackagesCancelled("the daemon is shutting down")
            mine = scenario not in self._going
            going = self._going.setdefault(scenario, _Going())
        if not mine:
            going.done.wait()
            if going.error is not None:
                raise going.error.with_traceback(None)
            return
        try:
            packages.install(auth.ws.packages_dir(scenario), auth.live_root(scenario), going.cancel)
            with auth._lock:
                if going.cancel.is_set():
                    raise packages.PackagesCancelled("cancelled")
                repo.trust(True)
        except BaseException as e:
            going.error = e
            raise
        finally:
            with self._lock:
                del self._going[scenario]
            going.done.set()

    def cancel(self, scenario: str, wait_s: float = 0) -> None:
        """End what `trust` is installing for it, if anything."""
        with self._lock:
            going = self._going.get(scenario)
        if going is not None:
            going.cancel.set()
            going.done.wait(wait_s)

    def close(self) -> None:
        """The daemon ends: so do the installs, and none begins."""
        with self._lock:
            self._closed = True
            going = list(self._going.values())
        for g in going:
            g.cancel.set()


def read_code(root: Path) -> dict:
    """The files of the scenario's `nodes/` folder as text (null: not text, or too long to show), and
    the lines each node's class is on."""
    files, nodes = [], []
    for p in code_files(root):
        name, raw = p.relative_to(root).as_posix(), None
        if p.stat().st_size <= CODE_MAX:
            raw = p.read_bytes()
        try:
            text = None if raw is None or b"\0" in raw else raw.decode("utf-8-sig").replace("\r\n", "\n")
        except UnicodeDecodeError:
            text = None
        files.append({"path": name, "text": text})
        if text is not None and p.suffix == ".py":
            nodes += [{"node": n, "file": name, "from": a, "to": b} for n, a, b in _classes(text)]
    return {"files": files, "nodes": nodes}


def _classes(text: str) -> list[tuple[str, int, int]]:
    """(node id, first line, last line) of each class whose `NodeSpec` names a `local.` id."""
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return []
    found = []
    for cls in (n for n in ast.walk(tree) if isinstance(n, ast.ClassDef)):
        for call in (n for n in ast.walk(cls) if isinstance(n, ast.Call)):
            named = call.func.id if isinstance(call.func, ast.Name) else getattr(call.func, "attr", None)
            if named != "NodeSpec":
                continue
            ids = [k.value for k in call.keywords if k.arg == "id"] or call.args[:1]
            if ids and isinstance(ids[0], ast.Constant) and str(ids[0].value).startswith("local."):
                first = min([cls.lineno, *(d.lineno for d in cls.decorator_list)])
                found.append((ids[0].value, first, cls.end_lineno))
                break
    return sorted(found, key=lambda x: x[1])
