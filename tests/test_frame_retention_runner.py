# PlayLikeMe - which runner steps pin frames
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest

from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.activity import FakeActivity
from playlikeme.engine.frames import FrameStore
from playlikeme.engine.runlog import RunLog
from playlikeme.engine.frames import STREAK_MS
from playlikeme.engine.runner import Mode, Runner, RunStatus, StepReport
from playlikeme.scenario.load import load_scenario
from test_samples import make as make_sampling, sample_doc


class Spy(FrameStore):
    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.flags: list[str | None] = []
        self.sinces: list[int | None] = []
        self.states: list[str | None] = []

    def put(self, frame, state=None):
        self.states.append(state)
        return super().put(frame, state)

    def flag(self, current=None, since=None):
        self.flags.append(current)
        self.sinces.append(since)
        super().flag(current, since)


@pytest.fixture
def build(tmp_path):
    def make(start="menu", mode=Mode.LIVE, grace_ms=None, **kw):
        clock = FakeClock()
        doc = toy_doc()
        if grace_ms:
            doc.setdefault("limits", {})["unknown_grace_ms"] = grace_ms
        loaded = load_scenario(write_toy_scenario(tmp_path, doc))
        store = Spy(tmp_path / "frames")
        runner = Runner(loaded, ToyBackend(clock, start=start), clock, mode=mode, seed=1,
                        run_log=RunLog(tmp_path / "run.jsonl"), frame_store=store, **kw)
        return runner, store
    return make


def test_ordinary_steps_flag_nothing(build):
    runner, store = build(mode=Mode.OBSERVE)
    runner.run(10)
    assert store.flags == [] and store.states[0] == "menu"


def test_a_pause_is_an_anomaly(build):
    runner, store = build(start="blank")
    reports = runner.run(100)
    assert reports[-1].pause is not None
    assert store.flags


def _unknown_for(build, ms):
    runner, store = build(start="blank", grace_ms=60_000)
    while runner.clock.now_ms() <= ms:
        runner.step()
    return runner, store


def test_a_brief_unknown_streak_is_not_an_anomaly(build):
    runner, store = _unknown_for(build, 1900)
    assert runner.status is RunStatus.RUNNING and store.flags == []


def test_an_unknown_streak_over_the_threshold_is_an_anomaly(build):
    runner, store = _unknown_for(build, STREAK_MS + 100)
    assert store.flags


def test_the_unknown_streak_pins_from_its_first_step(build):
    runner, store = _unknown_for(build, STREAK_MS + 100)
    assert store.sinces and store.sinces[0] == 0     # the streak began before any frame was kept


def _settle_refusal(runner, why="did not settle"):
    runner.clock.advance(100)
    runner._this_frame = object()
    report = StepReport(1, "menu", refused=[("e", why)])
    runner._flag_anomaly(report)


def test_brief_settle_refusals_are_not_an_anomaly(build):
    runner, store = build()
    for _ in range(19):
        _settle_refusal(runner)
    assert store.flags == []


def test_settle_refusals_over_the_threshold_are_an_anomaly(build):
    runner, store = build()
    for _ in range(STREAK_MS // 100 + 2):
        _settle_refusal(runner)
    assert store.flags


def test_a_settled_step_ends_the_settle_streak(build):
    runner, store = build()
    for _ in range(30):
        _settle_refusal(runner)
    n = len(store.flags)
    runner.clock.advance(100)
    runner._flag_anomaly(StepReport(2, "menu"))
    _settle_refusal(runner)
    assert len(store.flags) == n


def test_a_refusal_for_another_reason_is_flagged_at_once(build):
    runner, store = build()
    _settle_refusal(runner, "screen changed")
    assert len(store.flags) == 1


def test_a_refused_event_is_an_anomaly(build):
    runner, store = build(mode=Mode.SAFE)
    reports = runner.run(6)
    assert any(r.refused for r in reports) and store.flags


def test_a_yielded_step_is_not_an_anomaly(build):
    runner, store = build(activity=FakeActivity(idle=0))
    report = runner.step()
    assert report.status is RunStatus.YIELDED and store.flags == []


def test_a_saved_near_miss_is_an_anomaly(tmp_path):
    runner = make_sampling(tmp_path, sample_doc(tmp_path / "samples"))
    runner.run_log = RunLog(tmp_path / "run.jsonl")
    runner.frame_store = store = Spy(tmp_path / "frames")
    runner.step()
    assert list((tmp_path / "samples").glob("*.png")) and store.flags


def test_a_trace_warning_is_an_anomaly(build):
    runner, store = build(mode=Mode.OBSERVE)
    runner.step()
    assert store.flags == []
    runner.trace.add(0, 1, "menu", "samples_failed", error="disk full")
    runner.step()
    assert store.flags


def test_a_failed_frame_store_is_a_warning(build, monkeypatch):
    runner, store = build(mode=Mode.OBSERVE)
    monkeypatch.setattr(store, "put", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("x")))
    runner.step()
    assert store.flags == [None]


def test_the_anomaly_frame_itself_is_pinned(build):
    runner, store = build(start="blank")
    runner.run(100)
    assert store.flags[0] in store.pinned
