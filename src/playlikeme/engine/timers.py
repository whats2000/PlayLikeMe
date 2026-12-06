# PlayLikeMe - timers that trigger events after an interval
# Copyright (C) 2026 whats2000
#
# Adapted from Klick'r (Smart AutoClicker)
#   https://github.com/Nain57/Smart-AutoClicker
#   core/smart/processing/src/main/java/com/buzbuz/smartautoclicker/core/processing/data/processor/state/TimersState.kt, commit 699bff818519bc418addb7f0bdad5fbfb6c3f720
#   Copyright (C) 2024 Kevin Buzeau
# Changes (2026-12-07): ported from Kotlin to Python; keyed by node ref
#   instead of condition id; time comes from the engine clock.
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Timers, as in Klick'r: every timer starts when the run starts, fires once
its end time has passed, then restarts from that moment or disables itself."""


class Timers:
    def __init__(self):
        self._end: dict[int, int] = {}

    def start(self, timers: dict[int, int], now_ms: int) -> None:
        """timers: ref id -> interval. Called when processing starts."""
        self._end = {key: now_ms + every for key, every in timers.items()}

    def stop(self) -> None:
        self._end.clear()

    def end_ms(self, key: int) -> int | None:
        return self._end.get(key)

    def restart(self, key: int, every_ms: int, now_ms: int) -> None:
        self._end[key] = now_ms + every_ms

    def disable(self, key: int) -> None:
        self._end.pop(key, None)


class TimerSlot:
    """The one timer a core.timer node owns."""

    def __init__(self, timers: Timers, key: int, now_ms: int):
        self._t, self._key, self.now_ms = timers, key, now_ms

    def end_ms(self) -> int | None:
        return self._t.end_ms(self._key)

    def restart(self, every_ms: int) -> None:
        self._t.restart(self._key, every_ms, self.now_ms)

    def disable(self) -> None:
        self._t.disable(self._key)
