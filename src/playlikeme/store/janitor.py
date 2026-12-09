# PlayLikeMe - background cleanup worker
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""One worker thread that does a workspace's disk cleanup (deleting frames, writing the
frame index, pruning old runs) so neither the runner's step loop nor a request waits
for it. Jobs run one at a time in the order submitted, so what is written for a run
always precedes what is deleted for it."""
import logging
import queue
import threading

log = logging.getLogger(__name__)


class Janitor:
    def __init__(self, name: str = "plm-janitor"):
        self._q: queue.Queue = queue.Queue()
        self._name = name
        self._lock = threading.Condition()
        self._thread: threading.Thread | None = None
        self._pending = 0               # submitted, not finished
        self._keys: set = set()         # keyed jobs still waiting to start
        self._closed = False

    def submit(self, fn, key=None) -> bool:
        """Queue `fn`. With a `key`, a job with that key still waiting stands for this one
        too (it reads the state when it runs), and False is returned. After close: not run."""
        with self._lock:
            if self._closed:
                return False
            if key is not None:
                if key in self._keys:
                    return False
                self._keys.add(key)
            self._pending += 1
            if self._thread is None:
                self._thread = threading.Thread(target=self._work, name=self._name, daemon=True)
                self._thread.start()
        self._q.put((key, fn))
        return True

    def _work(self) -> None:
        while True:
            item = self._q.get()
            if item is None:
                return
            key, fn = item
            with self._lock:
                self._keys.discard(key)
            try:
                fn()
            except Exception:
                log.exception("cleanup job failed")
            finally:
                with self._lock:
                    self._pending -= 1
                    self._lock.notify_all()

    def drain(self, timeout: float | None = None) -> bool:
        """Wait until every submitted job has finished; False if `timeout` ran out first."""
        with self._lock:
            return self._lock.wait_for(lambda: self._pending == 0, timeout)

    def close(self, timeout: float = 2.0) -> bool:
        """Stop taking jobs, give the queued ones `timeout` seconds, then abandon the rest
        (a later start redoes them: the index is written before anything is deleted)."""
        with self._lock:
            self._closed = True
        done = self.drain(timeout)
        self._q.put(None)
        return done
