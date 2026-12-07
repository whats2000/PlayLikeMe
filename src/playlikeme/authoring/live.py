# PlayLikeMe - authoring
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Going live: types for the author's switch to a new version."""
from dataclasses import dataclass
from typing import Any

from playlikeme.store.git import StoreError


class Pinned(StoreError):
    pass


@dataclass(frozen=True)
class LiveState:
    live: int                  # the version the attached runner runs, else main's version
    going_live: int | None     # a version waiting for the runner's next safe point
    pinned: int | None


@dataclass
class _Pending:
    version: int
    draft: int | None
    loaded: Any


@dataclass
class _Runtime:
    """What the core knows about the runner attached to one scenario."""
    runner: Any = None
    run_id: str | None = None
    running: int = 0
    pending: _Pending | None = None
