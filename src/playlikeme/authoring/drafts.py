# PlayLikeMe - authoring
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Draft types."""
from dataclasses import dataclass
from typing import Literal

from playlikeme.store.git import StoreError

Patch = dict[str, bytes | str | None]


class ProposeError(StoreError):
    pass


@dataclass(frozen=True)
class Author:
    kind: Literal["agent", "author"]
    name: str


@dataclass(frozen=True)
class Draft:
    n: int
    ref: str
    author: Author
    reason: str
    incident: str | None
    base_version: int
    state: Literal["pending", "going_live", "live", "superseded", "rejected"]
    verify: dict | None
    reject: dict | None              # {"note", "at"} once sent back; "at" is missing on older records
    replaced_by: int | None = None   # the newer draft that replaced it while it waited
    archived_at: str | None = None   # when it was sent back or replaced; None on older records
    archived: bool = False           # sent back, or replaced: only deleting it from there removes it
