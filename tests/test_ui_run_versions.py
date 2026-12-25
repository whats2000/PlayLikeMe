# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""GET /api/ui/run reads every version of the scenario once per call: its work grows
with the version count, not with its square (a scenario taken live many times)."""
import json
import shutil
from collections import Counter

import yaml

from fixtures.toy import toy_doc
from fixtures.workspace import toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.clock import FakeClock
from playlikeme.daemon import uidata
from playlikeme.store.git import Git

AGENT = Author("agent", "Claude")


class CountingGit(Git):
    def __init__(self):
        super().__init__()
        self.calls: Counter[str] = Counter()
        self.repos: set[str] = set()   # the folders it ran in

    def run(self, repo, *args, **kw):
        self.calls[args[0]] += 1
        self.repos.add(repo.name)
        return super().run(repo, *args, **kw)


def scenario_with(tmp_path, versions: int) -> tuple[Authoring, CountingGit]:
    git = CountingGit()
    a = Authoring(toy_workspace(tmp_path), FakeClock(), git)
    for i in range(versions - 1):
        doc = toy_doc()
        for ev in doc["states"]["list"]["events"]:
            ev["conditions"][2]["params"]["threshold"] = round(0.80 + 0.001 * i, 3)
        a.go_live("toy", a.propose("toy", {"toy.yaml": yaml.safe_dump(doc, sort_keys=False)},
                                   f"tune {i}", AGENT))
    # and one draft still waiting
    a.propose("toy", {"toy.yaml": yaml.safe_dump(toy_doc(), sort_keys=False)}, "back", AGENT)
    assert len(a.versions("toy")) == versions
    return a, git


def git_calls(tmp_path, versions: int) -> tuple[int, dict]:
    a, git = scenario_with(tmp_path, versions)
    uidata.ui_run(a, "toy", "latest", [])   # warm: exports and caches that persist anyway
    git.calls.clear()
    doc = uidata.ui_run(a, "toy", "latest", [])
    assert len(doc["versions"]["history"]) == versions
    # what a cold store answers, to the byte
    cold = Authoring(a.ws.root, FakeClock())
    assert json.dumps(uidata.ui_run(cold, "toy", "latest", [])) == json.dumps(doc)
    return sum(git.calls.values()), dict(git.calls)


def test_ui_run_work_grows_linearly_with_versions(tmp_path):
    small, s_by = git_calls(tmp_path / "s", 4)
    big, b_by = git_calls(tmp_path / "b", 16)
    # four times the versions (and drafts): at most four times the git calls, plus a little.
    assert big <= 4 * small + 8, (small, s_by, big, b_by)


def test_ui_run_reads_no_other_scenario(tmp_path):
    root = toy_workspace(tmp_path)
    shutil.copytree(root / "scenarios" / "toy", root / "scenarios" / "other")
    git = CountingGit()
    a = Authoring(root, FakeClock(), git)
    for sid in ("toy", "other"):   # each has a draft waiting
        a.propose(sid, {"toy.yaml": yaml.safe_dump(toy_doc(), sort_keys=False)}, "again", AGENT)
    cold = Authoring(root, FakeClock(), git)
    git.repos.clear()
    assert uidata.ui_run(cold, "toy", "latest", [])["versions"]["pending"] == 1
    assert git.repos == {"toy"}   # opening one scenario costs the same however many there are
    assert [i.scenario for i in cold.pending("other")] == ["other"]
    assert {i.scenario for i in cold.pending()} == {"toy", "other"}


def test_a_first_read_of_versions_and_drafts_does_not_grow_with_them(tmp_path):
    """One git process a commit made the first opening of the panel take seconds (a process is
    tens of milliseconds on Windows)."""
    def cold(name: str, versions: int) -> int:
        a, _ = scenario_with(tmp_path / name, versions)
        git = CountingGit()
        fresh = Authoring(a.ws.root, FakeClock(), git)
        fresh.scenario_ids()
        got = fresh.versions("toy"), fresh.drafts("toy")
        assert got == (a.versions("toy"), a.drafts("toy"))
        return sum(git.calls.values())
    assert cold("s", 3) == cold("b", 9)
