# PlayLikeMe - authoring draft tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest
import yaml

from fixtures.toy import toy_doc
from fixtures.workspace import toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.authoring.drafts import Author, ProposeError
from playlikeme.clock import FakeClock
from playlikeme.store.git import StoreError

AGENT = Author("agent", "Claude")


def yaml_with(go_threshold=None, go_template=None) -> str:
    doc = toy_doc()
    for ev in doc["states"]["list"]["events"]:
        if go_threshold is not None:
            ev["conditions"][2]["params"]["threshold"] = go_threshold
        if go_template is not None:
            ev["conditions"][2]["params"]["template"] = go_template
    return yaml.safe_dump(doc, sort_keys=False)


def _a(tmp_path):
    return Authoring(toy_workspace(tmp_path), FakeClock())


def test_propose_makes_a_pending_draft(tmp_path):
    a = _a(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "incident 12", AGENT)
    d = a.draft("toy", ref)
    assert (ref, d.state, d.author.kind, d.reason, d.base_version) == ("draft/1", "pending", "agent", "incident 12", 1)
    assert a.load("toy", ref).scenario.id == "toy" and len(a.versions("toy")) == 1


def _cache_entries(tmp_path):
    d = tmp_path / "ws" / "scenarios" / "toy" / ".plm" / "cache"
    return sorted(p.name for p in d.iterdir()) if d.is_dir() else []


def test_bad_patch_leaves_no_draft(tmp_path):
    a = _a(tmp_path)
    head, before = a._repo("toy").head(), _cache_entries(tmp_path)
    with pytest.raises(ProposeError, match="template nope not found"):
        a.propose("toy", {"toy.yaml": yaml_with(go_template="nope")}, "r", AGENT)
    assert a.drafts("toy") == []
    assert len(a.versions("toy")) == 1 and a._repo("toy").head() == head
    assert _cache_entries(tmp_path) == before
    assert a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT) == "draft/1"


def test_unexpected_load_failure_leaves_no_cache_or_draft(tmp_path, monkeypatch):
    a = _a(tmp_path)
    before = _cache_entries(tmp_path)

    def boom(*_):
        raise RuntimeError("disk on fire")
    monkeypatch.setattr("playlikeme.authoring.core.load_scenario", boom)
    with pytest.raises(RuntimeError):
        a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT)
    assert a.drafts("toy") == [] and _cache_entries(tmp_path) == before
    assert len(a.versions("toy")) == 1


@pytest.mark.parametrize("path", ["../x", "/x", ".git/config", "a/../x", ".GIT/config"])
def test_patch_cannot_leave_the_repo(tmp_path, path):
    a = _a(tmp_path)
    ws = tmp_path / "ws" / "scenarios" / "toy"
    with pytest.raises(ProposeError):
        a.propose("toy", {path: "x", "toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT)
    assert a.drafts("toy") == [] and not (tmp_path / "ws" / "x").exists()
    assert not (ws / "x").exists()
    assert a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT) == "draft/1"


def test_empty_change_refused(tmp_path):
    a = _a(tmp_path)
    same = (tmp_path / "ws" / "scenarios" / "toy" / "toy.yaml").read_bytes()
    with pytest.raises(ProposeError, match="the change changes nothing"):
        a.propose("toy", {"toy.yaml": same}, "r", AGENT)
    with pytest.raises(ProposeError, match="the change changes nothing"):
        a.propose("toy", {}, "r", AGENT)
    assert a.drafts("toy") == []


def test_patch_adds_a_template_variant(tmp_path):
    a = _a(tmp_path)
    png = (tmp_path / "ws" / "scenarios" / "toy" / "templates" / "go.png").read_bytes()
    ref = a.propose("toy", {"templates/go.v2.png": png}, "variant", AGENT)
    assert (a.load("toy", ref).root / "templates" / "go.v2.png").read_bytes() == png
    assert not (a.load("toy", "live").root / "templates" / "go.v2.png").exists()


def test_pin_and_unpin(tmp_path):
    a = _a(tmp_path)
    assert a.pinned("toy") is None
    a.pin("toy", 1)
    assert a.pinned("toy") == 1
    a.unpin("toy")
    assert a.pinned("toy") is None
    with pytest.raises(StoreError):
        a.pin("toy", 9)


def test_reject_records_note(tmp_path):
    a = _a(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT)
    a.reject("toy", ref, "too loose")
    d = a.draft("toy", ref)
    assert d.state == "rejected" and d.reject["note"] == "too loose"


def test_numbers_continue_and_trailers_are_recorded(tmp_path):
    a = _a(tmp_path)
    r1 = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "one", AGENT, incident="inc-3")
    r2 = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.9)}, "two", Author("author", "Ann"))
    assert (r1, r2) == ("draft/1", "draft/2")
    assert a.draft("toy", r1).incident == "inc-3" and a.draft("toy", r2).incident is None
    assert [d.n for d in a.drafts("toy")] == [1, 2]
    assert a.scenario_ids() == ["toy"]
    t = a._repo("toy").trailers(a._repo("toy").draft_commit(1))
    assert t["Draft"] == "1" and t["Load-Version"] and t["Incident"] == "inc-3"


def test_load_resolves_live_and_versions(tmp_path):
    a = _a(tmp_path)
    assert a.load("toy", "live").root == a.load("toy", "v1").root
    with pytest.raises(StoreError):
        a.load("toy", "v7")
    with pytest.raises(StoreError):
        a.load("toy", "draft/4")


def test_draft_commit_carries_the_patch(tmp_path):
    a = _a(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT)
    repo = a._repo("toy")
    assert repo.tree(repo.draft_commit(1)) != repo.tree(repo.head())
    assert "threshold: 0.85" in repo.export(a._commit_of("toy", ref), tmp_path / "x").joinpath("toy.yaml").read_text(encoding="utf-8")


@pytest.mark.parametrize("path", ["C:x.txt", "notes:1.txt", "aux.txt", "AUX", "dir/con.png", "foo.",
                                  "foo ", "bad?.txt", "a<b", "com1.png", "lpt9"])
def test_windows_invalid_file_names_refused_in_plain_words(tmp_path, path):
    a = _a(tmp_path)
    with pytest.raises(StoreError) as e:
        a.propose("toy", {path: "x"}, "r", AGENT)
    assert str(e.value) == f"not a valid file name: {path}" and isinstance(e.value, ProposeError)
    assert a.drafts("toy") == []


def test_ordinary_names_still_allowed(tmp_path):
    a = _a(tmp_path)
    assert a.propose("toy", {"notes/aux-file.txt": "x", "console.md": "y", "a.b.c": "z"}, "r", AGENT) == "draft/1"
