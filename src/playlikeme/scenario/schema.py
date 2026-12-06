# PlayLikeMe - the scenario file format
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The scenario file format (YAML). Versioned: see design.md, Compatibility."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt, StrictInt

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


class State(_Strict):
    identify: list[NodeRef] = Field(min_length=1)
    perceive: list[NodeRef] = []   # read once per step; every event sees the results
    events: list[Event] = []


class Counter(_Strict):
    name: str
    default: float = 0


class CollectionDecl(_Strict):
    name: str = Field(pattern=r"^[a-z][a-z0-9_]*$")


class Limits(_Strict):
    unknown_grace_ms: int = Field(3000, ge=0)
    stuck_repeats: int = Field(5, ge=2)
    frame_stall_ms: int = Field(5000, gt=0)


class Scenario(_Strict):
    schema_version: StrictInt = Field(ge=1)
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]*$")
    name: str
    requires: str | None = None
    viewport: tuple[PositiveInt, PositiveInt]
    templates: str = "templates"
    counters: list[Counter] = []
    collections: list[CollectionDecl] = []
    states: dict[str, State] = Field(min_length=1)
    global_events: list[Event] = []
    limits: Limits = Limits()
