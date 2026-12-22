# PlayLikeMe - the scenario file format
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The scenario file format (YAML). Versioned: see design.md, Compatibility."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt, StrictInt, model_validator

from playlikeme.scenario.launch import Launch

SCHEMA_VERSION = 1


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)


class NodeRef(_Strict):
    node: str
    major: int = 1
    params: dict = {}
    as_: str | None = Field(None, alias="as", pattern=r"^[a-z][a-z0-9_]*$")
    irreversible: bool = False


class Expect(_Strict):
    state: str
    timeout_ms: int = Field(5000, gt=0)
    on_timeout: Literal["pause", "continue"] = "pause"   # continue: back to the state's events
    retry_after_irreversible: bool = False   # accept that continue may commit an irreversible action twice


class Humanize(_Strict):
    """How input is humanised. Every value is a setting; none is fixed in code."""
    jitter_px: int = Field(3, ge=0)                     # click spread around the target
    jitter_center_bias: float = Field(0.7, gt=0, le=1)  # r = radius * sqrt(U) * bias
    move_ms: tuple[int, int] = (90, 850)                # clamp of a pointer move's duration
    move_log_scale: bool = True                         # duration grows with log2(distance + 1)
    path: Literal["straight", "bow"] = "straight"
    bow: float = Field(0.035, ge=0, le=0.5)             # bow height as a share of the distance
    overshoot_chance: float = Field(0.0, ge=0, le=1)
    overshoot_px: tuple[int, int] = (4, 14)
    dwell_ms: tuple[int, int] = (60, 550)               # before pressing
    hold_ms: tuple[int, int] = (95, 135)                # between press and release, of a button or a key
    step_ms: tuple[int, int] = (7, 11)                  # between move events
    wheel_gap_ms: tuple[int, int] = (22, 50)
    extra_pause_chance: float = Field(0.07, ge=0, le=1)
    extra_pause_ms: tuple[int, int] = (250, 900)

    @model_validator(mode="after")
    def ranges(self):
        caps = {"move_ms": (0, 5000), "overshoot_px": (0, 100), "dwell_ms": (0, 5000), "hold_ms": (0, 5000),
                "step_ms": (1, 100), "wheel_gap_ms": (0, 1000), "extra_pause_ms": (0, 5000)}
        for name, (floor, cap) in caps.items():
            lo, hi = getattr(self, name)
            if not floor <= lo <= hi <= cap:
                raise ValueError(f"{name} must be [low, high] with {floor} <= low <= high <= {cap}")
        return self


class Samples(_Strict):
    """Near misses: a condition scored within `near_miss` under its bar. `dir`, `keep` and
    `per_node_ms` named a folder of near-miss crops nobody could see; it went (docs/design.md,
    What the engine stores). Deprecated: still read, they do nothing."""
    dir: str | None = None
    near_miss: float = Field(0.15, gt=0, le=1)
    keep: int = Field(500, ge=1)
    per_node_ms: int = Field(1000, ge=0)


class FrameKeep(_Strict):
    around_blocking: int = Field(10, ge=0)   # frames kept before and after a step that held up the run
    around_warning: int = Field(0, ge=0)     # before and after a warning that did not (0: only that step's frame)


class Settings(_Strict):
    humanize: Humanize = Humanize()
    resume_after_idle_ms: int = Field(60000, ge=0)   # the user's own setting
    max_recovery_attempts: int = Field(3, ge=0)      # on_unknown events per unknown spell
    samples: Samples = Samples()
    incidents_keep: int = Field(30, ge=1)   # deprecated, does nothing: incidents go with their run
    frames: FrameKeep = FrameKeep()


class Event(_Strict):
    id: str
    type: Literal["trigger", "screen"] = "screen"
    operator: Literal["and", "or"] = "and"
    conditions: list[NodeRef] = Field(min_length=1)
    actions: list[NodeRef] = []
    keep_detecting: bool = False
    cooldown_ms: int = Field(0, ge=0)
    enabled: bool = True
    expect: Expect | None = None
    delay_after_ms: tuple[int, int] = (0, 0)   # hold further input for a random time in this range
    settle_ms: int = Field(0, ge=0)            # irreversible: keep re-checking fresh frames this long


class State(_Strict):
    identify: list[NodeRef] = Field(min_length=1)
    perceive: list[NodeRef] = []   # read once per step; every event sees the results
    events: list[Event] = []


class Counter(_Strict):
    name: str
    default: float = 0


class CollectionDecl(_Strict):
    name: str = Field(pattern=r"^[a-z][a-z0-9_]*$")


class FlagDecl(_Strict):
    name: str = Field(pattern=r"^[a-z][a-z0-9_]*$")
    default: bool = False


class Limits(_Strict):
    unknown_grace_ms: int = Field(3000, ge=0)
    stuck_repeats: int = Field(5, ge=2)
    frame_stall_ms: int = Field(5000, gt=0)


class Scenario(_Strict):
    schema_version: StrictInt = Field(ge=1)
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]*$")
    name: str
    requires: str | None = None
    viewport: tuple[PositiveInt, PositiveInt]          # the recorded view, device pixels
    scale: float | None = Field(None, gt=0, le=8)      # the pixel density it was recorded at
    launch: Launch | None = None                       # which page to open and how large (scenario/launch.py)
    templates: str = "templates"
    counters: list[Counter] = []
    collections: list[CollectionDecl] = []
    flags: list[FlagDecl] = []
    states: dict[str, State]           # none yet: a new scenario, which can only observe
    global_events: list[Event] = []
    on_unknown: list[Event] = []   # reversible recovery tried on screens no state matches
    limits: Limits = Limits()
    settings: Settings = Settings()
