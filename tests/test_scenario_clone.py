# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A scenario folder is a git repo like any other: another author clones it, carries on, and
the first one pulls the result."""
import subprocess

import pytest

from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring, Author
from playlikeme.clock import SystemClock

ME = ("-c", "user.name=someone", "-c", "user.email=someone@localhost")


def git(cwd, *args: str) -> str:
    return subprocess.run(["git", *ME, *args], cwd=cwd, check=True, capture_output=True, text=True).stdout


def author(workspace, scenarios=None) -> Authoring:
    return Authoring(workspace, SystemClock(), scenarios=scenarios)


@pytest.fixture
def first(tmp_path):
    """The first author, whose scenario has one version."""
    a = author(toy_workspace(tmp_path / "first"))
    assert [v.n for v in a.versions("toy")] == [1]
    return a


@pytest.mark.parametrize("autocrlf", ["false", "true"])   # true: what Git for Windows sets up
def test_a_clone_carries_on_and_comes_back(first, tmp_path, autocrlf):
    theirs = tmp_path / "scenarios"
    theirs.mkdir()
    git(theirs, "clone", "-c", f"core.autocrlf={autocrlf}", str(first.ws.scenarios_dir / "toy"), "toy")
    second = author(tmp_path / "second", theirs)
    assert second.scenario_ids() == ["toy"]
    assert [v.commit for v in second.versions("toy")] == [v.commit for v in first.versions("toy")]

    ref = second.propose("toy", {"notes.txt": "carried on\n"}, "a note", Author("author", "second"))
    second.go_live("toy", ref)
    assert [v.reason for v in second.versions("toy")][1:] == ["a note"]

    git(first.ws.scenarios_dir / "toy", "pull", "--ff-only", str(theirs / "toy"), "main")
    assert [v.commit for v in first.versions("toy")] == [v.commit for v in second.versions("toy")]
    assert (first.ws.scenarios_dir / "toy" / "notes.txt").read_text() == "carried on\n"


def test_a_commit_made_by_hand_is_a_version(first):
    folder = first.ws.scenarios_dir / "toy"
    (folder / "notes.txt").write_text("by hand\n", newline="\n")
    git(folder, "add", "-A")
    git(folder, "commit", "-m", "by hand")
    assert [(v.n, v.author_kind) for v in first.versions("toy")] == [(1, "author"), (2, "author")]
    ref = first.propose("toy", {"notes.txt": "and on\n"}, "on", Author("author", "first"))
    first.go_live("toy", ref)
    assert len(first.versions("toy")) == 3
