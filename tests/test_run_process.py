# PlayLikeMe - tests for runs in a process of their own
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import threading
import time

import pytest
from fixtures.runs import read_run

from fixtures import remote
from fixtures.toy import toy_doc, write_toy_scenario
from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring, Author
from playlikeme.clock import FakeClock
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.host import RunnerHost
from playlikeme.daemon.uidata import ui_run
from playlikeme.daemon.worker import RunProcess
from playlikeme.engine.frames import FrameStore
from playlikeme.engine.rundb import RunDb, open_run
from playlikeme.engine.runlog import RunLog
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.scenario.load import load_scenario
from playlikeme.store.git import StoreError
from playlikeme.store.janitor import Janitor

WAIT_S = 30


def factory(make):
    def backend_factory(target):
        raise AssertionError("an isolated run makes its backend in its own process")
    backend_factory.isolated = lambda: make
    return backend_factory


@pytest.fixture
def hosted(tmp_path):
    hosts = []

    def make(backend):
        auth, bus = Authoring(toy_workspace(tmp_path), FakeClock()), Bus()
        hosts.append(RunnerHost(auth, bus, FakeClock, factory(backend)))
        return auth, bus.subscribe(maxsize=100_000), hosts[-1]
    yield make
    for h in hosts:
        h.shutdown(WAIT_S)


def until(sub, pred):
    seen, deadline = [], time.monotonic() + WAIT_S
    while (left := deadline - time.monotonic()) > 0:
        item = sub.get(timeout=left)
        if item is not None:
            seen.append(item)
            if pred(item):
                return item, seen
    raise AssertionError(f"not seen; last {seen[-3:]}")


def status(*names):
    return lambda it: it["type"] == "run" and it["status"] in names


def step(it):
    return it["type"] == "step"


def lines(auth, rid):
    return read_run(auth.ws.run_dir(rid))


def finished(host, rid, sub):
    """Wait until the run's files are written; what was published meanwhile."""
    assert host._runs[rid].done.wait(WAIT_S)
    seen = []
    while (item := sub.get(timeout=0)) is not None:
        seen.append(item)
    return seen


def test_a_run_acts_logs_and_streams_from_its_own_process(hosted):
    auth, sub, host = hosted(remote.toy)
    rid = host.start("toy", "tab", mode="live")
    assert isinstance(host._runs[rid].runner, RunProcess)
    _, seen = until(sub, lambda it: step(it) and it["acts"])
    assert any(it["type"] == "run" and it["title"] == "Toy tab" for it in seen)
    host.stop(rid)
    end, more = until(sub, status("stopped"))
    assert end["reason"] == "stopped by the author"
    more += finished(host, rid, sub)
    log = {ln["seq"]: ln for ln in reversed(lines(auth, rid))}
    items = [it for it in seen + more if step(it)]
    assert [it["seq"] for it in items] == sorted({it["seq"] for it in items})
    for it in items:
        ln = log[it["seq"]]
        assert (it["acts"], it["t_ms"], it["state"]) == (ln["acts"], ln["t_ms"], ln["state"])
        assert it["frame"] == (f"run/{rid}/{ln['frame']}" if ln["frame"] else None)
    assert host._runs[rid].runner is None


def test_hold_and_resume(hosted):
    _, sub, host = hosted(remote.menu)
    rid = host.start("toy", "tab", mode="observe")
    until(sub, step)
    host.hold(rid)
    until(sub, status("held"))
    host.resume(rid)
    until(sub, status("running"))
    until(sub, step)


def test_a_yielded_run_says_why_in_every_language(hosted):
    _, sub, host = hosted(remote.in_use)
    host.start("toy", "tab", mode="live")
    item, _ = until(sub, status("yielded"))
    assert item["reason"] and item["reasons"]["en"] == item["reason"]
    assert item["reasons"]["zh-TW"] not in ("", item["reason"])


def test_a_run_on_no_tab_ends_with_the_reason(hosted):
    _, sub, host = hosted(remote.no_tab)
    host.start("toy", "nowhere", mode="live")
    assert until(sub, status("error"))[0]["reason"] == "no tab matches nowhere"


def test_a_failure_in_the_loop_ends_the_run_with_its_first_line(hosted):
    auth, sub, host = hosted(remote.breaks)
    rid = host.start("toy", "tab", mode="observe")
    assert until(sub, status("error"))[0]["reason"] == "capture broke"
    finished(host, rid, sub)
    assert lines(auth, rid)


def test_a_process_that_dies_ends_the_run(hosted):
    _, sub, host = hosted(remote.dies)
    host.start("toy", "tab", mode="observe")
    assert until(sub, status("error"))[0]["reason"] == "the run's process ended unexpectedly"


def test_a_stop_is_told_before_what_is_still_to_be_written(hosted):
    """The writer is behind: the stop does not wait for it, and nothing it has left is lost."""
    auth, sub, host = hosted(remote.slow_disk)
    rid = host.start("toy", "tab", mode="observe")
    for _ in range(5):
        until(sub, step)
    host.stop(rid)
    end, _ = until(sub, status("stopped", "error"))
    assert (end["status"], end["reason"]) == ("stopped", "stopped by the author")
    assert not host._runs[rid].done.is_set()
    assert lines(auth, rid)[-1]["status"] != "stopped"
    rest = finished(host, rid, sub)
    late = [it["seq"] for it in rest if step(it)]
    # told again once all is written and the frames are swept: the panel reads the run then
    assert end["written"] is False
    assert not [it for it in rest if it["type"] == "run"]     # a new run may have begun by now
    # nothing of this run follows it (the usage of every run's frames, `frames.usage`, may)
    assert [it for it in rest if it.get("run") == rid][-1] == {"type": "written", "scenario": "toy", "run": rid}
    log = lines(auth, rid)
    assert len(late) > 3 and late == sorted(late)        # the panel still gets the last steps
    assert (log[-1]["status"], log[-1]["stop"]) == ("stopped", "stopped by the author")
    assert [ln["seq"] for ln in log[:-1]] == list(range(log[0]["seq"], log[0]["seq"] + len(log) - 1))


def test_a_new_run_starts_while_the_last_one_is_still_being_written(hosted):
    _, sub, host = hosted(remote.slow_disk)
    old = host.start("toy", "tab", mode="observe")
    for _ in range(5):
        until(sub, step)
    host.stop(old)
    until(sub, status("stopped"))
    new = host.start("toy", "tab", mode="observe")
    assert not host._runs[old].done.is_set()
    until(sub, lambda it: step(it) and it["run"] == new)


def test_how_a_run_ended_is_known_without_its_last_steps(hosted):
    """The daemon went before the writer was done: the run was stopped, not lost."""
    auth, sub, host = hosted(remote.slow_disk)
    rid = host.start("toy", "tab", mode="observe")
    for _ in range(5):
        until(sub, step)
    host.stop(rid)
    until(sub, status("stopped"))
    run = ui_run(auth, "toy", rid, [])["run"]
    assert (run["status"], run["reason"]) == ("stopped", "stopped by the author")


@pytest.mark.parametrize("held", [False, True])
def test_a_new_version_is_taken_by_the_run(hosted, tmp_path, held):
    auth, sub, host = hosted(remote.menu)
    rid = host.start("toy", "tab", mode="observe")
    until(sub, step)
    if held:
        host.hold(rid)
        until(sub, status("held"))
    doc = toy_doc()
    doc["states"]["menu"]["identify"][0]["params"]["threshold"] = 0.85
    text = (write_toy_scenario(tmp_path / "next", doc)).read_text(encoding="utf-8")
    ref = auth.propose("toy", {"toy.yaml": text}, "tune", Author("agent", "t"))
    state = auth.go_live("toy", ref)
    if held:
        assert (state.live, state.going_live) == (2, None)      # it waits: it switches at once
    until(sub, lambda it: step(it) and it["swapped"])
    state = auth.live_state("toy")
    assert (state.live, state.going_live) == (2, None)


# -- the writer thread --------------------------------------------------------

def test_the_loop_never_waits_for_the_disk_or_a_listener(tmp_path):
    """With the first write stuck, the loop goes on; afterwards everything is written in order."""
    stuck = threading.Event()

    class Slow(FrameStore):
        def put(self, frame, state=None):
            assert stuck.wait(WAIT_S)
            return super().put(frame, state)
    clock, writer, told = FakeClock(), Janitor("w"), []
    from fixtures.toy import ToyBackend
    runner = Runner(load_scenario(write_toy_scenario(tmp_path / "s")), ToyBackend(clock), clock, mode=Mode.LIVE,
                    run_log=RunDb(tmp_path / "run.db"), frame_store=Slow(tmp_path / "f"), writer=writer)
    runner.subscribe(lambda r: told.append((r.seq, r.frame)))
    reports = runner.run(12)
    assert len(reports) == 12 and told == []
    stuck.set()
    assert writer.close(WAIT_S)
    log = read_run(tmp_path)
    assert [(ln["seq"], ln["frame"]) for ln in log] == told == [(r.seq, r.frame) for r in reports]
    assert any(f for _, f in told)


def test_a_writer_far_behind_sheds_the_detail_of_quiet_steps_and_nothing_else(tmp_path, monkeypatch):
    """What waits to be written has a limit, so a slow disk cannot fill the memory."""
    from fixtures.toy import ToyBackend
    from playlikeme.engine import runner as engine
    monkeypatch.setattr(engine, "QUEUE_STEPS", 5)
    go, clock, writer = threading.Event(), FakeClock(), Janitor("w")
    writer.submit(lambda: go.wait(WAIT_S))
    waiting = []
    submit = writer.submit
    monkeypatch.setattr(writer, "submit", lambda fn, key=None: waiting.append(fn) or submit(fn, key))
    db = RunDb(tmp_path / "run.db")
    runner = Runner(load_scenario(write_toy_scenario(tmp_path / "s")), ToyBackend(clock, start="list"), clock,
                    mode=Mode.OBSERVE, run_log=db, frame_store=FrameStore(tmp_path / "f"), writer=writer)
    reports = runner.run(30)
    runner.stop("enough")
    runner.step()
    go.set()
    assert writer.close(WAIT_S)
    db.close()
    log = read_run(tmp_path)
    assert [ln["seq"] for ln in log][:30] == [r.seq for r in reports]       # every step is there
    assert log[-1]["status"] == "stopped" and log[-1]["stop"] == "enough"
    assert all(ln["decisions"] and not ln.get("shed") for ln in log[:5])
    shed = [ln for ln in log if ln.get("shed")]
    assert len(shed) >= 20 and all(not ln["decisions"] for ln in shed)
    with open_run(tmp_path) as r:
        assert r.totals()["shed"] == len(shed) == sum(h["shed"] for h in r.overview(3600_000))


def test_a_busy_step_is_never_shed(tmp_path, monkeypatch):
    from fixtures.toy import ToyBackend
    from playlikeme.engine import runner as engine
    monkeypatch.setattr(engine, "QUEUE_STEPS", 0)
    go, clock, writer = threading.Event(), FakeClock(), Janitor("w")
    writer.submit(lambda: go.wait(WAIT_S))
    db = RunDb(tmp_path / "run.db")
    runner = Runner(load_scenario(write_toy_scenario(tmp_path / "s")), ToyBackend(clock), clock,
                    mode=Mode.LIVE, run_log=db, frame_store=FrameStore(tmp_path / "f"), writer=writer)
    runner.run(30)
    go.set()
    assert writer.close(WAIT_S)
    db.close()
    busy = [ln for ln in read_run(tmp_path) if ln["fired"] or ln["refused"] or ln["acts"] or ln["pause"]]
    assert busy and all(ln["decisions"] and ln["frame"] and not ln.get("shed") for ln in busy)


def test_a_log_is_the_same_with_and_without_a_writer(tmp_path):
    from fixtures.toy import ToyBackend
    out = []
    for name, writer in (("a", None), ("b", Janitor("w"))):
        clock = FakeClock()
        runner = Runner(load_scenario(write_toy_scenario(tmp_path / name)), ToyBackend(clock), clock,
                        mode=Mode.LIVE, run_log=RunLog(tmp_path / f"{name}.jsonl"),
                        frame_store=FrameStore(tmp_path / f"{name}-f"), writer=writer)
        for _ in range(20):
            if runner.step().status is RunStatus.STOPPED:
                break
        if writer:
            assert writer.close(WAIT_S)
        out.append((tmp_path / f"{name}.jsonl").read_text(encoding="utf-8"))
    assert out[0] == out[1]


@pytest.mark.parametrize("end", ["hold", "stop"])
def test_the_latest_frame_is_seen_from_memory_and_a_hold_or_the_end_keeps_it(hosted, end):
    auth, sub, host = hosted(remote.menu)
    rid = host.start("toy", "tab", mode="observe")
    until(sub, lambda it: step(it) and it["seq"] >= 5 and it["frame"] is None)
    files = len(list(auth.ws.run_dir(rid).glob("frames/*.png")))
    seq, png = host.look(rid, 200)
    assert seq >= 5 and png.startswith(b"\x89PNG")
    assert len(list(auth.ws.run_dir(rid).glob("frames/*.png"))) == files     # nothing is saved for it
    getattr(host, end)(rid)
    kept, _ = until(sub, lambda it: it["type"] == "held")
    assert auth.ws.frame(kept["frame"]) is not None
    if end == "hold":
        assert host.look(rid)[0] == kept["seq"]                               # held, still answered
        host.stop(rid)
    finished(host, rid, sub)
    with pytest.raises(StoreError):
        host.look(rid)
    fid = kept["frame"].rsplit("/", 1)[1]
    at = [ln for ln in lines(auth, rid) if ln["seq"] == kept["seq"]]
    assert [ln["held"] for ln in at if ln.get("held")] == [fid] and not any(ln["frame"] for ln in at)
    assert auth.ws.frame(kept["frame"]) is not None                           # after the end too
    told = [s for s in ui_run(auth, "toy", rid, [])["run"]["steps"] if s["seq"] == kept["seq"]]
    assert [s["held"] for s in told if s["held"]] == [kept["frame"]] and not any(s["frame"] for s in told)
    (auth.ws.run_dir(rid) / "frames" / f"{fid}.png").unlink()                 # cleared: no longer offered
    assert not any(s["held"] for s in ui_run(auth, "toy", rid, [])["run"]["steps"])
