# PlayLikeMe - the node registry
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Nodes register by id and major version; scenarios resolve them the same way."""
import importlib
import re

from playlikeme.i18n import LANGS, strings
from playlikeme.nodes.protocol import Node

_ID = re.compile(r"^(core|local)\.[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$")
_SEMVER = re.compile(r"^\d+\.\d+\.\d+$")
_NODES: dict[tuple[str, int], type[Node]] = {}
_core_loaded = False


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
    key = (spec.id, spec.major)
    if key in _NODES:
        raise ValueError(f"{spec.id} major {spec.major} is already registered")
    if spec.id.startswith("core."):
        needed = [f"node.{spec.id}.title"] + [f"node.{spec.id}.param.{field.alias or name}"
                                               for name, field in spec.params.model_fields.items()]
        for lang in LANGS:
            missing = [k for k in needed if k not in strings(lang)]
            if missing:
                raise ValueError(f"{spec.id}: missing {', '.join(missing)} in {lang}.json")
    _NODES[key] = cls
    return cls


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
