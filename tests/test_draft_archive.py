# PlayLikeMe - draft archive tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A draft sent back or replaced is archived; only deleting it from the archive removes it."""
import json

import pytest

from playlikeme.authoring.drafts import Author, ProposeError
from playlikeme.store.git import StoreError

from test_authoring_drafts import _a, yaml_with

AGENT = Author("agent", "Claude")


def _propose(a, threshold, replaces=None):
    return a.propose("toy", {"toy.yaml": yaml_with(go_threshold=threshold)}, f"to {threshold}", AGENT,
                     replaces=replaces)


def _record(tmp_path, n):
    f = tmp_path / "ws" / "scenarios" / "toy" / ".plm" / "drafts" / f"{n}.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else None


def _refs(a):
    return sorted(a._repo("toy").refs("refs/heads/"))


def test_reject_archives_with_the_reason_and_the_time(tmp_path):
    a = _a(tmp_path)
    ref = _propose(a, 0.8)
    a.reject("toy", ref, "too loose")
    d = a.draft("toy", ref)
    assert d.state == "rejected" and d.archived and d.reject["note"] == "too loose"
    assert d.archived_at and d.reject["at"] == d.archived_at and d.replaced_by is None
    assert a.pending() == []


def test_a_reason_may_be_empty(tmp_path):
    a = _a(tmp_path)
    ref = _propose(a, 0.8)
    a.reject("toy", ref, "")
    assert a.draft("toy", ref).archived and a.draft("toy", ref).reject["note"] == ""


def test_a_newer_draft_replaces_one_into_the_archive(tmp_path):
    a = _a(tmp_path)
    old = _propose(a, 0.8)
    new = _propose(a, 0.7, replaces=1)
    d = a.draft("toy", old)
    assert (d.state, d.replaced_by, d.archived) == ("superseded", 2, True) and d.archived_at
    assert a.draft("toy", new).state == "pending"
    assert [i.draft.n for i in a.pending()] == [2]


@pytest.mark.parametrize("replaces", [9, 1])
def test_replacing_what_is_not_waiting_is_refused_and_makes_no_draft(tmp_path, replaces):
    a = _a(tmp_path)
    ref = _propose(a, 0.8)
    if replaces == 1:
        a.reject("toy", ref, "")
    with pytest.raises(ProposeError):
        _propose(a, 0.7, replaces=replaces)
    assert [d.n for d in a.drafts("toy")] == [1]


def test_restore_takes_a_replaced_draft_back(tmp_path):
    a = _a(tmp_path)
    old = _propose(a, 0.8)
    _propose(a, 0.7, replaces=1)
    a.restore("toy", old)
    d = a.draft("toy", old)
    assert (d.state, d.archived, d.replaced_by, d.archived_at, d.reject) == ("pending", False, None, None, None)


def test_an_archived_draft_cannot_go_live(tmp_path):
    a = _a(tmp_path)
    old = _propose(a, 0.8)
    _propose(a, 0.7, replaces=1)
    with pytest.raises(StoreError, match="archive"):
        a.go_live("toy", old)


def test_delete_removes_only_its_branch_and_results(tmp_path, monkeypatch):
    a = _a(tmp_path)
    keep = _propose(a, 0.85)
    gone = _propose(a, 0.8)
    a.verify("toy", gone)
    assert _record(tmp_path, 2)["verify"] is not None
    a.reject("toy", gone, "no")
    ran = []
    real = a.git.run
    monkeypatch.setattr(a.git, "run", lambda repo, *args, **kw: (ran.append(args), real(repo, *args, **kw))[1])
    before = _refs(a)
    a.delete_draft("toy", gone)
    assert _refs(a) == [r for r in before if r != "refs/heads/draft/2"]
    assert _record(tmp_path, 2) is None and _record(tmp_path, 1) is not None
    assert any(args[:2] == ("gc", "--auto") for args in ran)
    assert [d.n for d in a.drafts("toy")] == [1]
    assert a.load("toy", keep).scenario.id == "toy" and a.load("toy", "live").scenario.id == "toy"
    with pytest.raises(StoreError):
        a.draft("toy", gone)


def test_numbers_never_repeat_after_a_delete(tmp_path):
    a = _a(tmp_path)
    _propose(a, 0.85)
    ref = _propose(a, 0.8)
    a.reject("toy", ref, "")
    a.delete_draft("toy", ref)
    assert _propose(a, 0.75) == "draft/3"


def test_delete_refuses_what_is_not_archived(tmp_path):
    a = _a(tmp_path)
    ref = _propose(a, 0.8)
    with pytest.raises(StoreError, match="pending"):
        a.delete_draft("toy", ref)
    a.go_live("toy", ref)
    with pytest.raises(StoreError, match="live"):
        a.delete_draft("toy", ref)
    a.go_live("toy", "v1")
    assert a.draft("toy", ref).state == "superseded"
    with pytest.raises(StoreError, match="archive"):
        a.delete_draft("toy", ref)   # it went live: a version, not an archived draft
    assert [d.n for d in a.drafts("toy")] == [1]


def test_old_rejected_record_is_archived_without_a_time(tmp_path):
    a = _a(tmp_path)
    ref = _propose(a, 0.8)
    f = tmp_path / "ws" / "scenarios" / "toy" / ".plm" / "drafts" / "1.json"
    f.write_text(json.dumps({"state": "rejected", "verify": None, "reject": {"note": "old"}}), encoding="utf-8")
    d = a.draft("toy", ref)
    assert d.archived and d.archived_at is None and d.reject == {"note": "old"}
    a.delete_draft("toy", ref)
    assert a.drafts("toy") == []


def test_a_draft_that_went_live_and_was_replaced_is_not_archived(tmp_path):
    a = _a(tmp_path)
    one = _propose(a, 0.8)
    a.go_live("toy", one)
    two = _propose(a, 0.7)
    a.go_live("toy", two)
    d = a.draft("toy", one)
    assert d.state == "superseded" and not d.archived


# -- the API and MCP: the same checks on both sides ---------------------------

from test_daemon_api import Api  # noqa: E402
from test_daemon_host import wait_for  # noqa: E402
from playlikeme.mcp import tools  # noqa: E402
from mcp.server.fastmcp.exceptions import ToolError  # noqa: E402


@pytest.fixture
def api(tmp_path):
    a = Api(tmp_path)
    yield a
    a.host.shutdown()


def _states(api):
    return {d["n"]: (d["state"], d["archived"], d["replaced_by"]) for d in api.get("/api/scenarios/toy/drafts").json()}


def test_api_reject_with_a_reason_lists_the_draft_archived(api):
    api.propose()
    assert api.post("/api/scenarios/toy/drafts/1/reject", {"note": "too loose"}).status_code == 200
    d = api.get("/api/scenarios/toy/drafts").json()[0]
    assert d["archived"] and d["reject"]["note"] == "too loose" and d["archived_at"] == d["reject"]["at"]


def test_api_propose_replaces_and_delete_for_good(api):
    api.propose()
    r = api.post("/api/scenarios/toy/drafts", {"patch": {"toy.yaml": {"text": yaml_with(go_threshold=0.7)}},
                                               "reason": "better", "replaces": 1})
    assert r.status_code == 200 and r.json() == {"ref": "draft/2"}
    assert _states(api) == {1: ("superseded", True, 2), 2: ("pending", False, None)}
    assert api.post("/api/scenarios/toy/drafts", {"patch": {}, "reason": "x", "replaces": "1"}).status_code == 400
    r = api.post("/api/scenarios/toy/drafts/2/delete")
    assert r.status_code == 400 and "archive" in r.json()["error"]
    sub = api.bus.subscribe()
    assert api.post("/api/scenarios/toy/drafts/1/delete").json() == {"ok": True}
    wait_for(sub, lambda it: it["type"] == "pending" and it["count"] == 1)
    assert _states(api) == {2: ("pending", False, None)}
    assert api.post("/api/scenarios/toy/drafts/1/delete").status_code == 404
    assert api.client.post("/api/scenarios/toy/drafts/2/delete", json={}).status_code == 401


def test_mcp_restore_and_delete_as_the_panel(tmp_path):
    a = _a(tmp_path)
    one, two = _propose(a, 0.85), _propose(a, 0.8)
    a.reject("toy", one, "too loose")
    a.reject("toy", two, "")
    text = "\n".join(i["text"] for i in tools.get_draft_changes(a, "toy", one))
    assert 'sent back by the author: "too loose"' in text
    assert "no reason given" in "\n".join(i["text"] for i in tools.get_draft_changes(a, "toy", two))
    assert "draft/1 is waiting" in tools.restore_draft(a, "toy", 1)[0]["text"]
    with pytest.raises(ToolError, match="not in the archive"):
        tools.delete_draft(a, "toy", "draft/1")
    assert "deleted draft/2" in tools.delete_draft(a, "toy", "draft/2")[0]["text"]
    assert [d.n for d in a.drafts("toy")] == [1]
    with pytest.raises(ToolError):
        tools.restore_draft(a, "toy", "seven")


def test_mcp_item_is_drafted_by_the_restore(tmp_path):
    a = _a(tmp_path)
    ref = _propose(a, 0.8)
    hid = a.handoff(None, "look at this", [], scenario="toy")
    a.reject("toy", ref, "")
    tools.restore_draft(a, "toy", 1, item=hid)
    h = next(h for h in a.handoffs(mark_seen=False) if h.id == hid)
    assert (h.state, h.draft, h.reply) == ("drafted", "draft/1", None)


def test_mcp_propose_change_can_replace(tmp_path):
    a = _a(tmp_path)
    _propose(a, 0.85)
    out = tools.propose_change(a, "toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "better", None, "agent", 1)
    assert "proposed draft/2" in out[0]["text"] and "draft/1 is in the archive" in out[0]["text"]
    assert a.draft("toy", "draft/1").replaced_by == 2
