# PlayLikeMe - store repo tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import os
import time
from pathlib import Path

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


def test_write_commit_keeps_its_index_in_the_repository(tmp_path, monkeypatch):
    repo = _repo(tmp_path)
    seen = []
    run = repo._g

    def spy(*args, env=None, **kw):
        if env and "GIT_INDEX_FILE" in env:
            seen.append(Path(env["GIT_INDEX_FILE"]))
        return run(*args, env=env, **kw)
    monkeypatch.setattr(repo, "_g", spy)
    git_dir = repo.dir / ".git"
    old, fresh = git_dir / "plm-index-old", git_dir / "plm-index-fresh.lock"   # left by a crash; another writer's
    for f in (old, fresh):
        f.write_bytes(b"x")
    os.utime(old, (time.time() - 2 * 24 * 3600,) * 2)
    repo.write_commit({"a.txt": b"a"}, repo.head(), {}, "a")
    assert seen and {p.parent.resolve() for p in seen} == {git_dir.resolve()}
    assert sorted(p.name for p in git_dir.glob("plm-index-*")) == ["plm-index-fresh.lock"]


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


def test_advance_main_non_fast_forward_parent_is_previous_head(tmp_path):
    repo = _repo(tmp_path)
    base = repo.head()
    a = repo.write_commit({"a.txt": b"a"}, base, {"Reason": "a"}, "a")
    b = repo.write_commit({"b.txt": b"b"}, base, {"Reason": "b"}, "b")
    repo.advance_main(a)
    repo.advance_main(b)
    new = repo.head()
    assert repo._s("rev-parse", f"{new}^") == a
    assert [v.n for v in repo.versions()] == [1, 2, 3]


def test_stray_git_env_cannot_redirect(tmp_path, monkeypatch):
    other = tmp_path / "other"
    other.mkdir()
    Git().run(other, "init", "-b", "main")
    monkeypatch.setenv("GIT_DIR", str(other / ".git"))
    monkeypatch.setenv("GIT_WORK_TREE", str(other))
    monkeypatch.setenv("GIT_INDEX_FILE", str(other / "idx"))
    repo = _repo(tmp_path)
    assert [v.reason for v in repo.versions()] == ["imported"]
    assert (repo.dir / ".git").is_dir() and repo.dirty() == []


def test_write_commit_normalises_paths(tmp_path):
    repo = _repo(tmp_path)
    c = repo.write_commit({"templates\\x.png": b"x"}, repo.head(), {}, "x")
    assert repo._s("cat-file", "-e", f"{c}:templates/x.png") == ""
    for bad in ("/abs.txt", "../up.txt", "a/../../b.txt", "C:/x.txt"):
        with pytest.raises(StoreError):
            repo.write_commit({bad: b"x"}, repo.head(), {}, "x")


def test_config_applied_on_open_of_existing_repo(tmp_path):
    repo = _repo(tmp_path)
    repo._g("config", "core.autocrlf", "true")
    repo._g("config", "commit.gpgsign", "true")
    repo2 = ScenarioRepo.open(repo.dir, Git())
    assert repo2._s("config", "core.autocrlf") == "false"
    assert repo2._s("config", "commit.gpgsign") == "false"


def test_draft_refs_roundtrip(tmp_path):
    repo = _repo(tmp_path)
    assert repo.draft_numbers() == [] and repo.draft_commit(1) is None
    c = repo.write_commit({"a.txt": b"a"}, repo.head(), {}, "a")
    repo.set_draft(3, c)
    repo.set_draft(11, c)
    assert repo.draft_numbers() == [3, 11] and repo.draft_commit(3) == c


def test_parent_version(tmp_path):
    repo = _repo(tmp_path)
    c = repo.write_commit({"a.txt": b"a"}, repo.head(), {}, "a")
    assert repo.parent_version(c) == 1
    other = repo.write_commit({"b.txt": b"b"}, c, {}, "b")  # parent c is not on main
    assert repo.parent_version(other) is None


def test_posix_path_normalises_and_refuses():
    from playlikeme.store.repo import posix_path
    assert posix_path("a" + chr(92) + "b/./c.txt") == "a/b/c.txt"
    for bad in ("../x", "/x", "C:/x", ""):
        with pytest.raises(StoreError):
            posix_path(bad)


def test_concurrent_export_same_commit(tmp_path):
    import threading
    repo = _repo(tmp_path)
    commit = repo.write_commit({"extra/a.txt": b"a"}, repo.head(), {"Reason": "x"}, "x")  # never exported
    want = sorted(repo._s("ls-tree", "-r", "--name-only", commit).splitlines())
    errors, partial = [], []
    for i in range(20):
        dest = tmp_path / "race" / str(i)

        def go():
            try:
                repo.export(commit, dest)
            except Exception as e:
                errors.append(f"{type(e).__name__}: {e}")
        threads = [threading.Thread(target=go) for _ in range(3)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        got = sorted(p.relative_to(dest).as_posix() for p in dest.rglob("*") if p.is_file())
        if got != want:
            partial.append(i)
    assert errors == [] and partial == []
    assert not [p for p in (tmp_path / "race").iterdir() if ".tmp" in p.name]


def test_the_first_commit_brings_a_readme_saying_what_the_scenario_is(tmp_path):
    repo = _repo(tmp_path)
    readme = (repo.dir / "README.md").read_text(encoding="utf-8")
    assert readme.startswith("# ")
    assert "PlayLikeMe" in readme and "https://github.com/whats2000/PlayLikeMe" in readme
    assert "$" not in readme   # every placeholder filled
    files = repo._s("ls-tree", "--name-only", repo.head()).split()
    assert {"README.md", ".gitattributes"} <= set(files)
    # never converted: a clone with Git for Windows' autocrlf matches the versions
    assert "* -text" in (repo.dir / ".gitattributes").read_text(encoding="utf-8")
    assert repo.dirty() == []


def test_a_readme_already_there_is_kept_as_it_is(tmp_path):
    folder = toy_workspace(tmp_path) / "scenarios/toy"
    (folder / "README.md").write_text("mine\n", encoding="utf-8", newline="\n")
    repo = ScenarioRepo.open(folder, Git())
    assert (repo.dir / "README.md").read_text(encoding="utf-8") == "mine\n"


def test_a_repository_with_history_gets_nothing_added(tmp_path):
    repo = _repo(tmp_path)
    (repo.dir / "README.md").unlink()
    repo._g("rm", "-q", "--cached", "README.md")
    repo._g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "no readme")
    again = ScenarioRepo.open(repo.dir, Git())
    assert not (again.dir / "README.md").exists()


# -- who a version is by: the person's git identity, when git knows it -------------------------

def _by(repo) -> str:
    return repo._s("log", "-1", "--format=%an <%ae> | %cn <%ce>", repo.head())


def _global(tmp_path, monkeypatch, text: str):
    cfg = tmp_path / "global.gitconfig"
    cfg.write_text(text, encoding="utf-8")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(cfg))


def test_with_no_identity_set_a_version_is_by_playlikeme(tmp_path, monkeypatch):
    _global(tmp_path, monkeypatch, "")
    assert _by(_repo(tmp_path)) == "PlayLikeMe <playlikeme@localhost> | PlayLikeMe <playlikeme@localhost>"


def test_a_version_is_by_the_person_git_knows(tmp_path, monkeypatch):
    _global(tmp_path, monkeypatch, "[user]\n\tname = Ada\n\temail = 1+ada@users.noreply.example\n")
    repo = _repo(tmp_path)
    assert _by(repo) == "Ada <1+ada@users.noreply.example> | Ada <1+ada@users.noreply.example>"
    c = repo.write_commit({"notes.txt": b"x\n"}, repo.head(), {"Reason": "t"}, "t")
    assert repo._s("log", "-1", "--format=%an", c) == "Ada"


def test_the_scenario_s_own_identity_comes_first(tmp_path, monkeypatch):
    _global(tmp_path, monkeypatch, "[user]\n\tname = Ada\n\temail = ada@example.invalid\n")
    repo = _repo(tmp_path)
    repo._g("config", "user.email", "scenario@example.invalid")
    c = repo.write_commit({"notes.txt": b"x\n"}, repo.head(), {"Reason": "t"}, "t")
    assert repo._s("log", "-1", "--format=%an <%ae>", c) == "Ada <scenario@example.invalid>"


def test_half_an_identity_is_none(tmp_path, monkeypatch):
    _global(tmp_path, monkeypatch, "[user]\n\tname = Ada\n")
    assert _by(_repo(tmp_path)).startswith("PlayLikeMe <playlikeme@localhost>")


def test_a_scenario_deleted_meanwhile_is_said_to_be_gone(tmp_path):
    with pytest.raises(StoreError, match="coins is not there any more"):
        Git().run(tmp_path / "coins", "status")
