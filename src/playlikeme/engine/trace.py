# PlayLikeMe - a bounded log of what the engine did
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The run trace: the recent history incidents and the live view are built from."""
from collections import deque
from dataclasses import dataclass, field


@dataclass
class TraceEntry:
    t_ms: int
    seq: int
    state: str | None
    kind: str
    detail: dict = field(default_factory=dict)


# Entries that say something went wrong or looked wrong (a refusal or a pause has
# its own entry and its own signal in the runner; an unknown screen counts only
# as a long streak, so unknown_while_holding is not here).
WARNING_KINDS = frozenset({
    "no_activity_signal", "timeout_continue", "listener_failed",
    "frame_store_failed", "run_log_failed", "samples_failed", "incident_failed",
})


class Trace:
    def __init__(self, capacity: int = 200):
        self._entries: deque[TraceEntry] = deque(maxlen=capacity)
        self.warnings = 0   # warning entries ever added

    def add(self, t_ms: int, seq: int, state: str | None, kind: str, counted: bool = True,
            **detail) -> None:
        """`counted` False: whoever adds it accounts for the warning itself."""
        self._entries.append(TraceEntry(t_ms, seq, state, kind, detail))
        if counted and kind in WARNING_KINDS:
            self.warnings += 1

    def entries(self) -> list[TraceEntry]:
        return list(self._entries)
