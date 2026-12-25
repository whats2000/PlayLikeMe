# PlayLikeMe - a run of a scenario with no states yet
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A new scenario has no states. It can observe, to record the real app for its first template:
every screen is unknown there and that is expected, so the run never pauses for it and opens no
incident; it saves a frame whenever the screen changes."""
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.frames import STREAK_MS, FrameStore
from playlikeme.engine.runlog import RunLog
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.scenario.load import load_scenario


class Seen(FrameStore):
    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.put_at: list[int] = []
        self.flags = 0

    def put(self, frame, state=None):
        self.put_at.append(frame.seq)
        return super().put(frame, state)

    def flag(self, current=None, since=None, around=10):
        self.flags += 1
        super().flag(current, since, around)


def _empty(tmp_path):
    doc = toy_doc()
    doc["states"], doc["global_events"] = {}, []
    doc.setdefault("limits", {})["unknown_grace_ms"] = 500
    loaded = load_scenario(write_toy_scenario(tmp_path, doc))
    assert loaded.scenario.states == {}
    clock = FakeClock()
    store = Seen(tmp_path / "frames")
    backend = ToyBackend(clock, start="menu")
    runner = Runner(loaded, backend, clock, mode=Mode.OBSERVE, seed=1, incidents_dir=tmp_path / "incidents",
                    run_log=RunLog(tmp_path / "run.jsonl"), frame_store=store)
    return runner, store


def test_it_never_pauses_on_an_unknown_screen_and_opens_no_incident(tmp_path):
    runner, _ = _empty(tmp_path)
    reports = runner.run(60)                  # 6 s at 100 ms a step: far past the grace and STREAK_MS
    assert runner.clock.now_ms() > 10 * 500 and runner.clock.now_ms() > STREAK_MS
    assert all(r.pause is None and r.incident is None for r in reports)
    assert runner.status is RunStatus.RUNNING
    assert all(r.state is None for r in reports)
    assert not (tmp_path / "incidents").exists() or not any((tmp_path / "incidents").iterdir())


def test_it_saves_a_frame_on_each_screen_change_and_pins_none(tmp_path):
    runner, store = _empty(tmp_path)
    reports = runner.run(20)
    runner.backend.screen = "list"            # the author moves on to another screen
    reports += runner.run(20)
    changed = [r.seq for r in reports if r.changed]
    assert len(changed) == 1
    # the first frame, then the one the screen changed on; a still screen saves nothing more
    assert store.put_at == [reports[0].seq, changed[0]]
    # unknown is expected here: no frame is kept as an anomaly
    assert store.flags == 0


def test_the_scenario_with_a_state_still_pauses_on_an_unknown_screen(tmp_path):
    doc = toy_doc()
    doc.setdefault("limits", {})["unknown_grace_ms"] = 500
    loaded = load_scenario(write_toy_scenario(tmp_path, doc))
    clock = FakeClock()
    runner = Runner(loaded, ToyBackend(clock, start="blank"), clock, mode=Mode.OBSERVE, seed=1)
    reports = runner.run(60)
    assert reports[-1].pause is not None and reports[-1].pause.key == "pause.unknown_state"
