# PlayLikeMe - clocks, real and fake
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Clocks. The engine never reads the time directly, so tests control it.

now_ms is monotonic and drives timeouts and timers; local_now is the wall
clock in local time, for nodes that care what time of day it is."""
import time
from datetime import datetime, timedelta
from typing import Protocol


class Clock(Protocol):
    def now_ms(self) -> int: ...

    def local_now(self) -> datetime: ...


class SystemClock:
    def now_ms(self) -> int:
        return time.monotonic_ns() // 1_000_000

    def local_now(self) -> datetime:
        return datetime.now()


class FakeClock:
    """Starts at start_ms and, for local time, at local_start; both move together."""

    def __init__(self, start_ms: int = 0, local_start: datetime = datetime(2026, 1, 5)):
        self._start = self._now = start_ms
        self._local_start = local_start

    def now_ms(self) -> int:
        return self._now

    def local_now(self) -> datetime:
        return self._local_start + timedelta(milliseconds=self._now - self._start)

    def advance(self, ms: int) -> None:
        self._now += ms
