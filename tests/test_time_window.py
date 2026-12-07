# PlayLikeMe - tests for core.time_window
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from datetime import datetime, timedelta

import pytest
import yaml
from pydantic import ValidationError

from conftest import DictValues
from fixtures import nodes
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.nodes.protocol import NodeContext, Verdict
from playlikeme.nodes.registry import resolve
from playlikeme.scenario.load import load_scenario

assert nodes.Value

MON = datetime(2026, 12, 7)          # a Monday


def window(local_now, memory=None, **params):
    cls = resolve("core.time_window", 1)
    ctx = NodeContext(cls.spec, None, None, DictValues(), {}, memory=memory, local_now=local_now)
    return cls().run(ctx, cls.spec.params(**params))


def at(day: int, hh: int, mm: int = 0) -> datetime:
    return MON + timedelta(days=day, hours=hh, minutes=mm)


def test_inside_a_window_on_a_listed_day():
    r = window(at(0, 12, 30), days=["mon"], windows=["12:00-13:00"])
    assert r.verdict is Verdict.TRUE


def test_outside_the_hours_or_on_an_unlisted_day_is_false():
    assert window(at(0, 13, 0), days=["mon"], windows=["12:00-13:00"]).verdict is Verdict.FALSE
    assert window(at(2, 12, 30), days=["mon", "tue", "thu"], windows=["12:00-13:00"]).verdict is Verdict.FALSE


def test_several_windows_on_several_days():
    days = ["mon", "tue", "thu", "fri", "sat", "sun"]
    spec = dict(days=days, windows=["12:00-13:00", "20:00-22:00"])
    assert window(at(3, 21, 0), **spec).verdict is Verdict.TRUE      # Thursday evening
    assert window(at(2, 21, 0), **spec).verdict is Verdict.FALSE     # Wednesday is not listed


def test_a_window_past_midnight_belongs_to_the_day_it_starts():
    spec = dict(days=["sun"], windows=["23:00-01:00"])
    assert window(at(6, 23, 30), **spec).verdict is Verdict.TRUE     # Sunday 23:30
    assert window(at(7, 0, 30), **spec).verdict is Verdict.TRUE      # Monday 00:30, Sunday's window
    assert window(at(7, 1, 30), **spec).verdict is Verdict.FALSE     # Monday 01:30, after it ended
    assert window(at(5, 0, 30), **spec).verdict is Verdict.FALSE     # Saturday 00:30: Friday is not listed


def test_without_a_local_time_it_is_unknown():
    assert window(None, days=["mon"], windows=["12:00-13:00"]).verdict is Verdict.UNKNOWN


def test_enter_is_true_once_per_occurrence():
    memory = {}
    spec = dict(days=["mon", "tue"], windows=["12:00-13:00"], edge="enter")
    seen = [window(t, memory, **spec).verdict for t in
            (at(0, 11, 59), at(0, 12, 0), at(0, 12, 30), at(0, 13, 5), at(1, 12, 10), at(1, 12, 20))]
    assert seen == [Verdict.FALSE, Verdict.TRUE, Verdict.FALSE, Verdict.FALSE, Verdict.TRUE, Verdict.FALSE]


def test_the_occurrence_is_the_value():
    r = window(at(3, 21, 0), days=["thu"], windows=["20:00-22:00"])
    assert r.value == "2026-12-10 20:00"


@pytest.mark.parametrize("bad", [dict(days=[], windows=["12:00-13:00"]),
                                 dict(days=["mon"], windows=[]),
                                 dict(days=["mon"], windows=["12:00-12:00"]),
                                 dict(days=["mon"], windows=["25:00-26:00"]),
                                 dict(days=["mon"], windows=["noon"]),
                                 dict(days=["monday"], windows=["12:00-13:00"])])
def test_bad_parameters_are_refused(bad):
    with pytest.raises(ValidationError):
        resolve("core.time_window", 1).spec.params(**bad)


def test_fake_clock_keeps_local_time_with_monotonic_time():
    clock = FakeClock(local_start=at(0, 12, 0))
    clock.advance(90_000)
    assert clock.local_now() == at(0, 12, 1) + timedelta(seconds=30)


# --- the two ways to use it, composed from general nodes ----------------------

def run_doc(tmp_path, events, flags=()):
    doc = {"schema_version": 1, "id": "t", "name": "t", "viewport": [10, 10],
           "counters": [{"name": "done"}], "flags": [{"name": f} for f in flags],
           "limits": {"stuck_repeats": 100},   # a still frame would otherwise read as stuck
           "states": {"s": {"identify": [{"node": "local.test_screen"}], "events": events}}}
    path = tmp_path / "t.yaml"
    path.write_text(yaml.safe_dump(doc), encoding="utf-8")
    return load_scenario(path)


class Still:
    """Every capture is a new 10x10 frame, one minute later."""
    name = "still"

    def __init__(self, clock):
        self.clock, self.seq = clock, -1

    def capture(self):
        import numpy as np
        from playlikeme.frame import Frame
        self.clock.advance(60_000)
        self.seq += 1
        return Frame(np.zeros((10, 10, 3), np.uint8), self.clock.now_ms(), self.seq)


def count_after(loaded, start: datetime, minutes: int) -> float:
    clock = FakeClock(local_start=start)
    runner = Runner(loaded, Still(clock), clock, mode=Mode.LIVE)
    for _ in range(minutes):
        runner.step()
    return runner.processor.values.get("done")


WIN = {"node": "core.time_window", "params": {"days": ["mon"], "windows": ["12:00-12:10"]}}
ADD = {"node": "core.counter", "params": {"name": "done", "op": "add", "value": 1}}


def test_mode_repeat_runs_on_every_frame_inside_the_window(tmp_path):
    loaded = run_doc(tmp_path, [{"id": "work", "type": "trigger", "conditions": [WIN], "actions": [ADD]}])
    assert count_after(loaded, at(0, 11, 55), 30) == 10          # 12:00 .. 12:09


def test_mode_once_until_done_runs_once_per_window(tmp_path):
    """Entering the window clears the flag; the work runs while the flag is clear
    and sets it when it succeeds, so it runs once per window and retries until then."""
    enter = {"node": "core.time_window",
             "params": {"days": ["mon"], "windows": ["12:00-12:10"], "edge": "enter"}}
    loaded = run_doc(tmp_path, [
        {"id": "new_window", "type": "trigger", "conditions": [enter],
         "actions": [{"node": "core.flag", "params": {"name": "done_today", "set": False}}]},
        {"id": "work", "type": "trigger",
         "conditions": [WIN, {"node": "core.flag_is", "params": {"name": "done_today", "is_set": False}}],
         "actions": [ADD, {"node": "core.flag", "params": {"name": "done_today", "set": True}}]},
    ], flags=["done_today"])
    assert count_after(loaded, at(0, 11, 55), 30) == 1
