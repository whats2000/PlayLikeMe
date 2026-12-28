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

from fixtures.runs import write_run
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


def test_what_went_live_is_shown_not_the_last_run_of_another_version(tmp_path):
    """The author takes a version live and looks at it; the runs before it are in the list."""
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    [v1] = a.versions("toy")

    def runs(n: int, version: str) -> str:
        write_run(a.ws.run_dir(f"toy-000{n}"), [
            {"t_ms": 0, "seq": 0, "state": "menu", "fired": [], "refused": [], "status": "stopped", "pause": None,
             "stop": "you stopped it", "frame": None, "version": version, "mode": "observe"}])
        return f"toy-000{n}"

    def shown(run="latest", hosted=()):
        d = uidata.ui_run(a, "toy", run, list(hosted))
        waits = d["scenario"]["states"][0]["events"][0]["cooldown_ms"]
        return d["run"] and d["run"]["id"], waits, d["versions"]["unrun"], d["run_versions"]
    was = shown()[1]
    assert shown() == (None, was, False, {})                     # nothing ran at all: said as before
    one = runs(1, v1.load_version)
    assert shown() == (one, was, False, {one: 1})

    doc = toy_doc()
    next(iter(doc["states"].values()))["events"][0]["cooldown_ms"] = 4321
    a.go_live("toy", a.propose("toy", {"toy.yaml": yaml.safe_dump(doc, sort_keys=False)}, "slower", AGENT))
    assert shown() == (None, 4321, True, {one: 1})
    assert shown(one) == (one, was, True, {one: 1})              # picked: as it was then
    going = {"run": one, "scenario": "toy", "kind": "cdp", "status": "running", "mode": "observe", "reason": None,
             "reasons": {}, "title": None, "viewport": None}
    assert shown(hosted=[going]) == (one, was, False, {one: 1})  # still going: until its next safe point

    two = runs(2, a.versions("toy")[-1].load_version)
    assert shown() == (two, 4321, False, {one: 1, two: 2})
    a.go_live("toy", "v1")                                       # taken back: it ran, and by the number it had
    assert shown() == (one, was, False, {one: 1, two: 2})
    three = runs(3, "a version of another clone")
    assert shown() == (three, was, False, {one: 1, two: 2, three: None})


def test_a_run_that_ended_is_read_once_for_its_version(tmp_path, monkeypatch):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    [v1] = a.versions("toy")
    for n in (1, 2, 3):
        d = a.ws.run_dir(f"toy-000{n}")
        write_run(d, [{"t_ms": 0, "seq": 0, "state": "menu", "fired": [], "refused": [], "status": "stopped", "pause": None,
                       "stop": "done", "frame": None, "version": v1.load_version, "mode": "observe"}])
        a.ws.read_run(f"toy-000{n}").close()
        (d / "end.json").write_text(json.dumps({"status": "stopped", "reason": "done"}), encoding="utf-8")
    uidata.ui_run(a, "toy", "latest", [])
    read, asked = a.ws.read_run, []
    monkeypatch.setattr(a.ws, "read_run", lambda rid: asked.append(rid) or read(rid))
    assert uidata.ui_run(a, "toy", "latest", [])["run_versions"] == {f"toy-000{n}": 1 for n in (1, 2, 3)}
    assert set(asked) == {"toy-0003"}                            # the one shown
