# PlayLikeMe - why a run paused
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Why a run paused. Every pause carries one plain sentence."""
from dataclasses import dataclass
from enum import StrEnum


class IncidentKind(StrEnum):
    UNKNOWN_STATE = "unknown_state"
    TRANSITION_TIMEOUT = "transition_timeout"
    STUCK = "stuck"
    CAPTURE_STALLED = "capture_stalled"
    VIEWPORT_MISMATCH = "viewport_mismatch"


@dataclass(frozen=True)
class Pause:
    kind: IncidentKind
    reason: str
