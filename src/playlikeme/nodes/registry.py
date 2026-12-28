# PlayLikeMe - the node registry
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Nodes register by id and major version; scenarios resolve them the same way. The built-in ones are
in one registry. A scenario's own (`local.<name>`) are collected apart while its code is imported
(nodes/local.py), so each version of each scenario sees only its own."""
import importlib
import re
import threading
from collections.abc import Iterator
from contextlib import contextmanager

from playlikeme.i18n import LANGS, strings
from playlikeme.nodes.protocol import Node

_ID = re.compile(r"^(core|local)\.[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$")
_SEMVER = re.compile(r"^\d+\.\d+\.\d+$")
_NODES: dict[tuple[str, int], type[Node]] = {}
_core_loaded = False
_collecting = threading.local()   # .own: where nodes registered on this thread go meanwhile


class UnknownNode(Exception):
    def __init__(self, node_id: str, major: int):
        super().__init__(f"unknown node {node_id} (major {major})")
        self.node_id, self.major = node_id, major


def register(cls: type[Node]) -> type[Node]:
    spec = cls.spec
    if not _ID.match(spec.id):
        raise ValueError(f"bad node id {spec.id!r}")
    if not _SEMVER.match(spec.version):
        raise ValueError(f"bad version {spec.version!r} for {spec.id}: use MAJOR.MINOR.PATCH")
    own = getattr(_collecting, "own", None)
    if own is not None and not spec.id.startswith("local."):
        raise ValueError(f"{spec.id}: a scenario's own node is named local.<name>")
    nodes = _NODES if own is None else own
    key = (spec.id, spec.major)
    if key in nodes:
        raise ValueError(f"{spec.id} major {spec.major} is already registered")
    if spec.id.startswith("core."):
        needed = [f"node.{spec.id}.title"] + [f"node.{spec.id}.param.{field.alias or name}"
                                               for name, field in spec.params.model_fields.items()]
        for lang in LANGS:
            missing = [k for k in needed if k not in strings(lang)]
            if missing:
                raise ValueError(f"{spec.id}: missing {', '.join(missing)} in {lang}.json")
    nodes[key] = cls
    return cls


@contextmanager
def collecting() -> Iterator[dict[tuple[str, int], type[Node]]]:
    """What registers on this thread meanwhile is a scenario's own, and is in the answer only."""
    _load_core()
    before, _collecting.own = getattr(_collecting, "own", None), {}
    try:
        yield _collecting.own
    finally:
        _collecting.own = before


def _load_core() -> None:
    global _core_loaded
    if not _core_loaded:
        _core_loaded = True
        importlib.import_module("playlikeme.nodes.core")


def resolve(node_id: str, major: int) -> type[Node]:
    _load_core()
    try:
        return _NODES[(node_id, major)]
    except KeyError:
        raise UnknownNode(node_id, major) from None


def all_nodes() -> list[type[Node]]:
    _load_core()
    return list(_NODES.values())
