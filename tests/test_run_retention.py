# PlayLikeMe - keeping only the newest runs of a scenario
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json

from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.host import RunnerHost
from playlikeme.store.handoffs import HandoffQueue
from playlikeme.store.samples import Mark
from playlikeme.store.workspace import Workspace
from test_daemon_host import endless_backend, ended, frames, make, wait_for


def _runs(ws, scenario="toy", n=8):
    for _ in range(n):
        ws.new_run(scenario).log.close()


def _left(ws, scenario="toy"):
    return ws.runs(scenario)


def test_the_newest_three_runs_by_number_are_kept(tmp_path):
    ws = Workspace(tmp_path)
    _runs(ws, "toy", 12)                      # toy-0001 .. toy-0012
    ws.prune_runs("toy")
    assert _left(ws) == [f"toy-{i:04d}" for i in range(10, 13)]
    assert not (ws.runs_dir / "toy-0001").exists()


def test_other_scenarios_are_counted_apart(tmp_path):
    ws = Workspace(tmp_path)
    _runs(ws, "toy", 7)
    _runs(ws, "other", 2)
    ws.prune_runs()
    assert len(_left(ws, "toy")) == 3 and len(_left(ws, "other")) == 2


def test_a_run_in_progress_is_never_deleted(tmp_path):
    ws = Workspace(tmp_path)
    _runs(ws, "toy", 9)
    ws.prune_runs("toy", skip={"toy-0001"})
    assert "toy-0001" in _left(ws) and "toy-0002" not in _left(ws)
    assert len(_left(ws)) == 4                 # the newest three, and the one in progress


def test_a_run_a_pending_handoff_names_is_never_deleted(tmp_path):
    ws = Workspace(tmp_path)
    _runs(ws, "toy", 9)
    queue = HandoffQueue(ws.queue_file)
    queue.add(None, "see this", [Mark("run/toy-0002/0123456789abcdef", (0, 0, 4, 4), "should_match", "t")],
              "2026-01-01")
    queue.add(None, "see run/toy-0003/0123456789abcdef", [], "2026-01-01")
    inc = ws.incidents_dir / "toy-000001-stuck"
    inc.mkdir(parents=True)
    (inc / "incident.json").write_text(json.dumps({"run": "toy-0004"}), encoding="utf-8")
    queue.add("toy-000001-stuck", "x", [], "2026-01-01")
    ws.prune_runs("toy")
    assert {"toy-0002", "toy-0003", "toy-0004"} <= set(_left(ws))
    assert "toy-0001" not in _left(ws)


def test_an_answered_or_withdrawn_handoff_protects_nothing(tmp_path):
    ws = Workspace(tmp_path)
    _runs(ws, "toy", 9)
    queue = HandoffQueue(ws.queue_file)
    a = queue.add(None, "run/toy-0001/0123456789abcdef", [], "2026-01-01")
    b = queue.add(None, "run/toy-0002/0123456789abcdef", [], "2026-01-01")
    queue.answer(a, "done", None)
    queue.withdraw(b)
    ws.prune_runs("toy")
    assert "toy-0001" not in _left(ws) and "toy-0002" not in _left(ws)


def test_the_count_is_a_workspace_setting(tmp_path):
    ws = Workspace(tmp_path)
    assert ws.runs_keep == 3
    (tmp_path / "workspace.json").write_text(json.dumps({"runs_keep": 2}), encoding="utf-8")
    assert ws.runs_keep == 2
    _runs(ws, "toy", 6)
    ws.prune_runs("toy")
    assert _left(ws) == ["toy-0005", "toy-0006"]


def test_a_count_below_one_is_clamped_to_one(tmp_path):
    ws = Workspace(tmp_path)
    for bad in (0, -3):
        (tmp_path / "workspace.json").write_text(json.dumps({"runs_keep": bad}), encoding="utf-8")
        assert ws.runs_keep == 1
    for bad in ("x", None, 2.5, True):
        (tmp_path / "workspace.json").write_text(json.dumps({"runs_keep": bad}), encoding="utf-8")
        assert ws.runs_keep == 3
    (tmp_path / "workspace.json").write_text("{broken", encoding="utf-8")
    assert ws.runs_keep == 3


def test_pruning_is_idempotent(tmp_path):
    ws = Workspace(tmp_path)
    _runs(ws, "toy", 8)
    ws.prune_runs("toy")
    ws.prune_runs("toy")
    assert len(_left(ws)) == 3


def test_daemon_start_prunes_older_runs(tmp_path):
    root = toy_workspace(tmp_path)
    ws = Workspace(root)
    _runs(ws, "toy", 8)
    RunnerHost(Authoring(root, FakeClock()), Bus(), FakeClock, endless_backend)
    assert len(_left(ws)) == 3


def test_a_new_run_leaves_room_for_itself(tmp_path):
    auth, bus, host = make(tmp_path)
    _runs(auth.ws, "toy", 8)
    sub = bus.subscribe()
    rid = host.replay("toy", frames(tmp_path, 3))
    wait_for(sub, ended(rid))
    host.shutdown()
    assert len(_left(auth.ws)) == 3 and rid in _left(auth.ws)
