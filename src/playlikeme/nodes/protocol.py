# PlayLikeMe - the node protocol
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The node protocol. Built-in and contributed nodes implement it alike."""
import random
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any, ClassVar, Protocol

import numpy as np
from pydantic import BaseModel

from playlikeme.frame import Frame
from playlikeme.geometry import Point, Rect

PROTOCOL_VERSION = 1


class Kind(StrEnum):
    CONDITION = "condition"    # returns a verdict
    PERCEPTION = "perception"  # returns a value
    ACTION = "action"          # acts


class Effect(StrEnum):
    READ_SCREEN = "read_screen"
    SEND_INPUT = "send_input"
    IRREVERSIBLE = "irreversible"
    INPUT_LOCK = "input_lock"


class Verdict(StrEnum):
    TRUE = "true"
    FALSE = "false"
    UNKNOWN = "unknown"


@dataclass
class Evidence:
    """What a node looked at; feeds incidents, the editor's previews and the agent."""
    node: str
    region: Rect | None
    score: float | None
    note: str = ""
    crop: np.ndarray | None = None


@dataclass
class Result:
    verdict: Verdict
    value: Any = None
    confidence: float = 0.0
    position: Point | None = None
    evidence: list[Evidence] = field(default_factory=list)


@dataclass(frozen=True)
class NodeSpec:
    id: str
    version: str
    kind: Kind
    effects: frozenset[Effect]
    params: type[BaseModel]
    budget_ms: int = 50
    adapted_from: str | None = None

    @property
    def major(self) -> int:
        return int(self.version.split(".")[0])


class EffectNotDeclared(Exception):
    """A node used a capability its spec does not declare."""


class Values(Protocol):
    def get(self, name: str) -> float: ...
    def set(self, name: str, value: float) -> None: ...


class InputHandle:
    """Gestures only: an action node can send input but not capture or detach."""

    def __init__(self, backend):
        self._b = backend

    def click(self, p: Point, button: str = "left") -> None:
        self._b.click(p, button)

    def drag(self, a: Point, b: Point) -> None:
        self._b.drag(a, b)

    def wheel(self, p: Point, dy: int) -> None:
        self._b.wheel(p, dy)

    def key(self, k: str) -> None:
        self._b.key(k)


class _ReadOnlyValues:
    def __init__(self, values: Values, node_id: str):
        self._v, self._id = values, node_id

    def get(self, name: str) -> float:
        return self._v.get(name)

    def set(self, name: str, value: float) -> None:
        raise EffectNotDeclared(f"{self._id} is not an action and cannot write values")


class NodeContext:
    """What a node may touch during one call: only what its effects allow."""

    def __init__(self, spec: NodeSpec, frame: Frame | None, templates, values: Values,
                 results: dict[str, Result], backend=None, rng: random.Random | None = None,
                 viewport: tuple[int, int] | None = None, memory: dict | None = None):
        self.spec = spec
        self._frame = frame
        self.templates = templates
        self.results = results
        self.rng = rng or random.Random(0)
        self._backend = backend
        self.viewport: tuple[int, int] | None = viewport  # input outside it is refused
        self.memory: dict = memory if memory is not None else {}  # kept per node ref across frames
        self.values = values if spec.kind is Kind.ACTION else _ReadOnlyValues(values, spec.id)

    @property
    def frame(self) -> Frame:
        if Effect.READ_SCREEN not in self.spec.effects:
            raise EffectNotDeclared(f"{self.spec.id} does not declare read_screen")
        if self._frame is None:
            raise EffectNotDeclared(f"{self.spec.id} was given no frame")
        return self._frame

    @property
    def input(self) -> InputHandle:
        if Effect.SEND_INPUT not in self.spec.effects:
            raise EffectNotDeclared(f"{self.spec.id} does not declare send_input")
        if self._backend is None:
            raise EffectNotDeclared(f"{self.spec.id} may not send input now")
        return InputHandle(self._backend)


class Node:
    spec: ClassVar[NodeSpec]
    # Parameter fields the loader checks against the scenario's files and counters.
    template_fields: ClassVar[tuple[str, ...]] = ()
    glyph_fields: ClassVar[tuple[str, ...]] = ()
    counter_fields: ClassVar[tuple[str, ...]] = ()
    source_fields: ClassVar[tuple[str, ...]] = ()  # must name a core.preprocess result

    def run(self, ctx: NodeContext, params: BaseModel) -> Result:
        raise NotImplementedError
