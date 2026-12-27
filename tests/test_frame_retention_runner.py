# PlayLikeMe - which runner steps pin frames
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest
from pydantic import ValidationError

from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.activity import FakeActivity
from playlikeme.engine.frames import FrameStore, Keep
from playlikeme.engine.runlog import RunLog
from playlikeme.engine.frames import STREAK_MS
from playlikeme.engine.runner import Mode, Runner, RunStatus, StepReport
from playlikeme.scenario.load import load_scenario
from playlikeme.scenario.schema import FrameKeep, Settings
from test_near_miss_settings import make as make_near_miss, near_miss_doc


class Spy(FrameStore):
    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.flags: list[str | None] = []
        self.sinces: list[int | None] = []
        self.states: list[str | None] = []
        self.arounds: list[int] = []

    def put(self, frame, state=None):
        self.states.append(state)
        return super().put(frame, state)

    def flag(self, current=None, since=None, around=10):
        self.flags.append(current)
        self.sinces.append(since)
        self.arounds.append(around)
        super().flag(current, since, around)


@pytest.fixture
def build(tmp_path):
    def make(start="menu", mode=Mode.LIVE, grace_ms=None, frames=None, **kw):
        clock = FakeClock()
        doc = toy_doc()
        if grace_ms:
            doc.setdefault("limits", {})["unknown_grace_ms"] = grace_ms
        if frames is not None:
            doc.setdefault("settings", {})["frames"] = frames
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


def test_a_brief_unknown_screen_keeps_the_frame_the_log_warns_on(build):
    # the log writes 未知畫面 as a warning on the first step of the streak: that frame stays,
    # as a warning (only its own frame), even when the run goes on before STREAK_MS
    runner, store = _unknown_for(build, 1900)
    assert runner.status is RunStatus.RUNNING
    assert len(store.flags) == 1 and store.flags[0] is not None
    assert store.arounds == [0] and store.sinces == [None]


def test_a_step_waiting_for_its_expected_screen_is_not_a_warning(build):
    runner, store = build()
    runner._this_frame = object()
    runner._flag_anomaly(StepReport(1, None, status=RunStatus.EXPECTING))
    assert store.flags == []


def test_an_unknown_streak_over_the_threshold_is_an_anomaly(build):
    runner, store = _unknown_for(build, STREAK_MS + 100)
    assert store.flags


def test_the_unknown_streak_pins_from_its_first_step(build):
    runner, store = _unknown_for(build, STREAK_MS + 100)
    # the first step warns (its own frame); past STREAK_MS the streak is an error, pinned from
    # its start (the streak began before any frame was kept)
    assert store.sinces[0] is None and store.sinces[1] == 0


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


def test_a_near_miss_keeps_no_crop_and_not_the_step_frame(tmp_path):
    # a screen that looks like another one misses narrowly on every step of a normal run: that is
    # no warning (the log shows none), and must not keep every step's frame
    runner = make_near_miss(tmp_path, near_miss_doc(tmp_path / "samples"))
    runner.run_log = RunLog(tmp_path / "run.jsonl")
    runner.frame_store = store = Spy(tmp_path / "frames")
    runner.step()
    assert not (tmp_path / "samples").exists()
    assert store.flags == [] and store.pinned == set()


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


# -- how many frames each class of anomaly keeps --------------------------------

def _kept(store):
    return {p.stem for p in store.dir.glob("*.png")}


def _frames(n, start=0):
    import numpy as np
    from playlikeme.frame import Frame
    out = []
    for i in range(start, start + n):
        rng = np.random.default_rng(i)
        out.append(Frame(image=rng.integers(0, 256, (16, 16, 3), dtype=np.uint8), t_ms=0, seq=i))
    return out


def _flag_at_25th_frame(runner, store, report):
    """Twenty-five frames kept, the report arrives on the last one, then twenty-five more."""
    store.keep = Keep(by="count", count=50, per_screen=10)   # nothing pruned yet; the window narrows after the flag
    ids = [store.put(f) for f in _frames(25)]
    runner._this_frame, runner._step_fid = object(), ids[-1]
    runner._flag_anomaly(report)
    store.keep = Keep(by="count", count=3, per_screen=10)
    ids += [store.put(f) for f in _frames(25, 25)]
    return ids


def test_a_warning_keeps_only_its_own_frame_by_default(build):
    runner, store = build()
    ids = _flag_at_25th_frame(runner, store, StepReport(1, "menu", refused=[("e", "screen changed")]))
    assert store.arounds == [0]
    assert _kept(store) == {ids[24]} | set(ids[-3:])


def test_a_pause_keeps_ten_before_and_after_by_default(build):
    runner, store = build()
    ids = _flag_at_25th_frame(runner, store, StepReport(1, "menu", pause="stuck"))
    assert store.arounds == [10]
    assert _kept(store) == set(ids[14:35]) | set(ids[-3:])


def test_an_incident_keeps_ten_before_and_after_by_default(build):
    runner, store = build()
    ids = _flag_at_25th_frame(runner, store, StepReport(1, "menu", incident="i1"))
    assert _kept(store) == set(ids[14:35]) | set(ids[-3:])


def test_a_settle_streak_is_blocking(build):
    runner, store = build()
    ids = [store.put(f) for f in _frames(25)]
    for _ in range(STREAK_MS // 100 + 2):
        runner.clock.advance(100)
        runner._this_frame, runner._step_fid = object(), ids[-1]
        runner._flag_anomaly(StepReport(1, "menu", refused=[("e", "did not settle")]))
    assert store.arounds and set(store.arounds) == {10}
    assert any(s is not None for s in store.sinces)


def test_around_warning_widens_what_a_warning_keeps(build):
    runner, store = build(frames={"around_warning": 3})
    ids = _flag_at_25th_frame(runner, store, StepReport(1, "menu", refused=[("e", "screen changed")]))
    assert _kept(store) == set(ids[21:28]) | set(ids[-3:])


def test_around_blocking_zero_keeps_only_the_step_frame(build):
    runner, store = build(frames={"around_blocking": 0})
    ids = _flag_at_25th_frame(runner, store, StepReport(1, "menu", pause="stuck"))
    assert _kept(store) == {ids[24]} | set(ids[-3:])


def test_a_step_both_blocking_and_a_warning_is_blocking(build):
    runner, store = build()
    report = StepReport(1, "menu", pause="stuck", refused=[("e", "screen changed")])
    ids = _flag_at_25th_frame(runner, store, report)
    assert store.arounds == [10]
    assert _kept(store) == set(ids[14:35]) | set(ids[-3:])


def test_a_trace_warning_is_a_warning(build):
    runner, store = build(mode=Mode.OBSERVE)
    runner._this_frame = object()
    runner.trace.add(0, 1, "menu", "samples_failed", error="disk full")
    runner._flag_anomaly(StepReport(2, "menu"))
    assert store.arounds == [0]


def test_frame_keep_defaults_and_validation():
    s = Settings()
    assert (s.frames.around_blocking, s.frames.around_warning) == (10, 0)
    with pytest.raises(ValidationError):
        FrameKeep(around_blocking=-1)
    with pytest.raises(ValidationError):
        FrameKeep(around_warning=-1)


def test_a_hold_keeps_what_the_run_last_saw_once_and_not_as_the_steps_own(build):
    runner, store = build(mode=Mode.OBSERVE)
    runner.run(4)
    puts = len(store.states)
    assert runner._prev_kept is None and runner.latest.seq == runner._last_seq
    runner.hold()
    first, again = runner.step(), runner.step()
    assert first.kept_frame in _kept(store) and first.frame is None and again.kept_frame is None
    assert len(store.states) == puts + 1 and store.states[-1] == "menu"


def test_a_stop_keeps_what_the_run_last_saw_unless_a_hold_did(build):
    runner, store = build(mode=Mode.OBSERVE)
    runner.run(4)
    puts = len(store.states)
    runner.stop()
    last = runner.step()
    assert last.status is RunStatus.STOPPED and last.kept_frame in _kept(store) and last.frame is None
    assert len(store.states) == puts + 1

    runner, store = build(mode=Mode.OBSERVE)
    runner.run(4)
    runner.hold()
    runner.step()
    puts = len(store.states)
    runner.stop()
    assert runner.step().kept_frame is None and len(store.states) == puts


@pytest.mark.parametrize("end", ["hold", "stop"])
def test_a_hold_or_stop_while_a_step_runs_keeps_that_steps_picture(build, end):
    runner, store = build(mode=Mode.OBSERVE)
    runner.run(4)
    puts, capture = len(store.states), runner.backend.capture

    def meanwhile():
        getattr(runner, end)()
        return capture()
    runner.backend.capture = meanwhile
    report = runner.step()
    assert report.kept_frame in _kept(store) and report.frame is None
    runner.backend.capture = capture
    assert runner.step().kept_frame is None and len(store.states) == puts + 1


def test_a_hold_on_a_step_with_its_own_frame_saves_nothing_more(build):
    runner, store = build(mode=Mode.OBSERVE)
    runner.run(1)
    puts = len(store.states)
    runner.hold()
    assert runner.step().kept_frame is None and len(store.states) == puts
