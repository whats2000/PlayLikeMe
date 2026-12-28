# PlayLikeMe - a scenario's own nodes
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A scenario may bring nodes of its own, `local.<name>`, in its `nodes/` folder: ordinary Python that
runs with the person's rights, so it is imported only when they said the scenario is trusted. That
is a `Code`, which whoever loads the scenario has to pass: without one its nodes are accepted
unexamined, and running one is refused.

Every version is imported by itself, from its own folder, so two scenarios, and two versions of one,
can use the same names."""
import hashlib
import importlib
import importlib.util
import logging
import sys
import threading
import traceback
from dataclasses import dataclass, field
from pathlib import Path

from pydantic import BaseModel, ConfigDict

from playlikeme.nodes.protocol import Kind, Node, NodeSpec
from playlikeme.nodes.registry import UnknownNode, collecting, resolve

log = logging.getLogger(__name__)

FOLDER = "nodes"
_PREFIX = "playlikeme_local_"
LEFT_OUT = {"__pycache__", ".pytest_cache"}   # what running it leaves there: no part of the scenario
_lock = threading.RLock()        # imports share sys.modules and sys.path: one at a time
_imported: dict[tuple[str, str], dict[tuple[str, int], type[Node]]] = {}   # (folder, packages) -> its nodes


@dataclass(frozen=True)
class Code:
    """The scenario is trusted: its own code may run. `packages`: the folder of those it asked for."""
    packages: Path | None = None


class CodeError(Exception):
    """The scenario's own code does not load; the message says where and why."""


class NotTrusted(Exception):
    """A node of a scenario nobody trusted yet was to run."""


def code_files(root: Path) -> list[Path]:
    """Every file of the scenario's `nodes/` folder, in name order."""
    folder = Path(root) / FOLDER
    if not folder.is_dir():
        return []
    return sorted((p for p in folder.rglob("*") if p.is_file()
                   and not LEFT_OUT.intersection(p.relative_to(folder).parts)),
                  key=lambda p: p.relative_to(folder).as_posix())


def has_code(root: Path) -> bool:
    return bool(code_files(root))


class _Anything(BaseModel):
    model_config = ConfigDict(extra="allow")


class Unexamined(Node):
    """Stands for a node whose code was not looked at: what it is and takes is not known."""
    spec = NodeSpec(id="local.unexamined", version="0.0.0", kind=Kind.CONDITION, effects=frozenset(), params=_Anything)

    def run(self, ctx, params):
        raise NotTrusted("this scenario is not trusted yet: its own nodes do not run")


@dataclass(frozen=True)
class Nodes:
    """The nodes one loaded scenario may use: the built-in ones, and its own when it has any."""
    own: dict[tuple[str, int], type[Node]] = field(default_factory=dict)
    unexamined: bool = False     # it has code that was not looked at

    def resolve(self, node_id: str, major: int) -> type[Node]:
        if (cls := self.own.get((node_id, major))) is not None:
            return cls
        try:
            return resolve(node_id, major)
        except UnknownNode:
            if self.unexamined and node_id.startswith("local."):
                return Unexamined
            raise


BUILT_IN = Nodes()


def nodes_of(root: Path, code: Code | None) -> Nodes:
    """The nodes the scenario in `root` may use. Its code is imported only with a `Code`."""
    if not has_code(root):
        return BUILT_IN
    if code is None:
        return Nodes(unexamined=True)
    if not (Path(root) / FOLDER / "__init__.py").is_file():
        return BUILT_IN      # nothing to import: a node it names is unknown, and is said to be
    return Nodes(_import(Path(root).resolve(), code))


def _import(root: Path, code: Code) -> dict[tuple[str, int], type[Node]]:
    key = (str(root), str(code.packages or ""))
    with _lock:
        if key in _imported:
            return _imported[key]
        if code.packages is not None and str(code.packages) not in sys.path:
            sys.path.append(str(code.packages))    # last: the engine's own come first
            importlib.invalidate_caches()
        name = _package(key)
        folder = root / FOLDER
        spec = importlib.util.spec_from_file_location(name, folder / "__init__.py",
                                                      submodule_search_locations=[str(folder)])
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        try:
            with collecting() as own:
                spec.loader.exec_module(module)
        except (Exception, SystemExit) as e:
            _forget_modules(name)
            log.info("the nodes of %s do not load", root, exc_info=e)
            raise CodeError(_where(e, folder)) from None
        _imported[key] = own
        return own


def _package(key: tuple[str, str]) -> str:
    """The name its modules go by in this process."""
    return _PREFIX + hashlib.sha256("\n".join(key).encode()).hexdigest()[:16]


def _where(e: BaseException, folder: Path) -> str:
    """File, line and error of the innermost line of the scenario's own code."""
    at = None
    if isinstance(e, SyntaxError) and e.filename:
        at = (e.filename, e.lineno)
    for f in traceback.extract_tb(e.__traceback__):
        if at is None or not isinstance(e, SyntaxError):
            if Path(f.filename).is_relative_to(folder):
                at = (f.filename, f.lineno)
    said = " ".join((e.msg if isinstance(e, SyntaxError) else str(e)).split())
    what = f"{type(e).__name__}: {said}" if said else type(e).__name__
    if at is None:
        return f"{FOLDER}/: {what}"
    file, line = Path(at[0]), at[1]
    name = file.relative_to(folder.parent).as_posix() if file.is_relative_to(folder) else file.name
    return f"{name} line {line}: {what}"


def line_of(e: BaseException) -> str | None:
    """Where in a scenario's own code `e` was raised (`nodes/choose.py:12`); None when elsewhere."""
    at = None
    for frame, line in traceback.walk_tb(e.__traceback__):
        name = str(frame.f_globals.get("__name__", ""))
        if name.startswith(_PREFIX):
            parts = name.split(".")[1:]
            at = f"{'/'.join([FOLDER, *parts]) + '.py' if parts else FOLDER + '/__init__.py'}:{line}"
    return at


def _forget_modules(name: str) -> None:
    for m in [m for m in sys.modules if m == name or m.startswith(name + ".")]:
        del sys.modules[m]


def forget(root: Path) -> None:
    """The version in `root` is deleted: so is what was imported from it."""
    with _lock:
        for key in [k for k in _imported if k[0] == str(Path(root).resolve())]:
            del _imported[key]
            _forget_modules(_package(key))
