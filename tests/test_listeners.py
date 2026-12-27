# PlayLikeMe - tests for step listeners
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from fixtures.toy import ToyBackend, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, RunStatus, Runner
from playlikeme.scenario.load import load_scenario


def make(tmp_path, mode=Mode.OBSERVE):
    clock = FakeClock()
    loaded = load_scenario(write_toy_scenario(tmp_path))
    return Runner(loaded, ToyBackend(clock, start="list"), clock, mode=mode, seed=1)


def test_listener_sees_every_report(tmp_path):
    runner = make(tmp_path)
    seen, order = [], []
    runner.subscribe(seen.append)
    runner.subscribe(lambda r: order.append(("second", r.seq)))
    runner.subscribe(lambda r: order.append(("third", r.seq)))
    reports = [runner.step() for _ in range(3)]
    runner.hold("x")
    reports.append(runner.step())
    runner.resume()
    reports.append(runner.step())
    runner.stop("done")
    reports.append(runner.step())
    assert seen == reports
    assert [r.status for r in seen[3:]] == [RunStatus.HELD, RunStatus.RUNNING, RunStatus.STOPPED]
    assert [o[0] for o in order] == ["second", "third"] * len(reports)


def test_listener_sees_paused_report(tmp_path):
    runner = make(tmp_path, Mode.SAFE)      # (an observing run waits)
    seen = []
    runner.subscribe(seen.append)
    runner.backend.fail = True
    paused = runner.step()
    again = runner.step()
    assert paused.status is RunStatus.PAUSED and seen == [paused, again]


def test_listener_error_does_not_stop_run(tmp_path):
    runner = make(tmp_path)
    seen = []

    def boom(report):
        raise RuntimeError("panel gone")

    runner.subscribe(boom)
    runner.subscribe(seen.append)
    reports = [runner.step() for _ in range(3)]
    assert seen == reports
    assert all(r.status is not RunStatus.PAUSED for r in reports)
    failed = [e for e in runner.trace.entries() if e.kind == "listener_failed"]
    assert len(failed) == 3 and "panel gone" in failed[0].detail["error"]


def test_unsubscribe(tmp_path):
    runner = make(tmp_path)
    seen = []
    off = runner.subscribe(seen.append)
    runner.step()
    off()
    runner.step()
    off()  # twice is harmless
    assert len(seen) == 1
