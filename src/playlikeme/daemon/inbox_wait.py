# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Who listens for the inbox: a mailbox (`playlikeme inbox wait|watch`) holds a long-poll
request on `GET /api/inbox/wait`. The panel says "the agent is listening" while one is held,
and for a few seconds after the last ends, since a mailbox asks again at once after each item."""
import logging
import threading
from typing import Callable

log = logging.getLogger(__name__)

LINGER_S = 5.0   # listening holds this long after the last wait request ends


class Listeners:
    def __init__(self, on_change: Callable[[], None], linger_s: float = LINGER_S):
        self._on_change = on_change
        self.linger_s = linger_s
        self._lock = threading.Lock()
        self._held = 0
        self._on = False
        self._timer: threading.Timer | None = None

    @property
    def listening(self) -> bool:
        with self._lock:
            return self._on

    def _tell(self) -> None:
        try:
            self._on_change()
        except Exception:
            log.exception("could not tell that listening changed")

    def enter(self) -> None:
        with self._lock:
            self._held += 1
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
            changed, self._on = not self._on, True
        if changed:
            self._tell()

    def leave(self) -> None:
        with self._lock:
            self._held = max(0, self._held - 1)
            if self._held or not self._on:
                return
            self._timer = threading.Timer(self.linger_s, self._expire)
            self._timer.daemon = True
            self._timer.start()

    def _expire(self) -> None:
        with self._lock:
            if self._held or not self._on:
                return
            self._on, self._timer = False, None
        self._tell()

    def close(self) -> None:
        with self._lock:
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
