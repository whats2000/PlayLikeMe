# PlayLikeMe - tests for yielding to the user, and run control
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import sys

import pytest

from fixtures import nodes
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.activity import FakeActivity, NoActivity, WindowsActivity
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.scenario.load import load_scenario

assert nodes.Value


@pytest.fixture
def make(tmp_path):
    def build(activity, doc=None, **backend_kw):
        clock = FakeClock()
        backend = ToyBackend(clock, **backend_kw)
        runner = Runner(load_scenario(write_toy_scenario(tmp_path, doc)), backend, clock,
                        mode=Mode.LIVE, activity=activity)
        return runner, backend, clock
    return build


def test_user_active_yields_before_input(make):
    runner, backend, _ = make(FakeActivity(idle=0))
    report = runner.step()
    assert backend.inputs == [] and report.status is RunStatus.YIELDED
    assert runner.yield_reason().startswith("You are using the computer")


def test_user_active_between_actions_stops_the_event(make):
    doc = toy_doc()
    start = doc["states"]["menu"]["events"][0]
    start["actions"] = [{"node": "local.test_action", "params": {"tag": "a"}},
                        {"node": "local.test_action", "params": {"tag": "b"}}]
    del start["expect"]
    idle = iter([120000, 120000, 0])                 # active only once the first action has run
    nodes.CALLS.clear()
    runner, _, _ = make(FakeActivity(idle=lambda: next(idle, 0)), doc)
    report = runner.step()
    assert "a" in nodes.CALLS and "b" not in nodes.CALLS
    assert report.status is RunStatus.YIELDED and report.fired == []


def test_resumes_after_idle_and_reidentifies(make):
    activity = FakeActivity(idle=0)
    runner, backend, clock = make(activity)
    runner.step()
    captures = backend.captures
    runner.step()
    assert backend.captures == captures              # nothing captured while yielded
    activity.idle = 60000
    reports = runner.run(3)
    assert reports[0].state == "menu" and "start" in reports[0].fired


def test_resume_needs_the_configured_idle(make):
    doc = toy_doc()
    doc["settings"] = {"resume_after_idle_ms": 5000}
    activity = FakeActivity(idle=0)
    runner, backend, _ = make(activity, doc)
    runner.step()
    activity.idle = 4000
    assert runner.step().status is RunStatus.YIELDED
    activity.idle = 5000
    assert "start" in runner.step().fired


def test_resume_overrides_the_idle_wait(make):
    # the user last touched the game 5 s ago, then pressed 繼續: no 60 s wait
    activity = FakeActivity(idle=0)
    runner, _, clock = make(activity)
    assert runner.step().status is RunStatus.YIELDED
    clock.advance(5000)
    touched = clock.now_ms() - 5000
    activity.idle = lambda: clock.now_ms() - touched
    runner.resume()
    assert "start" in runner.step().fired


def test_a_touch_after_resume_yields_again(make):
    activity = FakeActivity(idle=0)
    runner, _, clock = make(activity)
    runner.step()
    runner.resume()
    clock.advance(2000)
    activity.idle = 500                               # touched the game 0.5 s ago, after 繼續
    assert runner.step().status is RunStatus.YIELDED


def test_unknown_idle_never_yields(make):
    runner, backend, _ = make(NoActivity())
    report = runner.step()
    assert "start" in report.fired
    assert any(e.kind == "no_activity_signal" for e in runner.trace.entries())


def test_pause_resume_stop(make):
    runner, backend, _ = make(NoActivity())
    runner.hold("by the user")
    assert runner.step().status is RunStatus.HELD and backend.inputs == []
    runner.resume()
    assert "start" in runner.step().fired
    runner.stop()
    assert runner.step().status is RunStatus.STOPPED


def test_resume_clears_an_incident_pause(make):
    runner, backend, _ = make(NoActivity(), start="blank")
    runner.run(100)
    assert runner.status is RunStatus.PAUSED
    runner.resume()
    assert runner.status is RunStatus.RUNNING and runner.pause is None


@pytest.mark.skipif(sys.platform != "win32", reason="Windows idle time")
def test_windows_idle_reads_a_number():
    idle = WindowsActivity().idle_ms()
    assert isinstance(idle, int) and idle >= 0



class Clock:
    def __init__(self, t=0.0):
        self.t = t

    def __call__(self):
        return self.t


def foreground(fg="Game - Google Chrome", tab="Game", idle=0, now=None):
    from playlikeme.engine.activity import ForegroundActivity
    state = {"fg": fg, "idle": idle}
    clock = now or Clock(100.0)
    a = ForegroundActivity(lambda: tab, foreground_title=lambda: state["fg"],
                           os_idle_ms=lambda: state["idle"], now=clock)
    return a, state, clock


def test_input_while_the_game_window_is_in_front_is_the_user():
    a, _, _ = foreground(idle=200)
    assert a.idle_ms() == 200


def test_input_in_another_window_is_not_the_user():
    a, _, _ = foreground(fg="Report.docx - Word", idle=0)
    assert a.idle_ms() >= 10 ** 9


def test_leaving_the_tab_keeps_the_grace_from_the_last_input_there():
    a, state, clock = foreground(idle=0)
    assert a.idle_ms() == 0                      # typing in the game at t = 100 s
    state["fg"], clock.t = "Report.docx - Word", 110.0
    assert a.idle_ms() == 10_000                 # elsewhere now: idle counts from the game input


def test_unknown_tab_title_or_os_idle_is_unknown():
    assert foreground(tab="")[0].idle_ms() is None
    assert foreground(idle=None)[0].idle_ms() is None


def test_foreground_activity_says_the_game_tab(make):
    a, _, _ = foreground(idle=0)
    runner, backend, _ = make(a)
    report = runner.step()
    assert backend.inputs == [] and report.status is RunStatus.YIELDED
    assert "game tab" in runner.yield_reason()
    assert "遊戲分頁" in runner.yield_reason("zh-TW")
