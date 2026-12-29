# PlayLikeMe - authoring
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""What the panel and the agent read. Plain values; no view writes."""
from dataclasses import dataclass, field

from playlikeme.authoring.drafts import Draft
from playlikeme.authoring.live import LiveState
from playlikeme.store.marks import KeptMark


@dataclass(frozen=True)
class RunSummary:
    time_ms: int
    stops: int
    dwell_ms: dict[str, int]


@dataclass(frozen=True)
class ScenarioStatus:
    id: str
    live: LiveState
    run: str | None
    run_status: str | None
    state: str | None
    last_decisions: list[dict]
    summary: RunSummary | None
    source: str | None = None   # the address it came from; None: made here
    trusted: bool = True        # False: from somewhere else, and it does not run until the person trusts it
    bin: bool = True            # False: its disk has no recycle bin, so deleting it cannot be undone
    code: bool = False          # the live version has code of its own (`nodes/`)


@dataclass(frozen=True)
class StepView:
    run: str
    seq: int
    state: str | None
    version: int | None
    rules: list[dict]
    fired: list[str]
    values: dict | None
    frame: str | None


@dataclass(frozen=True)
class IncidentView:
    id: str
    kind: str
    reason: str
    state: str | None
    expected: str | None
    frames: list[str]
    frames_after: list[str]
    evidence: list[dict]
    trace: list[dict]
    scenario_version: str
    version: int | None
    nodes: dict[str, str]
    feedback: list[dict]
    mode: str | None = None
    # the steps from the last recognised screen to the pause (engine/story.py); [] when unknown
    story: list[dict] = field(default_factory=list)


@dataclass(frozen=True)
class ScenarioView:
    id: str
    ref: str
    yaml: str
    graph: dict
    edges: list[tuple[str, str, str]]


@dataclass(frozen=True)
class MarkView:
    sample: KeptMark
    score: float | None
    bar: float | None = None   # the live version's bar on this template (its first match node)


@dataclass(frozen=True)
class PendingItem:
    scenario: str
    draft: Draft
