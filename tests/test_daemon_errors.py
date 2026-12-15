# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""One mapping from an exception to a status and one sentence, for the API and MCP."""
import logging

from playlikeme.daemon.errors import NO_GIT, error_sentence
from playlikeme.scenario.load import ScenarioError
from playlikeme.store.git import DirtyRepo, GitMissing, StoreBroken, StoreError
from playlikeme.store.handoffs import UnknownIncident


def test_error_sentences(caplog):
    assert error_sentence(UnknownIncident("no incident x\nmore")) == (404, "no incident x")
    assert error_sentence(DirtyRepo(["a.yaml", "b.png"])) == (
        409, "the scenario folder has unsaved edits in: a.yaml, b.png")
    assert error_sentence(GitMissing("git not found at C:/x")) == (503, NO_GIT)
    assert error_sentence(StoreError("")) == (400, "the scenario store refused that")
    assert error_sentence(ScenarioError("bad yaml\nline 3")) == (400, "bad yaml")
    with caplog.at_level(logging.ERROR):
        assert error_sentence(StoreBroken("git cat-file at /secret")) == (500, "the scenario store failed")
        assert error_sentence(KeyError("/secret/path")) == (500, "internal error")
    assert "/secret" in caplog.text  # logged, never shown
