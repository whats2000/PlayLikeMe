# PlayLikeMe - runs and incidents live in their scenario's folder
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""docs/superpowers/specs/2026-12-22-records-in-the-scenario.md: what a scenario recorded is in its
own folder (runs/, incidents/, .plm/), its git never versions it, and a workspace laid out the old
way is moved in once when `serve` starts."""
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
    bundle = ws.incidents_folder(sid) / f"{sid}-000003-unknown_state"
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
    assert run.dir == folder / "runs" / "toy-0001" and run.dir.is_dir()
    assert ws.run_dir("toy-0001") == run.dir
    assert ws.incidents_folder("toy") == folder / "incidents"
    assert ws.incident_dir("toy-000012-stuck") == folder / "incidents" / "toy-000012-stuck"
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
    assert ws.incident_dir("plm-space-ship-000007-stuck").parent.parent.name == "plm-space-ship"
    assert ws.incident_dir("plm-space-000007-node_error-2").parent.parent.name == "plm-space"
    assert ws.runs() == ["plm-space-0001", "plm-space-ship-0001", "plm-space-ship-0002"]


def test_a_record_whose_scenario_is_gone_reads_from_the_old_folder(tmp_path):
    ws = Workspace(tmp_path)
    old = tmp_path / "runs" / "gone-0001"
    write_run(old, [{"seq": 0, "t_ms": 0, "state": "menu"}])
    assert ws.run_dir("gone-0001") == old
    assert ws.runs() == ["gone-0001"]
    assert ws.read_run("gone-0001") is not None
    assert ws.incident_dir("b1") == tmp_path / "incidents" / "b1"


def test_runs_keep_counts_each_scenario_in_its_own_folder(tmp_path):
    ws = Workspace(tmp_path)
    for sid in ("a", "a-b"):
        (ws.scenarios_dir / sid).mkdir(parents=True)
        for _ in range(5):
            ws.new_run(sid).log.close()
    ws.prune_runs()
    assert ws.runs("a") == ["a-0003", "a-0004", "a-0005"]
    assert ws.runs("a-b") == ["a-b-0003", "a-b-0004", "a-b-0005"]
    assert not (ws.scenarios_dir / "a" / "runs" / "a-0001").exists()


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

def _old_layout(root: Path) -> Path:
    """A workspace laid out the old way: two scenarios whose names share a prefix, and one gone."""
    for sid in ("plm-space", "plm-space-ship"):
        (root / "scenarios" / sid).mkdir(parents=True)
        (root / "scenarios" / sid / f"{sid}.yaml").write_text(f"id: {sid}\n", encoding="utf-8")
    for rid in ("plm-space-0001", "plm-space-0002", "plm-space-ship-0001", "gone-0001"):
        d = root / "runs" / rid
        write_run(d, [{"seq": 0, "t_ms": 0, "state": "menu", "frame": FID}])
        write_image(d / "frames" / f"{FID}.png", render("menu"))
    for iid in ("plm-space-000004-stuck", "plm-space-ship-000002-unknown_state", "gone-000001-stuck", "b1"):
        d = root / "incidents" / iid
        (d / "frames").mkdir(parents=True)
        write_image(d / "frames" / "000001.png", render("list"))
        (d / "incident.json").write_text("{}", encoding="utf-8")
    (root / "cache" / "plm-space" / "abc").mkdir(parents=True)
    (root / "cache" / "plm-space" / "abc" / "f.yaml").write_text("x", encoding="utf-8")
    (root / "state").mkdir()
    (root / "state" / "plm-space-ship.json").write_text('{"pinned": 2}', encoding="utf-8")
    (root / "drafts" / "plm-space").mkdir(parents=True)
    (root / "drafts" / "plm-space" / "1.json").write_text("{}", encoding="utf-8")
    return root


def _tree(root: Path) -> set[str]:
    return {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_dir() and ".git" not in p.parts}


def test_moving_puts_each_record_in_its_scenario_and_leaves_the_orphans(tmp_path, caplog):
    root = _old_layout(tmp_path / "ws")
    ws = Workspace(root)
    with caplog.at_level(logging.INFO, logger="playlikeme"):
        moved = records.migrate(ws)
    s = "scenarios/plm-space"
    ship = "scenarios/plm-space-ship"
    tree = _tree(root)
    assert {f"{s}/runs/plm-space-0001", f"{s}/runs/plm-space-0002", f"{ship}/runs/plm-space-ship-0001",
            f"{s}/incidents/plm-space-000004-stuck", f"{ship}/incidents/plm-space-ship-000002-unknown_state",
            f"{s}/.plm/cache/abc", f"{s}/.plm/drafts"} <= tree
    assert (root / ship / ".plm" / "state.json").read_text(encoding="utf-8") == '{"pinned": 2}'
    assert "runs/plm-space-0001" not in tree and "cache" not in tree and "drafts" not in tree
    assert not (root / "state").exists()
    # the gone scenario's records and the bundle named no scenario's way stay, readable
    assert {"runs/gone-0001", "incidents/gone-000001-stuck", "incidents/b1"} <= tree
    assert ws.read_run("gone-0001") is not None
    assert "gone-0001" in caplog.text and "gone-000001-stuck" in caplog.text
    assert len(moved.moved) == 8 and not moved.failed
    # a second start moves nothing
    again = records.migrate(ws)
    assert again.moved == [] and _tree(root) == tree


def test_a_moved_run_reads_as_before(tmp_path):
    root = _old_layout(tmp_path / "ws")
    ws = Workspace(root)
    records.migrate(ws)
    assert ws.runs("plm-space") == ["plm-space-0001", "plm-space-0002"]
    assert ws.frame(f"run/plm-space-0001/{FID}") is not None
    assert ws.frame("incident/plm-space-000004-stuck/1") is not None
    assert ws.frame("incident/b1/1") is not None
    with ws.read_run("plm-space-ship-0001") as db:
        assert [ln["state"] for ln in db.lines()] == ["menu"]


def test_moving_keeps_the_scenarios_repository_clean(tmp_path):
    root = _old_layout(tmp_path / "ws")
    folder = root / "scenarios" / "plm-space"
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
    assert (root / "scenarios/plm-space/runs/plm-space-0001/frames" / f"{FID}.png").is_file()
    assert not (root / "runs" / "plm-space-0001").exists()
    assert len(moved.moved) == 8


def test_a_copy_that_does_not_check_out_is_taken_back_and_the_original_stays(tmp_path, monkeypatch, caplog):
    root = _old_layout(tmp_path / "ws")
    monkeypatch.setattr(records, "_same_disk", lambda a, b: False)
    monkeypatch.setattr(records, "_size", lambda p: 1 if ".moving" in str(p) else 2)
    with caplog.at_level(logging.WARNING, logger="playlikeme"):
        moved = records.migrate(Workspace(root))
    assert moved.moved == [] and len(moved.failed) == 8
    assert (root / "runs" / "plm-space-0001" / "frames" / f"{FID}.png").is_file()
    assert not (root / "scenarios/plm-space/runs/plm-space-0001").exists()
    assert not list((root / "scenarios").rglob("*.moving"))
    assert "plm-space-0001" in caplog.text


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
    monkeypatch.undo()
    assert len(records.migrate(Workspace(root)).moved) == 1   # the next start gets it


def test_a_handoff_made_before_the_move_still_opens_its_frames(tmp_path):
    root = _old_layout(tmp_path / "ws")
    a = Authoring(root, FakeClock())
    ref = f"run/plm-space-0001/{FID}"
    a.handoff(None, f"see {ref}", [], None, None, "plm-space")
    records.migrate(Workspace(root))
    b = Authoring(root, FakeClock())
    assert b.ws.frame(ref) is not None
    shutil.rmtree(b.ws.run_dir("plm-space-0001"))
    assert b.ws.frame(ref) is not None                   # the handoff's own copy


# -- the workspace of a clone ---------------------------------------------------------------------

def test_the_clone_ignores_its_workspace():
    repo = Path(__file__).resolve().parents[1]
    assert "/workspace/" in (repo / ".gitignore").read_text(encoding="utf-8").splitlines()


def test_serve_from_a_clone_keeps_its_workspace_in_the_clone(tmp_path):
    from playlikeme.cli import default_workspace
    clone = tmp_path / "PlayLikeMe"
    assert default_workspace(clone, None) == clone / "workspace"
    assert default_workspace(clone, tmp_path / "w") == tmp_path / "w"
    assert default_workspace(None, None).name == "PlayLikeMe"     # the user data folder


def test_records_left_in_the_user_data_folder_are_named_not_moved(tmp_path):
    old = tmp_path / "PlayLikeMe"
    assert records.left_behind(old) is None
    (old / "runs" / "x-0001").mkdir(parents=True)
    said = records.left_behind(old)
    assert said is not None and str(old) in said
    assert (old / "runs" / "x-0001").is_dir()
