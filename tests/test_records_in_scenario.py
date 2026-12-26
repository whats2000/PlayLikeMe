# PlayLikeMe - runs and incidents live in their scenario's folder
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""docs/superpowers/specs/2026-12-22-records-in-the-scenario.md: what a scenario recorded is in its
own folder (runs/, incidents/, .plm/), its git never versions it, and a workspace laid out the old
way is moved in once when `serve` starts."""
import json
import logging
import shutil
import subprocess
from pathlib import Path

from fixtures.runs import write_run
from fixtures.toy import render
from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.imageio import write_image
from playlikeme.store import records
from playlikeme.store.workspace import Workspace

IGNORE = """\
# what this computer recorded or keeps while running the scenario: never a version
runs/
incidents/
.plm/
# left behind by editors, systems and interrupted writes
*.tmp
__pycache__/
.DS_Store
Thumbs.db
desktop.ini
"""
FID = "aaaaaaaaaaaaaaa1"


def _git(d: Path, *args: str) -> str:
    return subprocess.run(["git", *args], cwd=d, capture_output=True, text=True, check=True).stdout


def _commits(d: Path) -> int:
    return int(_git(d, "rev-list", "--count", "HEAD").strip())


def _record_everything(ws: Workspace, sid: str) -> None:
    """A run with a frame, an incident and a draft trial's result, as the engine writes them."""
    run = ws.new_run(sid)
    write_image(run.dir / "frames" / f"{FID}.png", render("menu"))
    run.log.close()
    bundle = ws.run_incidents_dir(run.id) / "000003-unknown_state"
    (bundle / "frames").mkdir(parents=True, exist_ok=True)
    (bundle / "incident.json").write_text('{"scenario_id": "%s"}' % sid, encoding="utf-8")
    ws.drafts_dir(sid).mkdir(parents=True, exist_ok=True)
    (ws.drafts_dir(sid) / "1.json").write_text("{}", encoding="utf-8")
    ws.cache_dir(sid).mkdir(parents=True, exist_ok=True)
    ws.state_file(sid).write_text("{}", encoding="utf-8")


# -- where things are --------------------------------------------------------------------------

def test_a_run_and_an_incident_are_written_in_their_scenario(tmp_path):
    ws = Workspace(toy_workspace(tmp_path))
    run = ws.new_run("toy")
    run.log.close()
    folder = ws.scenarios_dir / "toy"
    assert run.id == "toy-0001" and run.dir == folder / "runs" / "0001" and run.dir.is_dir()
    assert ws.run_dir("toy-0001") == run.dir
    assert ws.run_incidents_dir("toy-0001") == run.dir / "incidents"
    assert ws.incident_dir("toy-000012-stuck") is None                 # none kept yet
    (run.dir / "incidents" / "000012-stuck").mkdir(parents=True)
    assert ws.incident_dir("toy-000012-stuck") == run.dir / "incidents" / "000012-stuck"
    assert ws.cache_dir("toy") == folder / ".plm" / "cache"
    assert ws.state_file("toy") == folder / ".plm" / "state.json"
    assert ws.drafts_dir("toy") == folder / ".plm" / "drafts"


def test_names_that_share_a_prefix_never_take_each_others_records(tmp_path):
    ws = Workspace(tmp_path)
    for sid in ("plm-space", "plm-space-ship"):
        (ws.scenarios_dir / sid).mkdir(parents=True)
    ws.new_run("plm-space").log.close()
    ws.new_run("plm-space-ship").log.close()
    ws.new_run("plm-space-ship").log.close()
    assert ws.runs("plm-space") == ["plm-space-0001"]
    assert ws.runs("plm-space-ship") == ["plm-space-ship-0001", "plm-space-ship-0002"]
    assert ws.run_dir("plm-space-ship-0002").parent.parent.name == "plm-space-ship"
    for iid, rid in (("plm-space-ship-000007-stuck", "plm-space-ship-0001"),
                     ("plm-space-000007-node_error-2", "plm-space-0001")):
        (ws.run_incidents_dir(rid) / iid[len(rid) - 4:]).mkdir(parents=True)
        assert ws.incident_dir(iid).parent.parent == ws.run_dir(rid)
    assert ws.incidents("plm-space") == ["plm-space-000007-node_error-2"]
    assert ws.incidents("plm-space-ship") == ["plm-space-ship-000007-stuck"]
    assert ws.runs() == ["plm-space-0001", "plm-space-ship-0001", "plm-space-ship-0002"]


def test_only_the_new_layout_is_read(tmp_path):
    # what was left in the old places (it could not move) is named in the log, never read
    ws = Workspace(tmp_path)
    (ws.scenarios_dir / "toy").mkdir(parents=True)
    write_run(tmp_path / "runs" / "gone-0001", [{"seq": 0, "t_ms": 0, "state": "menu"}])
    for d in (tmp_path / "incidents" / "toy-000001-stuck", ws.scenarios_dir / "toy" / "incidents" / "toy-000002-stuck"):
        (d / "frames").mkdir(parents=True)
        write_image(d / "frames" / "000001.png", render("list"))
    assert ws.runs() == [] and ws.read_run("gone-0001") is None
    assert ws.incidents() == [] and ws.incident_dir("toy-000001-stuck") is None
    assert ws.incident_dir("toy-000002-stuck") is None and ws.incident_dir("b1") is None
    assert ws.frame("incident/toy-000002-stuck/1") is None


def test_runs_keep_counts_each_scenario_in_its_own_folder(tmp_path):
    ws = Workspace(tmp_path)
    for sid in ("a", "a-b"):
        (ws.scenarios_dir / sid).mkdir(parents=True)
        for _ in range(5):
            ws.new_run(sid).log.close()
    ws.prune_runs()
    assert ws.runs("a") == ["a-0003", "a-0004", "a-0005"]
    assert ws.runs("a-b") == ["a-b-0003", "a-b-0004", "a-b-0005"]
    assert not (ws.scenarios_dir / "a" / "runs" / "0001").exists()


# -- what a scenario's git ignores ---------------------------------------------------------------

def test_a_new_scenario_ignores_what_it_records(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    a.versions("toy")                                   # the repository is made, first commit included
    folder = a.ws.scenarios_dir / "toy"
    assert (folder / ".gitignore").read_text(encoding="utf-8") == IGNORE
    assert ".gitignore" in _git(folder, "ls-files").split()
    _record_everything(a.ws, "toy")
    assert _git(folder, "status", "--porcelain") == ""


def test_a_scenario_without_a_gitignore_gets_the_lines_in_its_local_exclude(tmp_path):
    ws = Workspace(tmp_path)
    folder = ws.scenarios_dir / "old"
    folder.mkdir(parents=True)
    (folder / "old.yaml").write_text("id: old\n", encoding="utf-8")
    _git(folder, "init", "-q", "-b", "main")
    _git(folder, "add", "-A")
    _git(folder, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "first")
    (folder / ".git" / "info" / "exclude").write_text("# mine\nnotes/\n", encoding="utf-8")
    _record_everything(ws, "old")
    records._checked.clear()                           # as a new process would
    _record_everything(ws, "old")                       # a second time adds nothing
    lines = (folder / ".git" / "info" / "exclude").read_text(encoding="utf-8").splitlines()
    assert lines[:2] == ["# mine", "notes/"]
    assert [ln for ln in lines if ln in ("runs/", "incidents/", ".plm/")] == ["runs/", "incidents/", ".plm/"]
    assert _git(folder, "status", "--porcelain") == ""
    assert _commits(folder) == 1 and not (folder / ".gitignore").exists()


def test_the_authors_own_gitignore_is_never_edited(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    folder = a.ws.scenarios_dir / "toy"
    (folder / ".gitignore").write_text("notes/\n", encoding="utf-8")
    a.versions("toy")
    assert (folder / ".gitignore").read_text(encoding="utf-8") == "notes/\n"
    _record_everything(a.ws, "toy")
    assert _git(folder, "status", "--porcelain") == ""   # the exclude covers it


def test_a_scenario_that_records_can_still_go_live(tmp_path):
    """go_live refuses a scenario whose folder has changes git sees: the records are not ones."""
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    a.versions("toy")
    _record_everything(a.ws, "toy")
    assert a._repo("toy").dirty() == []


# -- moving what is there -------------------------------------------------------------------------

def _bundle(d: Path, run: str | None) -> None:
    (d / "frames").mkdir(parents=True)
    write_image(d / "frames" / "000001.png", render("list"))
    (d / "incident.json").write_text(json.dumps({"run": run} if run else {}), encoding="utf-8")


def _old_layout(root: Path) -> Path:
    """A workspace laid out the old way: two scenarios whose names share a prefix, and one gone.
    Incidents kept apart from their runs: at the workspace's root and in a scenario's folder."""
    for sid in ("plm-space", "plm-space-ship"):
        (root / "scenarios" / sid).mkdir(parents=True)
        (root / "scenarios" / sid / f"{sid}.yaml").write_text(f"id: {sid}\n", encoding="utf-8")
    for rid in ("plm-space-0001", "plm-space-0002", "plm-space-ship-0001", "gone-0001"):
        d = root / "runs" / rid
        write_run(d, [{"seq": 0, "t_ms": 0, "state": "menu", "frame": FID}])
        write_image(d / "frames" / f"{FID}.png", render("menu"))
    for iid, run in (("plm-space-000004-stuck", "plm-space-0001"),
                     ("plm-space-ship-000002-unknown_state", "plm-space-ship-0001"),
                     ("plm-space-000009-stuck", "plm-space-0007"),      # its run was deleted
                     ("plm-space-000005-stuck", None),                  # from before runs were named
                     ("gone-000001-stuck", "gone-0001"),
                     ("b1", None)):
        _bundle(root / "incidents" / iid, run)
    _bundle(root / "scenarios" / "plm-space" / "incidents" / "plm-space-000006-stuck", "plm-space-0002")
    (root / "cache" / "plm-space" / "abc").mkdir(parents=True)
    (root / "cache" / "plm-space" / "abc" / "f.yaml").write_text("x", encoding="utf-8")
    (root / "state").mkdir()
    (root / "state" / "plm-space-ship.json").write_text('{"pinned": 2}', encoding="utf-8")
    (root / "drafts" / "plm-space").mkdir(parents=True)
    (root / "drafts" / "plm-space" / "1.json").write_text("{}", encoding="utf-8")
    (root / "samples" / "plm-space" / "go" / "crops").mkdir(parents=True)
    (root / "samples" / "plm-space" / "go" / "labels.json").write_text("[]", encoding="utf-8")
    (root / "samples" / "gone" / "go").mkdir(parents=True)
    return root


MOVED = 10   # 3 runs, 3 incidents, a cache, a state, drafts, marks


def _tree(root: Path) -> set[str]:
    return {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_dir() and ".git" not in p.parts}


def test_moving_puts_each_record_in_its_scenario_and_run_and_leaves_the_orphans(tmp_path, caplog):
    root = _old_layout(tmp_path / "ws")
    ws = Workspace(root)
    with caplog.at_level(logging.INFO, logger="playlikeme"):
        moved = records.migrate(ws)
    s = "scenarios/plm-space"
    ship = "scenarios/plm-space-ship"
    tree = _tree(root)
    assert {f"{s}/runs/0001", f"{s}/runs/0002", f"{ship}/runs/0001",
            f"{s}/runs/0001/incidents/000004-stuck",
            f"{s}/runs/0002/incidents/000006-stuck",
            f"{ship}/runs/0001/incidents/000002-unknown_state",
            f"{s}/.plm/cache/abc", f"{s}/.plm/drafts", f"{s}/.plm/marks/go"} <= tree
    assert (root / ship / ".plm" / "state.json").read_text(encoding="utf-8") == '{"pinned": 2}'
    assert not {"runs/plm-space-0001", "cache", "drafts", f"{s}/incidents", "samples/plm-space"} & tree
    assert not (root / "state").exists()
    # an incident whose run is gone went with it
    assert not any("plm-space-000009-stuck" in p for p in tree) and len(moved.deleted) == 1
    assert "plm-space-000009-stuck" in caplog.text
    # what names no scenario, or no run, stays where it is and is named
    assert {"runs/gone-0001", "incidents/gone-000001-stuck", "incidents/b1", "incidents/plm-space-000005-stuck",
            "samples/gone"} <= tree
    for name in ("gone-0001", "gone-000001-stuck", "b1", "plm-space-000005-stuck"):
        assert name in caplog.text
    assert len(moved.moved) == MOVED and not moved.failed
    # a second start moves nothing
    again = records.migrate(ws)
    assert again.moved == [] and again.deleted == [] and _tree(root) == tree


def test_a_moved_run_reads_as_before(tmp_path):
    root = _old_layout(tmp_path / "ws")
    ws = Workspace(root)
    records.migrate(ws)
    assert ws.runs("plm-space") == ["plm-space-0001", "plm-space-0002"]
    assert ws.frame(f"run/plm-space-0001/{FID}") is not None
    assert ws.frame("incident/plm-space-000004-stuck/1") is not None
    assert ws.frame("incident/plm-space-000006-stuck/1") is not None
    assert ws.incidents("plm-space") == ["plm-space-000004-stuck", "plm-space-000006-stuck"]
    assert ws.frame("incident/b1/1") is None and ws.read_run("gone-0001") is None   # not moved: not read
    with ws.read_run("plm-space-ship-0001") as db:
        assert [ln["state"] for ln in db.lines()] == ["menu"]


def test_moved_marks_are_checked_by_verify(tmp_path):
    root = toy_workspace(tmp_path)
    a = Authoring(root, FakeClock())
    run = a.ws.new_run("toy")
    write_image(run.dir / "frames" / f"{FID}.png", render("list"))
    run.log.close()
    from fixtures.toy import BUTTONS
    from playlikeme.store.marks import Mark
    go = BUTTONS["list"]["go0"]
    a.mark("toy", Mark(f"run/{run.id}/{FID}", (go.x, go.y, go.w, go.h), "should_match", "go"))
    # as an earlier version kept them
    shutil.move(a.ws.marks_dir("toy"), root / "samples" / "toy")
    assert a.marks("toy", "go") == []
    records.migrate(a.ws)
    assert not (root / "samples").exists()
    [kept] = a.marks("toy", "go")
    assert kept.sample.crop_file.is_file() and kept.score is not None
    from test_authoring_drafts import yaml_with
    from playlikeme.authoring.drafts import Author
    r = a.verify("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", Author("agent", "bot")))
    assert r.samples_checked >= 1 and r.samples_passed == r.samples_checked   # every condition on go


def test_moving_keeps_the_scenarios_repository_clean(tmp_path):
    root = _old_layout(tmp_path / "ws")
    folder = root / "scenarios" / "plm-space"
    shutil.rmtree(folder / "incidents")   # the engine never wrote there in a repository without the exclude
    _git(folder, "init", "-q", "-b", "main")
    _git(folder, "add", "-A")
    _git(folder, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "first")
    records.migrate(Workspace(root))
    assert _git(folder, "status", "--porcelain") == ""


def test_across_disks_it_copies_checks_then_deletes(tmp_path, monkeypatch):
    root = _old_layout(tmp_path / "ws")
    monkeypatch.setattr(records, "_same_disk", lambda a, b: False)
    renamed, real = [], records.os.rename
    monkeypatch.setattr(records.os, "rename", lambda a, b: renamed.append(Path(a)) or real(a, b))
    moved = records.migrate(Workspace(root))
    monkeypatch.undo()
    assert renamed and all(p.name.endswith(".moving") for p in renamed)   # never the original
    assert (root / "scenarios/plm-space/runs/0001/frames" / f"{FID}.png").is_file()
    assert not (root / "runs" / "plm-space-0001").exists()
    assert len(moved.moved) == MOVED


def test_a_copy_that_does_not_check_out_is_taken_back_and_the_original_stays(tmp_path, monkeypatch, caplog):
    root = _old_layout(tmp_path / "ws")
    monkeypatch.setattr(records, "_same_disk", lambda a, b: False)
    monkeypatch.setattr(records, "_size", lambda p: 1 if ".moving" in str(p) else 2)
    with caplog.at_level(logging.WARNING, logger="playlikeme"):
        moved = records.migrate(Workspace(root))
    assert moved.moved == []
    assert (root / "runs" / "plm-space-0001" / "frames" / f"{FID}.png").is_file()
    assert not (root / "scenarios/plm-space/runs/0001").exists()
    assert not list((root / "scenarios").rglob("*.moving"))
    assert "plm-space-0001" in caplog.text
    # the incidents wait for their runs, which stayed: none is taken for gone
    assert moved.deleted == [d for d in moved.deleted if "000009" in d.name]
    assert (root / "incidents" / "plm-space-000004-stuck").is_dir()


def test_a_folder_that_cannot_move_stays_and_is_named(tmp_path, monkeypatch, caplog):
    root = _old_layout(tmp_path / "ws")
    real = records._move

    def held(src, dest):
        if src.name == "plm-space-0002":
            raise PermissionError("in use")
        return real(src, dest)
    monkeypatch.setattr(records, "_move", held)
    with caplog.at_level(logging.WARNING, logger="playlikeme"):
        moved = records.migrate(Workspace(root))
    assert (root / "runs" / "plm-space-0002").is_dir() and "plm-space-0002" in caplog.text
    assert [str(f) for f in moved.failed] == [str(root / "runs" / "plm-space-0002")]
    # its incident waits for it where it was
    assert (root / "scenarios" / "plm-space" / "incidents" / "plm-space-000006-stuck").is_dir()
    monkeypatch.undo()
    again = records.migrate(Workspace(root))   # the next start gets both
    assert len(again.moved) == 2 and again.deleted == []


def test_a_handoff_made_before_the_move_still_opens_its_frames(tmp_path):
    root = _old_layout(tmp_path / "ws")
    from playlikeme.store.handoffs import HandoffQueue
    ref = f"run/plm-space-0001/{FID}"
    q = HandoffQueue(Workspace(root).queue_file)   # as an earlier version made it: with its own copy
    hid = q.add(None, f"see {ref}", [], "t", scenario="plm-space")
    q.frame_copy(hid, ref).parent.mkdir(parents=True)
    shutil.copy(root / "runs" / "plm-space-0001" / "frames" / f"{FID}.png", q.frame_copy(hid, ref))
    records.migrate(Workspace(root))
    assert records.sweep(Workspace(root)) == []   # its files have their handoff
    b = Authoring(root, FakeClock())
    assert b.ws.frame(ref) is not None
    assert b.ws.frame("incident/plm-space-000004-stuck/1") is not None
    shutil.rmtree(b.ws.run_dir("plm-space-0001"))
    assert b.ws.frame(ref) is not None                   # the handoff's own copy
    assert b.ws.frame("incident/plm-space-000004-stuck/1") is None   # gone with its run


# -- the folder alone says whose a record is ------------------------------------------------------

def _named_folder(root: Path, folder: str, name: str) -> Workspace:
    """Scenario folder `folder` holding two runs and an incident named after scenario `name`, as an
    earlier version kept them."""
    runs = root / "scenarios" / folder / "runs"
    for n in ("0001", "0002"):
        write_run(runs / f"{name}-{n}", [{"seq": 0, "t_ms": 0, "state": "menu", "frame": FID}])
        write_image(runs / f"{name}-{n}" / "frames" / f"{FID}.png", render("menu"))
    _bundle(runs / f"{name}-0002" / "incidents" / f"{name}-000001-stuck", f"{name}-0002")
    return Workspace(root)


def test_a_renamed_scenario_keeps_its_runs_and_incidents(tmp_path):
    ws = Workspace(toy_workspace(tmp_path))
    _record_everything(ws, "toy")
    (ws.scenarios_dir / "toy").rename(ws.scenarios_dir / "other")
    assert ws.runs() == ["other-0001"] and ws.runs("toy") == []
    assert ws.incidents("other") == ["other-000003-unknown_state"]
    assert ws.incident_dir("other-000003-unknown_state").is_dir()
    assert ws.frame(f"run/other-0001/{FID}") is not None
    for _ in range(4):
        ws.new_run("other").log.close()
    ws.prune_runs()                                    # it counts among the runs kept, and goes in turn
    assert ws.runs("other") == ["other-0003", "other-0004", "other-0005"]
    assert sorted(p.name for p in (ws.scenarios_dir / "other" / "runs").iterdir()) == ["0003", "0004", "0005"]


def test_records_named_after_their_scenario_lose_the_name_once(tmp_path):
    for folder in ("toy", "other"):                    # `other`: renamed before this version
        ws = _named_folder(tmp_path / folder, folder, "toy")
        moved = records.migrate(ws)
        assert not moved.failed and not moved.orphans and not moved.deleted
        assert ws.runs() == [f"{folder}-0001", f"{folder}-0002"]
        assert ws.incidents() == [f"{folder}-000001-stuck"]
        assert ws.frame(f"incident/{folder}-000001-stuck/1") is not None
        with ws.read_run(f"{folder}-0002") as db:
            assert [ln["state"] for ln in db.lines()] == ["menu"]
        assert records.migrate(ws).moved == []


def test_two_records_of_one_number_are_never_mixed(tmp_path, caplog):
    ws = _named_folder(tmp_path, "other", "toy")
    write_run(ws.scenarios_dir / "other" / "runs" / "other-0001", [{"seq": 0, "t_ms": 0, "state": "list"}])
    with caplog.at_level(logging.WARNING, logger="playlikeme"):
        moved = records.migrate(ws)
    with ws.read_run("other-0001") as db:              # its own name comes first
        assert [ln["state"] for ln in db.lines()] == ["list"]
    assert [p.name for p in moved.failed] == ["toy-0001"] and "toy-0001" in caplog.text
    assert (ws.scenarios_dir / "other" / "runs" / "toy-0001" / "frames" / f"{FID}.png").is_file()


def test_an_incident_waits_for_a_run_that_could_not_take_its_new_name(tmp_path, monkeypatch):
    ws = _named_folder(tmp_path, "toy", "toy")
    _bundle(ws.scenarios_dir / "toy" / "incidents" / "toy-000004-stuck", "toy-0001")
    real = records._move

    def held(src, dest):
        if src.name == "toy-0001":
            raise PermissionError("in use")
        return real(src, dest)
    monkeypatch.setattr(records, "_move", held)
    assert records.migrate(ws).deleted == []
    monkeypatch.undo()
    assert records.migrate(ws).deleted == []
    assert ws.incidents() == ["toy-000001-stuck", "toy-000004-stuck"]


def test_what_a_renamed_scenario_recorded_is_about_it(tmp_path):
    """The incident's file still says the old name: the folder decides, not the file."""
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    run = a.ws.new_run("toy")
    run.log.close()
    d = run.dir / "incidents" / "000001-stuck"
    _bundle(d, "toy-0001")
    (d / "incident.json").write_text(json.dumps({"run": "toy-0001", "scenario_id": "toy", "kind": "stuck"}),
                                     encoding="utf-8")
    (a.ws.scenarios_dir / "toy").rename(a.ws.scenarios_dir / "other")
    b = Authoring(tmp_path / "ws", FakeClock())
    assert b.incident("other-000001-stuck").frames == ["incident/other-000001-stuck/1"]
    b.handoff("other-000001-stuck", "look at this", [])
    from playlikeme.store.handoffs import HandoffQueue
    [item] = HandoffQueue(b.ws.queue_file).items()
    assert item.scenario == "other" and item.incident == "other-000001-stuck"
    from playlikeme.authoring.verify import _frame_refs
    assert "incident/other-000001-stuck/1" in _frame_refs(b, "other", 10)


# -- a workspace in the user data folder ----------------------------------------------------------

def _user_data(old: Path) -> Path:
    """A workspace an earlier version kept in the user data folder, scenarios inside it."""
    (old / "scenarios" / "toy").mkdir(parents=True)
    (old / "scenarios" / "toy" / "toy.yaml").write_text("id: toy\n", encoding="utf-8")
    write_run(old / "runs" / "toy-0001", [{"seq": 0, "t_ms": 0, "state": "menu"}])
    _bundle(old / "incidents" / "toy-000001-stuck", "toy-0001")
    (old / "queue").mkdir()
    (old / "queue" / "handoffs.jsonl").write_text("", encoding="utf-8")
    (old / "workspace.json").write_text('{"runs_keep": 5}', encoding="utf-8")
    for own in ("token", "daemon.json", "daemon.log", "daemon.log.1", "restart.json"):
        (old / own).write_text("x", encoding="utf-8")
    (old / "chrome-profile" / "Default").mkdir(parents=True)
    return old


def test_a_workspace_in_the_user_data_folder_moves_into_the_apps_once(tmp_path):
    old = _user_data(tmp_path / "data" / "PlayLikeMe")
    app = tmp_path / "app"
    (app / "workspace").mkdir(parents=True)
    (app / "workspace" / "token").write_text("mine", encoding="utf-8")   # this start's own
    moved = records.move_workspace(old, app / "workspace", app / "scenarios")
    assert not old.exists()                                                # the old daemon's files went
    assert (app / "scenarios" / "toy" / "toy.yaml").is_file()
    assert (app / "workspace" / "workspace.json").read_text(encoding="utf-8") == '{"runs_keep": 5}'
    assert (app / "workspace" / "token").read_text(encoding="utf-8") == "mine"
    assert (app / "workspace" / "chrome-profile" / "Default").is_dir()
    assert moved.moved and not moved.failed
    # then the records go where they belong, and are read from there
    ws = Workspace(app / "workspace", scenarios=app / "scenarios")
    records.migrate(ws)
    assert ws.runs() == ["toy-0001"] and ws.incidents() == ["toy-000001-stuck"]
    assert records.move_workspace(old, app / "workspace", app / "scenarios").moved == []   # once


def test_what_the_apps_folder_already_has_stays_and_is_named(tmp_path, caplog):
    old = _user_data(tmp_path / "data" / "PlayLikeMe")
    app = tmp_path / "app"
    (app / "scenarios" / "toy").mkdir(parents=True)
    (app / "workspace").mkdir(parents=True)
    (app / "workspace" / "workspace.json").write_text("{}", encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="playlikeme"):
        moved = records.move_workspace(old, app / "workspace", app / "scenarios")
    assert (old / "workspace.json").is_file() and (old / "scenarios" / "toy").is_dir()
    assert (old / "token").is_file()                    # kept while something of its own is left
    assert {p.name for p in moved.failed} == {"workspace.json", "toy"}
    assert "workspace.json" in caplog.text
    assert (app / "workspace" / "queue" / "handoffs.jsonl").is_file()


def test_a_profile_a_chrome_holds_waits(tmp_path):
    old = _user_data(tmp_path / "data" / "PlayLikeMe")
    app = tmp_path / "app"
    moved = records.move_workspace(old, app / "workspace", app / "scenarios", in_use=lambda p: True)
    assert (old / "chrome-profile").is_dir() and not (app / "workspace" / "chrome-profile").exists()
    assert [p.name for p in moved.failed] == ["chrome-profile"]
    records.move_workspace(old, app / "workspace", app / "scenarios")
    assert (app / "workspace" / "chrome-profile" / "Default").is_dir() and not old.exists()


def test_the_profile_kept_in_the_local_app_data_moves_into_the_workspace(tmp_path):
    old = tmp_path / "local" / "PlayLikeMe" / "chrome-profile"
    (old / "Default").mkdir(parents=True)
    held = records.move_profile(old, tmp_path / "ws", in_use=lambda p: True)
    assert old.is_dir() and held.failed == [old]
    records.move_profile(old, tmp_path / "ws")
    assert (tmp_path / "ws" / "chrome-profile" / "Default").is_dir()
    assert not (tmp_path / "local" / "PlayLikeMe").exists()
    assert records.move_profile(old, tmp_path / "ws").moved == []


def test_an_engine_still_running_on_the_old_workspace_keeps_it(tmp_path, monkeypatch):
    from playlikeme.daemon import serve
    old = _user_data(tmp_path / "data" / "PlayLikeMe")
    (old / "daemon.json").write_text('{"pid": 1, "port": 2}', encoding="utf-8")
    monkeypatch.setattr(serve, "_pid_alive", lambda pid: True)
    monkeypatch.setattr(serve, "_listening", lambda port: True)
    said = []
    serve._records_in_place(tmp_path / "app" / "workspace", tmp_path / "app" / "scenarios", old, said.append)
    assert (old / "runs" / "toy-0001").is_dir() and "running" in said[0]


# -- what a crash left ----------------------------------------------------------------------------

def test_a_crash_leaves_nothing_behind_after_the_next_start(tmp_path):
    import os
    import time
    from playlikeme.store.handoffs import HandoffQueue
    ws = Workspace(toy_workspace(tmp_path))
    cache = ws.cache_dir("toy")
    (cache / "abc.tmp-1").mkdir(parents=True)
    (cache / "abd.tmp-2").mkdir()
    (cache / "abc").mkdir()
    old = time.time() - 3600
    os.utime(cache / "abc.tmp-1", (old, old))
    os.utime(cache / "abc", (old, old))
    q = HandoffQueue(ws.queue_file)
    q.add(None, "kept", [], "t")
    hid = q.next_id() - 1
    for d in (q.frames_dir(hid), q.frames_dir(hid + 1), q.pic_dir(hid + 1)):
        d.mkdir(parents=True)
    q.shot_path(hid).parent.mkdir(parents=True)
    q.shot_path(hid).write_bytes(b"x")
    q.shot_path(hid + 1).write_bytes(b"x")
    gone = records.sweep(ws)
    assert not (cache / "abc.tmp-1").exists()
    assert (cache / "abd.tmp-2").is_dir()                 # young: a write may still be going on
    assert (cache / "abc").is_dir()                       # a whole export: not a leftover
    assert q.frames_dir(hid).is_dir() and q.shot_path(hid).is_file()
    assert not q.frames_dir(hid + 1).exists() and not q.pic_dir(hid + 1).exists()
    assert not q.shot_path(hid + 1).exists()
    assert len(gone) == 4
    assert records.sweep(ws) == []
