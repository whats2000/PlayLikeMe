# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""An in-process fan-out. A publisher never waits for a subscriber: each
subscriber has a bounded queue that drops its oldest item when full, and is
told how many it missed by a ``{"type": "gap"}`` item before the next one."""
import threading
from collections import deque


class Subscription:
    def __init__(self, bus: "Bus", maxsize: int):
        if maxsize < 1:
            raise ValueError("maxsize must be at least 1")
        self._bus = bus
        self._items: deque[dict] = deque()
        self._maxsize = maxsize
        self._dropped = 0
        self._closed = False
        self._cond = threading.Condition()

    def _put(self, item: dict) -> None:
        with self._cond:
            if self._closed:
                return
            self._items.append(item)
            if len(self._items) > self._maxsize:
                self._items.popleft()
                self._dropped += 1
            self._cond.notify()

    def get(self, timeout: float | None = None) -> dict | None:
        """The next item, or None if there is none within `timeout` (0 polls),
        or the subscription is closed."""
        with self._cond:
            self._cond.wait_for(lambda: self._items or self._dropped or self._closed, timeout)
            if self._closed:
                return None
            if self._dropped:
                n, self._dropped = self._dropped, 0
                return {"type": "gap", "dropped": n}
            return self._items.popleft() if self._items else None

    def close(self) -> None:
        self._bus._remove(self)
        with self._cond:
            self._closed = True
            self._items.clear()
            self._cond.notify_all()


class Bus:
    def __init__(self):
        self._lock = threading.Lock()
        self._subs: list[Subscription] = []

    def publish(self, item: dict) -> None:
        """Hand `item` to every subscriber. Never blocks on a reader."""
        with self._lock:
            subs = list(self._subs)
        for s in subs:
            s._put(item)

    def subscribe(self, maxsize: int = 256) -> Subscription:
        s = Subscription(self, maxsize)
        with self._lock:
            self._subs.append(s)
        return s

    def subscriber_count(self) -> int:
        with self._lock:
            return len(self._subs)

    def _remove(self, s: Subscription) -> None:
        with self._lock:
            if s in self._subs:
                self._subs.remove(s)
