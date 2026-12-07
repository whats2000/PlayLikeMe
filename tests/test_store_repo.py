# PlayLikeMe - store repo tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest

from fixtures.workspace import toy_workspace
from playlikeme.store.git import Git, GitMissing, StoreError
from playlikeme.store.repo import ScenarioRepo
from playlikeme.store.workspace import Workspace


def _repo(tmp_path):
    return ScenarioRepo.open(toy_workspace(tmp_path) / "scenarios/toy", Git())


def test_folder_without_git_is_imported_as_v1(tmp_path):
    repo = _repo(tmp_path)
    [v1] = repo.versions()
    assert (v1.n, v1.author_kind, v1.reason) == (1, "author", "imported")
    assert v1.load_version
    assert repo.dirty() == []


def test_write_commit_leaves_working_tree_alone(tmp_path):
    repo = _repo(tmp_path)
    before = (repo.dir / "toy.yaml").read_bytes()
    c = repo.write_commit({"toy.yaml": b"x: 1\n"}, repo.head(), {"Reason": "t"}, "t")
    assert (repo.dir / "toy.yaml").read_bytes() == before and repo.head() != c
    assert repo.trailers(c)["Reason"] == "t"
    assert repo.dirty() == []


def test_write_commit_deletes_and_advance_main(tmp_path):
    repo = _repo(tmp_path)
    base = repo.head()
    c = repo.write_commit({"templates/ok.png": None}, base, {"Reason": "drop", "Draft": "1"}, "drop")
    repo.advance_main(c)
    assert repo.head() == c and not (repo.dir / "templates/ok.png").exists()
    assert [v.n for v in repo.versions()] == [1, 2] and repo.versions()[1].draft == 1


def test_advance_main_non_fast_forward_keeps_tree_and_trailers(tmp_path):
    repo = _repo(tmp_path)
    base = repo.head()
    a = repo.write_commit({"a.txt": b"a"}, base, {"Reason": "a"}, "a")
    b = repo.write_commit({"b.txt": b"b"}, base, {"Reason": "b"}, "b")
    repo.advance_main(a)
    repo.advance_main(b)
    assert repo.head() not in (a, b)
    assert repo.tree(repo.head()) == repo.tree(b)
    assert repo.trailers(repo.head())["Reason"] == "b"
    assert (repo.dir / "b.txt").read_bytes() == b"b" and not (repo.dir / "a.txt").exists()


def test_refs_and_dirty(tmp_path):
    repo = _repo(tmp_path)
    c = repo.write_commit({"a.txt": b"a"}, repo.head(), {}, "a")
    repo.set_ref("refs/drafts/1", c)
    assert repo.refs("refs/drafts") == {"refs/drafts/1": c}
    (repo.dir / "toy.yaml").write_text("changed", encoding="utf-8")
    (repo.dir / "new.txt").write_text("n", encoding="utf-8")
    assert sorted(repo.dirty()) == ["new.txt", "toy.yaml"]


def test_export_round_trips_bytes(tmp_path):
    repo = _repo(tmp_path)
    dest = repo.export(repo.head(), tmp_path / "out")
    assert repo.export(repo.head(), tmp_path / "out") == dest
    assert (dest / "toy.yaml").read_bytes() == (repo.dir / "toy.yaml").read_bytes()
    pngs = sorted((repo.dir / "templates").rglob("*.png"))
    assert pngs
    for p in pngs:
        assert (dest / p.relative_to(repo.dir)).read_bytes() == p.read_bytes()


def test_reason_keeps_non_ascii(tmp_path):
    repo = _repo(tmp_path)
    c = repo.write_commit({"a.txt": b"a"}, repo.head(), {"Reason": "誤認 incident 12"}, "誤認")
    assert repo.trailers(c)["Reason"] == "誤認 incident 12"


def test_missing_git_is_one_sentence(tmp_path):
    with pytest.raises(GitMissing, match="git is not installed"):
        ScenarioRepo.open(toy_workspace(tmp_path) / "scenarios/toy", Git("no-such-git-exe"))


def test_two_yaml_files_refused(tmp_path):
    repo = _repo(tmp_path)
    (repo.dir / "other.yaml").write_text("a: 1\n", encoding="utf-8")
    with pytest.raises(StoreError) as e:
        repo.scenario_file()
    assert "other.yaml" in str(e.value) and "toy.yaml" in str(e.value)


def test_new_run_numbers_runs(tmp_path):
    ws = Workspace(toy_workspace(tmp_path))
    assert ws.scenario_ids() == ["toy"]
    r1, r2 = ws.new_run("toy"), ws.new_run("toy")
    assert (r1.id, r2.id) == ("toy-0001", "toy-0002")
    assert r1.dir.is_dir() and r1.log.path.parent.is_dir() and r1.frames.dir.is_dir()
    assert ws.runs("toy") == ["toy-0001", "toy-0002"]
