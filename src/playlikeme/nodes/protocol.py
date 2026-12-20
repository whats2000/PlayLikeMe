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
    bar: float | None = None      # the threshold the score was compared with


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


def _xy(p: Point) -> list[int]:
    return [int(p.x), int(p.y)]


class InputHandle:
    """Gestures only: an action node can send input but not capture or detach.
    With humanise settings, each gesture is planned (path, dwell, hold) and the
    backend carries the plan out. What was sent is written to `sent`, in frame pixels."""

    def __init__(self, backend, humanize=None, rng: random.Random | None = None,
                 sent: list[dict] | None = None):
        self._b = backend
        self._sent = sent if sent is not None else []
        self._h = humanize
        self._rng = rng or random.Random(0)

    def click(self, p: Point, button: str = "left") -> None:
        if self._h is None:
            self._b.click(p, button)
        else:
            from playlikeme.engine.humanize import GesturePlan, click_timing, plan_path
            start = getattr(self._b, "pointer", None) or p
            dwell, hold = click_timing(self._h, self._rng)
            self._b.click(p, button, plan=GesturePlan(plan_path(start, p, self._h, self._rng), dwell, hold))
        self._sent.append({"kind": "click", "at": _xy(p)})

    def drag(self, a: Point, b: Point) -> None:
        if self._h is None:
            self._b.drag(a, b)
        else:
            from playlikeme.engine.humanize import GesturePlan, plan_path
            self._b.drag(a, b, plan=GesturePlan(plan_path(a, b, self._h, self._rng)))
        self._sent.append({"kind": "drag", "at": _xy(a), "to": _xy(b)})

    def wheel(self, p: Point, dy: int) -> None:
        """dy in wheel units: 120 per notch, positive scrolls down."""
        if self._h is None:
            self._b.wheel(p, dy)
        else:
            from playlikeme.engine.humanize import GesturePlan, plan_path
            start = getattr(self._b, "pointer", None) or p
            notches = max(1, abs(dy) // 120)
            gaps = [int(round(self._rng.uniform(*self._h.wheel_gap_ms))) for _ in range(notches)]
            self._b.wheel(p, dy, plan=GesturePlan(plan_path(start, p, self._h, self._rng), gaps_ms=gaps))
        self._sent.append({"kind": "wheel", "at": _xy(p), "notches": round(dy / 120)})

    def key(self, k: str) -> None:
        if self._h is None:
            self._b.key(k)
        else:
            from playlikeme.engine.humanize import GesturePlan, hold_time
            self._b.key(k, plan=GesturePlan(hold_ms=hold_time(self._h, self._rng)))
        self._sent.append({"kind": "key", "key": k})


class _ReadOnlyValues:
    def __init__(self, values: Values, node_id: str):
        self._v, self._id = values, node_id

    def get(self, name: str) -> float:
        return self._v.get(name)

    def set(self, name: str, value: float) -> None:
        raise EffectNotDeclared(f"{self._id} is not an action and cannot write values")

    def collection(self, name: str) -> tuple:
        return tuple(self._v.collection(name))

    def flag(self, name: str) -> bool:
        return self._v.flag(name)


class NodeContext:
    """What a node may touch during one call: only what its effects allow."""

    def __init__(self, spec: NodeSpec, frame: Frame | None, templates, values: Values,
                 results: dict[str, Result], backend=None, rng: random.Random | None = None,
                 viewport: tuple[int, int] | None = None, memory: dict | None = None,
                 item=None, run_child=None, previous_frame: Frame | None = None, humanize=None,
                 timer=None, local_now=None, sent: list[dict] | None = None,
                 input_frame: Frame | None = None):
        self.spec = spec
        self._frame = frame
        self.templates = templates
        self.results = results
        self.rng = rng or random.Random(0)
        self._backend = backend
        self._sent = sent                       # where the input it sends is recorded, if anywhere
        self.viewport: tuple[int, int] | None = viewport  # input outside it is refused
        self.memory: dict = memory if memory is not None else {}  # kept per node ref across frames
        self.item = item                        # the list item being read, for anchor: item
        self.previous_frame = previous_frame    # the previous step's frame
        self.input_frame = input_frame          # the frame the last input was decided on
        self._run_child = run_child
        self.humanize = humanize                # the scenario's Humanize settings, if any
        self.timer = timer                      # this ref's timer (core.timer), if any
        self.local_now = local_now              # wall-clock local time of this step, if known
        self.values = values if spec.kind is Kind.ACTION else _ReadOnlyValues(values, spec.id)

    @property
    def frame(self) -> Frame:
        if Effect.READ_SCREEN not in self.spec.effects:
            raise EffectNotDeclared(f"{self.spec.id} does not declare read_screen")
        if self._frame is None:
            raise EffectNotDeclared(f"{self.spec.id} was given no frame")
        return self._frame

    def run_child(self, ref, item=None, results: dict | None = None) -> Result:
        """Run a child node (a field of core.each, a check of core.count_true)
        with item as the current item. Children never get more capabilities
        than their parent, and never input."""
        if self._run_child is None:
            raise EffectNotDeclared(f"{self.spec.id} cannot run child nodes here")
        return self._run_child(ref, item, results)

    @property
    def input(self) -> InputHandle:
        if Effect.SEND_INPUT not in self.spec.effects:
            raise EffectNotDeclared(f"{self.spec.id} does not declare send_input")
        if self._backend is None:
            raise EffectNotDeclared(f"{self.spec.id} may not send input now")
        return InputHandle(self._backend, self.humanize, self.rng, self._sent)


class Node:
    spec: ClassVar[NodeSpec]
    # Parameter fields the loader checks against the scenario's files and counters.
    template_fields: ClassVar[tuple[str, ...]] = ()
    glyph_fields: ClassVar[tuple[str, ...]] = ()
    counter_fields: ClassVar[tuple[str, ...]] = ()
    collection_fields: ClassVar[tuple[str, ...]] = ()
    flag_fields: ClassVar[tuple[str, ...]] = ()
    child_fields: ClassVar[tuple[str, ...]] = ()   # parameters holding child node refs
    item_scope: ClassVar[bool] = False             # children run once per item (anchor: item)
    source_fields: ClassVar[tuple[str, ...]] = ()  # must name a core.preprocess result

    def run(self, ctx: NodeContext, params: BaseModel) -> Result:
        raise NotImplementedError
