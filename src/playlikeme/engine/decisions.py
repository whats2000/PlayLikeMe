# PlayLikeMe - what the engine checked on each step, and why
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Decision records: for every event the engine considered on a step, each
condition's verdict, value, score and box, and the condition that stopped it.
Observation only: recording never changes what fires."""
from dataclasses import dataclass
from enum import Enum

from playlikeme.nodes.protocol import Result, Verdict

_VALUE_CHARS = 80


class Check(Enum):
    TRUE = "true"
    FALSE = "false"
    UNKNOWN = "unknown"
    NOT_REACHED = "not_reached"


@dataclass(frozen=True)
class ConditionRecord:
    index: int
    node: str
    as_: str | None
    check: Check
    value: str | None = None        # repr of Result.value, cut to 80 characters
    score: float | None = None      # the first evidence's score
    bar: float | None = None
    region: tuple[int, int, int, int] | None = None   # the first evidence's region, x y w h


@dataclass(frozen=True)
class EventRecord:
    event_id: str
    kind: str                       # "trigger" | "screen"
    outcome: str                    # "fired" | "blocked" | "not_reached" | "cooling" | "disabled" | "error"
    blocker: int | None = None      # index of the condition that ended the chain
    conditions: tuple[ConditionRecord, ...] = ()


_CHECKS = {Verdict.TRUE: Check.TRUE, Verdict.FALSE: Check.FALSE, Verdict.UNKNOWN: Check.UNKNOWN}


def condition_record(index: int, node: str, as_: str | None, result: Result) -> ConditionRecord:
    value = None if result.value is None else repr(result.value)[:_VALUE_CHARS]
    first = result.evidence[0] if result.evidence else None
    region = None
    if first is not None and first.region is not None:
        r = first.region
        region = (int(r.x), int(r.y), int(r.w), int(r.h))
    return ConditionRecord(index, node, as_, _CHECKS[result.verdict], value,
                           None if first is None or first.score is None else float(first.score),
                           None if first is None or first.bar is None else float(first.bar),
                           region)


def not_reached(index: int, node: str, as_: str | None) -> ConditionRecord:
    return ConditionRecord(index, node, as_, Check.NOT_REACHED)


def to_json(r: EventRecord) -> dict:
    return {
        "event_id": r.event_id,
        "kind": r.kind,
        "outcome": r.outcome,
        "blocker": r.blocker,
        "conditions": [{
            "index": c.index, "node": c.node, "as": c.as_, "check": c.check.value,
            "value": c.value, "score": c.score, "bar": c.bar,
            "region": list(c.region) if c.region is not None else None,
        } for c in r.conditions],
    }
