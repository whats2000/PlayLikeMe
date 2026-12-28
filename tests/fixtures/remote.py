# PlayLikeMe - backends a run's own process can make, for tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The process imports this module and calls one of these, so they are plain functions."""
import os
import time

from fixtures.toy import ToyBackend, render
from playlikeme.backends.base import BackendError
from playlikeme.clock import FakeClock
from playlikeme.engine.activity import FakeActivity
from playlikeme.frame import Frame


class _Paced(ToyBackend):
    """The toy world at a real pace, with nobody at the computer."""
    title = "Toy tab"

    def __init__(self, wait_s: float = 0.02, idle: int = 10 ** 9):
        super().__init__(FakeClock())
        self.wait_s, self.idle = wait_s, idle

    def capture(self):
        time.sleep(self.wait_s)
        return super().capture()

    def user_activity(self):
        return FakeActivity(self.idle)


class _Menu(_Paced):
    """A menu whose button does nothing, so the run stays on it."""
    shown = "menu"

    def capture(self):
        time.sleep(self.wait_s)
        self.seq += 1
        return Frame(render(self.shown), 0, self.seq)


class _List(_Menu):
    shown = "list"


def toy():
    return _Paced()


def menu():
    return _Menu()


def rows():
    return _List()


def in_use():
    return _Menu(idle=0)


class _NoTab(_Paced):
    def attach(self, target):
        raise BackendError(f"no tab matches {target}")


def no_tab():
    return _NoTab()


class _Dies(_Menu):
    def capture(self):
        if self.seq > 2:
            os._exit(3)
        return super().capture()


def dies():
    return _Dies()


class _Breaks(_Menu):
    def capture(self):
        if self.seq > 2:
            raise RuntimeError("capture broke\nsecond line is dropped")
        return super().capture()


def breaks():
    return _Breaks()


def slow_disk():
    """The menu on a disk that takes five times as long to log a step as the loop takes to run it."""
    from playlikeme.engine.rundb import RunDb
    real = RunDb.append

    def append(self, *args, **kw):
        time.sleep(0.1)
        return real(self, *args, **kw)
    RunDb.append = append        # in the run's own process only
    return _Menu()
