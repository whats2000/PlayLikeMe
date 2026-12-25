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
from playlikeme.store.marks import Mark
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
    assert not (ws.run_dir("toy-0001")).exists()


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


def test_a_handoff_protects_no_run(tmp_path):
    # a handoff keeps its own copies of the frames it names, so runs go by count alone
    ws = Workspace(tmp_path)
    _runs(ws, "toy", 9)
    queue = HandoffQueue(ws.queue_file)
    queue.add(None, "see this", [Mark("run/toy-0002/0123456789abcdef", (0, 0, 4, 4), "should_match", "t")],
              "2026-01-01")
    queue.add(None, "see run/toy-0003/0123456789abcdef", [], "2026-01-01")
    ws.prune_runs("toy")
    assert _left(ws) == ["toy-0007", "toy-0008", "toy-0009"]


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


# -- an incident is kept in its run's folder, and goes with it ---------------------------------

def _scenario_ws(tmp_path):
    ws = Workspace(tmp_path)
    ws.scenario_dir("toy").mkdir(parents=True)
    return ws


def _incident(folder, name, run=None):
    d = folder / name.removeprefix("toy-")
    d.mkdir(parents=True)
    data = {"bundle_schema": 1, "kind": "unknown_state"}
    if run is not None:
        data["run"] = run
    (d / "incident.json").write_text(json.dumps(data), encoding="utf-8")
    return name


def test_an_incident_is_written_in_its_runs_folder_and_found_by_id(tmp_path):
    ws = _scenario_ws(tmp_path)
    _runs(ws, "toy", 1)
    folder = ws.run_incidents_dir("toy-0001")
    assert folder == ws.run_dir("toy-0001") / "incidents"
    iid = _incident(folder, "toy-000012-unknown_state", run="toy-0001")
    assert ws.incident_dir(iid) == folder / "000012-unknown_state"
    assert ws.incident_owner(iid) == ("toy", "toy-0001")
    assert ws.incidents("toy") == [iid] and ws.incidents() == [iid]


def test_a_runs_incidents_go_with_it(tmp_path):
    ws = _scenario_ws(tmp_path)
    _runs(ws, "toy", 5)                                    # toy-0003..toy-0005 stay
    _incident(ws.run_incidents_dir("toy-0001"), "toy-000010-unknown_state")
    kept = _incident(ws.run_incidents_dir("toy-0004"), "toy-000011-unknown_state")
    ws.prune_runs("toy")
    assert ws.incidents("toy") == [kept]


def test_an_incident_id_is_unique_among_the_scenarios_runs(tmp_path):
    # two runs pausing at the same step for the same reason: the second gets its own id
    from fixtures.toy import ToyBackend
    from playlikeme.clock import FakeClock
    from playlikeme.engine.runner import Mode, Runner
    ws = Workspace(toy_workspace(tmp_path))
    auth = Authoring(ws.root, FakeClock())
    ids = []
    for _ in range(2):
        run = auth.ws.new_run("toy")
        clock = FakeClock()
        runner = Runner(auth.load_live("toy"), ToyBackend(clock, start="blank"), clock, mode=Mode.LIVE,
                        incidents_dir=auth.ws.run_incidents_dir(run.id), run_log=run.log, frame_store=run.frames)
        report = runner.run(100)[-1]
        run.log.close()
        assert report.incident.parent == run.dir / "incidents"
        ids.append(f"toy-{report.incident.name}")
    assert ids[0] != ids[1] and ids[1] == ids[0] + "-2"
    assert sorted(auth.ws.incidents("toy")) == sorted(ids)
    assert [auth.ws.incident_owner(i) for i in ids] == [("toy", "toy-0001"), ("toy", "toy-0002")]


def test_an_incident_not_kept_has_no_folder(tmp_path):
    ws = _scenario_ws(tmp_path)
    _runs(ws, "toy", 1)
    assert ws.incident_dir("toy-000012-unknown_state") is None
    assert ws.incident_dir("b1") is None and ws.incident_dir("../x") is None

