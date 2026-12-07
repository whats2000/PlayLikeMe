# PlayLikeMe - tests for swapping in a new scenario version at a safe point
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runlog import RunLog
from playlikeme.engine.runner import Mode, RunStatus, Runner
from playlikeme.scenario.load import load_scenario


def version(dir, id_, counters=(), collections=(), flags=(), edit=None):
    doc = toy_doc()
    if edit:
        edit(doc)
    doc["id"] = id_
    doc["counters"] = [{"name": n, "default": 0} for n in counters]
    doc["collections"] = [{"name": n} for n in collections]
    doc["flags"] = [{"name": n} for n in flags]
    dir.mkdir(parents=True, exist_ok=True)
    return load_scenario(write_toy_scenario(dir, doc))


def make(tmp_path, start="menu", mode=Mode.LIVE, **kw):
    clock = FakeClock()
    old = version(tmp_path / "v1", "toy", **kw)
    backend = ToyBackend(clock, start=start)
    return Runner(old, backend, clock, mode=mode, seed=1), clock


def swaps(runner):
    return [e for e in runner.trace.entries() if e.kind == "swapped"]


def test_swap_applies_on_next_step(tmp_path):
    runner, _ = make(tmp_path, mode=Mode.OBSERVE)
    runner.step()
    new = version(tmp_path / "v2", "toy-v2")
    runner.request_swap(new)
    assert runner.pending_swap
    report = runner.step()
    assert report.swapped
    assert not runner.pending_swap
    assert runner.loaded is new and runner.scenario is new.scenario
    assert runner.processor.loaded is new
    assert [e.detail["scenario"] for e in swaps(runner)] == ["toy-v2"]
    assert not runner.step().swapped


def test_swap_waits_for_pending_expect(tmp_path):
    # SAFE: `start` fires and expects `list`; the irreversible picks on `list`
    # are refused, so no new expect follows the arrival.
    runner, _ = make(tmp_path, start="menu", mode=Mode.SAFE)
    report = runner.step()
    assert report.fired == ["start"] and runner.status is RunStatus.EXPECTING
    new = version(tmp_path / "v2", "toy-v2", edit=renamed_picks)
    runner.request_swap(new)
    # The expect resolves on the step that identifies `list`; the swap lands
    # there, after the arrival and before any of the step's events.
    arrived = runner.step()
    assert arrived.state == "list" and arrived.swapped
    assert runner.loaded is new and not runner.pending_swap
    assert runner.status is RunStatus.RUNNING
    assert [r[0] for r in arrived.refused] == ["v2_pick_row_0"]
    assert not runner.step().swapped


def test_swap_never_lands_while_expecting(tmp_path):
    runner, _ = make(tmp_path, start="menu")
    runner.step()
    runner.backend.screen = "menu"    # the transition does not arrive yet
    new = version(tmp_path / "v2", "toy-v2")
    runner.request_swap(new)
    for _ in range(3):
        report = runner.step()
        assert runner.status is RunStatus.EXPECTING and not report.swapped
    assert runner.pending_swap and runner.loaded is not new


def test_swap_keeps_shared_values(tmp_path):
    runner, _ = make(tmp_path, mode=Mode.OBSERVE, counters=("kept", "gone"),
                     collections=("bag", "old_bag"), flags=("on", "old_on"))
    runner.step()
    runner.values.set("kept", 7)
    runner.values.set("gone", 3)
    runner.values.collection("bag").append("x")
    runner.values.set_flag("on", True)
    new = version(tmp_path / "v2", "toy-v2", counters=("kept", "fresh"),
                  collections=("bag",), flags=("on",))
    runner.request_swap(new)
    runner.step()
    snap = runner.values.snapshot()
    assert snap["kept"] == 7 and snap["fresh"] == 0 and "gone" not in snap
    assert runner.values.collection("bag") == ["x"] and "collection.old_bag.count" not in snap
    assert runner.values.flag("on") and "flag.old_on" not in snap
    assert runner.processor.values is runner.values


def test_swap_keeps_cooldowns_of_shared_events(tmp_path):
    runner, _ = make(tmp_path, start="menu")
    runner.step()
    fired_at = runner.processor.last_fired()["start"]
    runner.step()  # arrive at list
    runner.request_swap(version(tmp_path / "v2", "toy-v2"))
    runner.step()
    assert runner.processor.last_fired().get("start") == fired_at


def test_swap_when_stopped_applies_immediately(tmp_path):
    runner, _ = make(tmp_path, mode=Mode.OBSERVE)
    runner.step()
    runner.stop("done")
    new = version(tmp_path / "v2", "toy-v2")
    runner.request_swap(new)
    assert runner.loaded is new and not runner.pending_swap
    assert not swaps(runner)  # the trace is written by the stepping thread
    report = runner.step()
    assert report.status is RunStatus.STOPPED and report.swapped
    assert [e.detail["scenario"] for e in swaps(runner)] == ["toy-v2"]


def test_swap_when_held_applies_immediately(tmp_path):
    runner, _ = make(tmp_path, mode=Mode.OBSERVE)
    runner.step()
    runner.hold("busy")
    new = version(tmp_path / "v2", "toy-v2")
    runner.request_swap(new)
    assert runner.loaded is new


def test_later_request_wins(tmp_path):
    runner, _ = make(tmp_path, mode=Mode.OBSERVE)
    runner.step()
    a = version(tmp_path / "a", "toy-a")
    b = version(tmp_path / "b", "toy-b")
    runner.request_swap(a)
    runner.request_swap(b)
    runner.step()
    assert runner.loaded is b
    assert [e.detail["scenario"] for e in swaps(runner)] == ["toy-b"]


def test_run_log_marks_the_swap(tmp_path):
    clock = FakeClock()
    old = version(tmp_path / "v1", "toy")
    log = RunLog(tmp_path / "run.jsonl")
    runner = Runner(old, ToyBackend(clock, start="menu"), clock, mode=Mode.OBSERVE,
                    seed=1, run_log=log)
    runner.step()
    runner.request_swap(version(tmp_path / "v2", "toy-v2"))
    runner.step()
    runner.step()
    log.close()
    assert [ln["swapped"] for ln in RunLog.read(tmp_path / "run.jsonl")] == [False, True, False]


def renamed_picks(doc):
    """v2: its own pick ids, and a lower bar so row 0 (12) is the one picked."""
    for i, ev in enumerate(doc["states"]["list"]["events"]):
        ev["id"] = f"v2_pick_row_{i}"
        ev["conditions"][1]["params"]["right"] = 10


def test_swap_lands_on_the_arrival_step_live(tmp_path):
    runner, _ = make(tmp_path, start="menu")
    assert runner.step().fired == ["start"] and runner.status is RunStatus.EXPECTING
    new = version(tmp_path / "v2", "toy-v2", edit=renamed_picks)
    runner.request_swap(new)
    arrived = runner.step()
    assert arrived.state == "list" and arrived.swapped
    assert runner.loaded is new and not runner.pending_swap
    # The arrival step's events are the new version's.
    assert arrived.fired == ["v2_pick_row_0"]
    ids = {d.event_id for d in arrived.decisions}
    assert "v2_pick_row_0" in ids and not ids & {"pick_row_0", "pick_row_1", "pick_row_2"}
    assert runner.backend.chosen_row == 0
    assert [e.detail["scenario"] for e in swaps(runner)] == ["toy-v2"]


def test_swap_defers_when_arrival_state_is_not_in_the_new_version(tmp_path):
    def no_list(doc):
        doc["states"]["menu"]["events"][0]["expect"]["state"] = "result"
        del doc["states"]["list"]

    runner, _ = make(tmp_path, start="menu")
    runner.step()
    new = version(tmp_path / "v2", "toy-v2", edit=no_list)
    runner.request_swap(new)
    arrived = runner.step()
    assert arrived.state == "list" and not arrived.swapped and runner.pending_swap
    assert arrived.fired == ["pick_row_1"]          # the old version still runs here
    nxt = runner.step()                              # arrival at result: in both versions
    assert nxt.state == "result" and nxt.swapped and runner.loaded is new


class FittingToy(ToyBackend):
    """A toy that records each view fix with the number of captures before it."""
    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.fits = []

    def fix_view(self, w, h, scale):
        self.fits.append((self.captures, w, h))
        return True


def test_swap_with_another_view_waits_for_the_next_step_start(tmp_path):
    def wider(doc):
        doc["viewport"] = [doc["viewport"][0] + 10, doc["viewport"][1]]

    clock = FakeClock()
    old = version(tmp_path / "v1", "toy")
    backend = FittingToy(clock, start="menu")
    runner = Runner(old, backend, clock, mode=Mode.SAFE, seed=1)
    assert runner.step().fired == ["start"] and runner.status is RunStatus.EXPECTING
    new = version(tmp_path / "v2", "toy-v2", edit=wider)
    runner.request_swap(new)
    arrived = runner.step()
    # This frame was captured for the old view: the new version may not act on it.
    assert arrived.state == "list" and not arrived.swapped and runner.pending_swap
    assert runner.loaded is old
    captures = backend.captures
    after = runner.step()
    assert after.swapped and runner.loaded is new
    vw, vh = new.scenario.viewport
    assert backend.fits[-1] == (captures, vw, vh)  # fitted before this step's capture
