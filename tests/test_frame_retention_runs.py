# PlayLikeMe - run-end frame cleanup in the workspace and the daemon host
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json

import numpy as np
from starlette.testclient import TestClient

from fixtures.toy import render
from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.authoring.verify import _frame_refs
from playlikeme.clock import FakeClock
from playlikeme.daemon import uidata
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.host import RunnerHost
from playlikeme.engine.frames import FrameStore
from playlikeme.frame import Frame
from playlikeme.store.workspace import Workspace
from test_daemon_host import endless_backend, ended, frames, make, wait_for


def _frame(seed):
    rng = np.random.default_rng(seed)
    return Frame(image=rng.integers(0, 256, (16, 16, 3), dtype=np.uint8), t_ms=0, seq=seed)


def _png_count(ws, rid):
    return len(list((ws.runs_dir / rid / "frames").glob("*.png")))


def _legacy_run(ws, rid, states, anomalies=()):
    """A run from before pinning: a log and frames, and no record of what to keep."""
    run = ws.new_run(rid.rsplit("-", 1)[0], keep_recent=0)
    assert run.id == rid
    store = run.frames
    with (run.dir / "log.jsonl").open("w", encoding="utf-8") as f:
        for i, state in enumerate(states):
            fid = store.put(_frame(i + 1000 * int(rid[-4:])))
            f.write(json.dumps({"t_ms": i, "seq": i, "state": state, "fired": [], "refused": [],
                                "status": "paused" if i in anomalies else "running",
                                "pause": {"kind": "stuck", "reason": "x"} if i in anomalies else None,
                                "frame": fid}) + "\n")
    store.pinned.clear()
    (run.dir / "frames" / "pins.json").unlink(missing_ok=True)
    return run


def test_finish_runs_shrinks_an_older_run_to_recent_frames_per_state(tmp_path):
    ws = Workspace(tmp_path)
    states = ["a"] * 30 + ["b"] * 30
    _legacy_run(ws, "toy-0001", states)
    ws.finish_runs("toy")
    assert _png_count(ws, "toy-0001") == 20       # latest ten of each state, no anomaly


def test_finish_runs_pins_around_a_logged_pause_of_an_older_run(tmp_path):
    ws = Workspace(tmp_path)
    _legacy_run(ws, "toy-0001", ["a"] * 60, anomalies={30})
    ws.finish_runs("toy")
    # ten before the pause, the pause, ten after, and the latest ten (all in range)
    assert _png_count(ws, "toy-0001") == 31


def test_finish_runs_leaves_a_run_in_progress_alone(tmp_path):
    ws = Workspace(tmp_path)
    _legacy_run(ws, "toy-0001", ["a"] * 30)
    _legacy_run(ws, "toy-0002", ["a"] * 30)
    ws.finish_runs("toy", skip={"toy-0002"})
    assert _png_count(ws, "toy-0001") == 10 and _png_count(ws, "toy-0002") == 30


def test_finishing_twice_is_harmless(tmp_path):
    ws = Workspace(tmp_path)
    _legacy_run(ws, "toy-0001", ["a"] * 30)
    ws.finish_runs()
    ws.finish_runs()
    assert _png_count(ws, "toy-0001") == 10


def test_a_gone_frame_reads_as_none(tmp_path):
    ws = Workspace(tmp_path)
    _legacy_run(ws, "toy-0001", ["a"] * 30)
    ws.finish_runs()
    log = [json.loads(ln) for ln in (ws.runs_dir / "toy-0001" / "log.jsonl").read_text().splitlines()]
    assert ws.frame(f"run/toy-0001/{log[0]['frame']}") is None
    assert ws.frame(f"run/toy-0001/{log[-1]['frame']}") is not None


def test_a_finished_host_run_keeps_only_pins_and_recent_frames(tmp_path):
    auth, bus, host = make(tmp_path)
    sub = bus.subscribe()
    rid = host.replay("toy", frames(tmp_path, 40))
    wait_for(sub, ended(rid))
    host.shutdown()
    d = auth.ws.runs_dir / rid / "frames"
    assert (d / "pins.json").is_file()
    got = uidata.state_frames(auth, "toy")
    assert set(got) >= {"menu", "list", "result"}
    for info in got.values():
        assert auth.ws.frame(info["frame"]) is not None


def test_starting_a_run_cleans_earlier_runs_of_that_scenario(tmp_path):
    auth, bus, host = make(tmp_path)
    _legacy_run(auth.ws, "toy-0001", ["menu"] * 40)
    sub = bus.subscribe()
    rid = host.replay("toy", frames(tmp_path, 3))
    wait_for(sub, ended(rid))
    host.shutdown()
    assert _png_count(auth.ws, "toy-0001") == 10


def test_daemon_start_cleans_runs_of_earlier_sessions(tmp_path):
    root = toy_workspace(tmp_path)
    ws = Workspace(root)
    _legacy_run(ws, "toy-0001", ["menu"] * 40)
    RunnerHost(Authoring(root, FakeClock()), Bus(), FakeClock, endless_backend)
    assert _png_count(ws, "toy-0001") == 10


def test_a_run_in_progress_is_never_among_the_runs_cleaned(tmp_path, monkeypatch):
    auth, bus, host = make(tmp_path)
    rid = host.start("toy", "tab")
    seen = []
    real = auth.ws.finish_runs
    monkeypatch.setattr(auth.ws, "finish_runs",
                        lambda scenario=None, skip=(): (seen.append(set(skip)), real(scenario, skip))[1])
    host._finish_old("toy")
    host.shutdown()
    assert seen == [{rid}]


def test_verify_still_finds_recent_frames_of_every_state_after_cleanup(tmp_path):
    root = toy_workspace(tmp_path)
    ws = Workspace(root)
    states = ["menu"] * 15 + ["list"] * 12 + ["result"] * 3
    _legacy_run(ws, "toy-0001", states)
    ws.finish_runs("toy")
    auth = Authoring(root, FakeClock())
    refs = _frame_refs(auth, "toy", 200)
    by_state = {}
    for ln in (ws.runs_dir / "toy-0001" / "log.jsonl").read_text().splitlines():
        rec = json.loads(ln)
        if f"run/toy-0001/{rec['frame']}" in refs:
            by_state.setdefault(rec["state"], []).append(rec["frame"])
    assert {s: len(v) for s, v in by_state.items()} == {"menu": 10, "list": 10, "result": 3}


def test_routes_degrade_to_no_frame_when_a_frame_was_cleaned(tmp_path):
    from test_daemon_uidata import Api
    api = Api(tmp_path)
    try:
        ws = api.auth.ws
        _legacy_run(ws, "toy-0001", ["menu"] * 30)
        gone = json.loads((ws.runs_dir / "toy-0001" / "log.jsonl").read_text().splitlines()[0])
        ws.finish_runs("toy")
        ref = f"run/toy-0001/{gone['frame']}"
        step = api.get("/api/runs/toy-0001/steps/0")
        assert step.status_code == 200 and step.json()["frame"] == ref
        assert api.get(f"/frames/{ref}").status_code == 404
        assert api.post("/api/scenarios/toy/identify", {"frame": ref}).status_code == 404
        run = api.get("/api/ui/run?scenario=toy&run=toy-0001")
        assert run.status_code == 200
    finally:
        api.host.shutdown()


def _log_run(ws, name, rows):
    """rows: (t_ms, state, refused, status). Every row keeps a frame."""
    run = ws.new_run(name, keep_recent=0)
    with (run.dir / "log.jsonl").open("w", encoding="utf-8") as f:
        for i, (t, state, refused, status) in enumerate(rows):
            fid = run.frames.put(_frame(i + 5000))
            f.write(json.dumps({"t_ms": t, "seq": i, "state": state, "fired": [], "refused": refused,
                                "status": status, "pause": None, "frame": fid}) + "\n")
    (run.dir / "frames" / "pins.json").unlink(missing_ok=True)
    return run


def _kept_after(ws, run):
    ws.finish_runs()
    return len(list((run.dir / "frames").glob("*.png")))


def test_rebuild_ignores_a_brief_unknown_streak(tmp_path):
    ws = Workspace(tmp_path)
    rows = [(i * 100, "a", [], "running") for i in range(40)]
    rows += [(4000 + i * 100, None, [], "running") for i in range(19)]
    rows += [(6000 + i * 100, "a", [], "running") for i in range(40)]
    run = _log_run(ws, "toy", rows)
    assert _kept_after(ws, run) == 10        # nothing pinned: the latest ten of "a"


def test_rebuild_pins_a_long_unknown_streak(tmp_path):
    ws = Workspace(tmp_path)
    rows = [(i * 100, "a", [], "running") for i in range(40)]
    rows += [(4000 + i * 100, None, [], "running") for i in range(52)]
    rows += [(9200 + i * 100, "a", [], "running") for i in range(40)]
    run = _log_run(ws, "toy", rows)
    # ten before, the 52-step streak, ten after, and the latest ten of "a"
    assert _kept_after(ws, run) == 10 + 52 + 10 + 10


def test_rebuild_ignores_brief_settle_refusals_but_not_other_refusals(tmp_path):
    ws = Workspace(tmp_path)
    settle = [["e", "did not settle"]]
    rows = [(i * 100, "a", settle if 10 <= i < 20 else [], "running") for i in range(60)]
    run = _log_run(ws, "toy", rows)
    assert _kept_after(ws, run) == 10
    ws2 = Workspace(tmp_path / "two")
    rows = [(i * 100, "a", [["e", "screen changed"]] if i == 30 else [], "running") for i in range(60)]
    run2 = _log_run(ws2, "toy", rows)
    assert _kept_after(ws2, run2) == 31       # ten before, itself, ten after, and the latest ten (50-59)


def test_a_run_finalized_under_the_old_rule_is_refinalized(tmp_path):
    ws = Workspace(tmp_path)
    rows = [(i * 100, "a", [["e", "did not settle"]] if i % 2 else [], "running") for i in range(60)]
    run = _log_run(ws, "toy", rows)
    ids = [json.loads(ln)["frame"] for ln in (run.dir / "log.jsonl").read_text().splitlines()]
    (run.dir / "frames" / "pins.json").write_text(
        json.dumps({"pinned": ids, "state_recent": {"a": ids[-10:]}}), encoding="utf-8")   # old rule: no version
    assert _kept_after(ws, run) == 10
    assert json.loads((run.dir / "frames" / "pins.json").read_text())["version"] >= 2


def test_the_host_does_not_wait_for_old_run_cleanup(tmp_path):
    import threading
    from playlikeme.store.janitor import Janitor
    root = toy_workspace(tmp_path)
    auth = Authoring(root, FakeClock())
    gate = threading.Event()
    calls = []
    auth.ws.prune_runs = lambda *a, **k: (calls.append("prune"), gate.wait(10))
    auth.ws.finish_runs = lambda *a, **k: calls.append("finish")
    jan = Janitor()
    host = RunnerHost(auth, Bus(), FakeClock, lambda t: None, janitor=jan)   # returns while pruning is stuck
    host._finish_old("toy", leaving=1)                                        # so does a new run's cleanup
    assert not gate.is_set() and "finish" not in calls
    gate.set()
    assert jan.drain(10)
    assert calls.count("prune") == 2 and calls.count("finish") == 2
    host.shutdown()


def test_cleanup_asked_for_earlier_leaves_a_run_that_began_since_alone(tmp_path):
    import threading
    from playlikeme.store.janitor import Janitor
    root = toy_workspace(tmp_path)
    auth = Authoring(root, FakeClock())
    old = _legacy_run(auth.ws, "toy-0001", ["a"] * 30)
    jan = Janitor()
    gate = threading.Event()
    jan.submit(gate.wait)                         # the worker is busy: the cleanup waits its turn
    host = RunnerHost(auth, Bus(), FakeClock, lambda t: None, janitor=jan)
    host._finish_old("toy", leaving=1)
    new = _legacy_run(auth.ws, "toy-0002", ["a"] * 30)    # a run starts meanwhile (and is not hosted yet)
    gate.set()
    assert jan.drain(10)
    assert _png_count(auth.ws, "toy-0001") == 10          # the old run was cleaned
    assert _png_count(auth.ws, "toy-0002") == 30          # the new one was not
    host.shutdown()


def test_a_run_ends_without_waiting_for_its_frames_to_be_deleted(tmp_path):
    import threading
    from playlikeme.store.janitor import Janitor
    jan = Janitor()
    root = toy_workspace(tmp_path)
    auth = Authoring(root, FakeClock())
    host = RunnerHost(auth, Bus(), FakeClock, lambda t: None, janitor=jan)
    run = auth.ws.new_run("toy", keep_recent=0)
    assert run.frames.janitor is jan
    ids = []
    for i in range(20):
        ids.append(run.frames.put(_frame(i)))
        run.frames.step(i, ids[-1])
    gate = threading.Event()
    jan.submit(gate.wait)
    run.frames.finalize()                                  # returns while the deletion is still queued
    assert _png_count(auth.ws, run.id) == 20
    gate.set()
    assert jan.drain(10)
    assert _png_count(auth.ws, run.id) == 0
    host.shutdown()
