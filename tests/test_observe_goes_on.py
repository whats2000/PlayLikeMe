# PlayLikeMe - tests for a run in Observe beside the user
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The user checks the scenario against what they do by hand: they switch windows, minimise, zoom
and walk through screens the scenario does not know. None of it pauses the run."""
import pytest

from fixtures.toy import ToyBackend, render, toy_doc, write_toy_scenario
from playlikeme.backends.base import BackendError
from playlikeme.backends.replay import ReplayBackend
from playlikeme.clock import FakeClock
from playlikeme.daemon.host import RunnerHost
from playlikeme.engine.activity import FakeActivity
from playlikeme.engine.frames import STREAK_MS, FrameStore
from playlikeme.engine.runlog import RunLog
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.i18n import LANGS, t
from playlikeme.scenario.load import load_scenario


class Tab(ToyBackend):
    """A tab that can be locked to a size, unless the user's zoom is stronger."""

    def __init__(self, clock, **kw):
        super().__init__(clock, **kw)
        self.locks, self.lock_calls = True, 0

    def fix_view(self, width, height, scale=None):
        self.lock_calls += 1
        if self.locks:
            self.size = None
        return self.locks


def make(tmp_path, mode=Mode.OBSERVE, start="menu"):
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, toy_doc())), Tab(clock, start=start), clock, mode=mode,
                    incidents_dir=tmp_path / "incidents", activity=FakeActivity(idle=0),
                    run_log=RunLog(tmp_path / "run.jsonl"), frame_store=FrameStore(tmp_path / "frames"))
    return runner, runner.backend


def incidents(tmp_path):
    d = tmp_path / "incidents"
    return list(d.iterdir()) if d.exists() else []


def test_out_of_sight_waits_and_goes_on_by_itself_with_the_user_at_work(tmp_path):
    runner, tab = make(tmp_path)
    assert runner.step().state == "menu"
    tab.fail = True
    away = [runner.step() for _ in range(200)]
    assert {r.status for r in away} == {RunStatus.YIELDED} and not any(r.pause or r.incident for r in away)
    tab.fail = False
    back = runner.step()
    assert (back.status, back.state) == (RunStatus.RUNNING, "menu")
    assert incidents(tmp_path) == []
    lines = (tmp_path / "run.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(lines) == 3                                          # a long wait is one line
    assert [e.kind for e in runner.trace.entries()].count("waits") == 1


def test_a_run_that_acts_still_pauses_there(tmp_path):
    runner, tab = make(tmp_path, mode=Mode.SAFE, start="blank")
    runner.step()
    tab.fail = True
    assert runner.step().pause.key == "pause.capture_failed"


def test_a_zoomed_page_is_set_back(tmp_path):
    runner, tab = make(tmp_path)
    runner.step()
    tab.size = (900, 500)
    assert runner.step().status is RunStatus.YIELDED
    assert runner.step().state == "menu" and tab.lock_calls == 2


def test_a_zoom_that_stays_is_not_fought_over(tmp_path):
    runner, tab = make(tmp_path)
    runner.step()
    tab.size, tab.locks = (900, 500), False
    assert {runner.step().status for _ in range(30)} == {RunStatus.YIELDED}
    assert tab.lock_calls == 2                                      # the start, and once more
    tab.size = None                                                 # the user sets it back
    assert runner.step().state == "menu"


def test_unknown_screens_are_recorded_and_never_pause(tmp_path):
    runner, tab = make(tmp_path)
    runner.step()
    tab.screen = "blank"
    seen = runner.run(200)
    assert runner.clock.now_ms() > 2 * STREAK_MS
    assert len(seen) == 200 and {(r.status, r.state) for r in seen} == {(RunStatus.RUNNING, None)}
    assert incidents(tmp_path) == []
    assert len(runner.frame_store.pinned) <= 2                      # not every frame of a long walk
    tab.screen = "menu"
    assert runner.step().state == "menu"


@pytest.mark.parametrize("lang", LANGS)
def test_the_wait_is_said_in_every_language(tmp_path, lang):
    runner, tab = make(tmp_path)
    tab.fail = True
    status, reason, reasons = RunnerHost._waiting(runner, runner.step())
    assert status == "running" and reason == reasons["en"] and reasons[lang] == t("wait.look", lang)


def test_a_closed_tab_pauses_it_does_not_wait_for_what_never_comes(tmp_path):
    runner, tab = make(tmp_path)
    assert runner.step().state == "menu"
    gone = BackendError("the tab is closed")
    gone.gone = True

    def capture():
        raise gone
    tab.capture = capture
    report = runner.step()
    assert report.pause is not None and report.status is RunStatus.PAUSED and len(incidents(tmp_path)) == 1


def test_a_replay_has_nobody_beside_it_and_stops_where_the_scenario_is_lost(tmp_path):
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, toy_doc())),
                    ReplayBackend([render("menu")] + [render("blank")] * 40, clock), clock, mode=Mode.OBSERVE,
                    incidents_dir=tmp_path / "incidents")
    reports = runner.run(40)
    assert reports[-1].pause is not None and len(incidents(tmp_path)) == 1
