# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""One debug Chrome launch at a time. A second request for the same launch (the panel was closed
and opened again, a second window pressed the same button) joins the one running and gets its
answer; it never starts another Chrome."""
import threading
from concurrent.futures import Future


class Busy(Exception):
    """A different launch is running."""


class Launcher:
    def __init__(self):
        self._lock = threading.Lock()
        self._running: tuple[object, Future] | None = None

    def run(self, key, fn):
        """`fn()` for the first caller with `key`; callers with the same `key` meanwhile wait for
        its answer, or its error. A different key meanwhile is Busy."""
        with self._lock:
            if self._running is not None:
                running_key, fut = self._running
                if running_key != key:
                    raise Busy()
                owner = False
            else:
                fut = Future()
                self._running = (key, fut)
                owner = True
        if not owner:
            return fut.result()
        try:
            fut.set_result(fn())
        except BaseException as e:   # noqa: BLE001 - the joiners get the same error
            fut.set_exception(e)
        finally:
            with self._lock:
                self._running = None
        return fut.result()
