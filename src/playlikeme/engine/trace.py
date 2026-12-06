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


class Trace:
    def __init__(self, capacity: int = 200):
        self._entries: deque[TraceEntry] = deque(maxlen=capacity)

    def add(self, t_ms: int, seq: int, state: str | None, kind: str, **detail) -> None:
        self._entries.append(TraceEntry(t_ms, seq, state, kind, detail))

    def entries(self) -> list[TraceEntry]:
        return list(self._entries)
