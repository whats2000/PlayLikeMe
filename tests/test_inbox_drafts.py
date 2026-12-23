# PlayLikeMe - a draft sent back is an inbox item, and every draft action moves its item
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest

from playlikeme.authoring.core import ItemRefused
from playlikeme.store.handoffs import HandoffQueue

from test_authoring_drafts import yaml_with
from test_draft_archive import AGENT, _a, _propose
from test_handoff_pictures import _pic


def _heard(a):
    calls = []
    a.on_inbox = calls.append
    return calls


def _q(a):
    return HandoffQueue(a.ws.queue_file)


def _returned(a, reason="too loose"):
    ref = _propose(a, 0.8)
    a.reject("toy", ref, reason)
    [h] = [h for h in a.inbox() if h.kind == "returned"]
    return ref, h


def test_reject_adds_a_returned_item(tmp_path):
    a = _a(tmp_path)
    calls = _heard(a)
    ref, h = _returned(a)
    assert (h.kind, h.returned, h.scenario, h.note, h.state, h.incident, h.marks) == \
        ("returned", 1, "toy", "too loose", "new", None, [])
    assert calls[-1] == {"type": "inbox", "waiting": 1, "unread": 1, "new": h.id}
    ref2 = _propose(a, 0.7)
    a.reject("toy", ref2, "")                                # an empty reason is allowed
    assert [x.note for x in a.inbox()] == ["too loose", ""]


def test_replace_adds_no_item(tmp_path):
    a = _a(tmp_path)
    _propose(a, 0.8)
    _propose(a, 0.7, replaces=1)
    assert a.inbox(include_all=True) == []


def _waiting_handoff(a):
    return a.handoff(None, "look", [], scenario="toy")


@pytest.mark.parametrize("act, state, made", [
    ("propose", "drafted", "draft/2"),
    ("restore", "drafted", "draft/1"),
    ("delete", "ended", None),
    ("close", "ended", None),
])
def test_draft_actions_move_the_item(tmp_path, act, state, made):
    a = _a(tmp_path)
    ref, h = _returned(a)
    a.read_item(h.id)
    if act == "propose":
        a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.75)}, "fixed", AGENT, item=h.id)
    elif act == "restore":
        a.restore("toy", ref, item=h.id, by="agent")
    elif act == "delete":
        a.delete_draft("toy", ref, item=h.id, by="agent")
    else:
        a.close_item(h.id)
    got = _q(a).item(h.id)
    assert (got.state, got.draft) == (state, made)
    if made:
        assert got.made_in == "toy"


def test_drafted_item_follows_its_draft(tmp_path):
    a = _a(tmp_path)
    i = _waiting_handoff(a)
    a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "one", AGENT, item=i)
    assert _q(a).item(i).draft == "draft/1"
    with pytest.raises(ItemRefused):                         # drafted: only a replace of its own draft
        a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.7)}, "two", AGENT, item=i)
    a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.7)}, "two", AGENT, item=i, replaces=1)
    assert _q(a).item(i).draft == "draft/2"
    a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.6)}, "three", AGENT, replaces=2)   # no item named
    assert (_q(a).item(i).state, _q(a).item(i).draft) == ("drafted", "draft/3")


def test_authors_restore_or_delete_withdraws_the_returned_item(tmp_path):
    a = _a(tmp_path)
    ref, h = _returned(a)
    a.restore("toy", ref)                                    # the author, in the archive
    assert _q(a).item(h.id).state == "withdrawn"
    a.reject("toy", ref, "again")
    [h2] = a.inbox()
    a.delete_draft("toy", ref)
    assert _q(a).item(h2.id).state == "withdrawn"


def test_refused_propose_uses_no_draft_number(tmp_path):
    a = _a(tmp_path)
    i = _waiting_handoff(a)
    a.withdraw_item(i)
    size = a.ws.queue_file.stat().st_size
    with pytest.raises(ItemRefused, match=f"^the author withdrew item {i}$"):
        a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "fix", AGENT, item=i)
    assert a._state("toy").get("last_draft") is None
    assert a._repo("toy").draft_numbers() == []
    assert a.ws.queue_file.stat().st_size == size
    for act in (lambda: a.restore("toy", "draft/1", item=i, by="agent"),
                lambda: a.delete_draft("toy", "draft/1", item=i, by="agent")):
        with pytest.raises(ItemRefused):
            act()


def test_returned_item_ends_when_its_draft_goes(tmp_path):
    a = _a(tmp_path)
    ref, h = _returned(a)
    a._repo("toy").delete_draft(1)                           # gone by other means
    assert a.inbox() == []
    got = _q(a).item(h.id)
    assert got.state == "ended"


def test_returned_item_ends_when_its_scenario_goes(tmp_path):
    a = _a(tmp_path)
    ref, h = _returned(a)
    a.removing.remove("toy")                                 # set aside: its delete can still be undone
    a.tidy_handoffs()
    assert _q(a).item(h.id).state == "new"
    [(_, _, aside)] = a.removing._aside()
    aside.rename(tmp_path / "gone")                          # the delete went through
    assert a.tidy_handoffs() == []
    assert _q(a).item(h.id).state == "ended"


def test_what_an_item_owns_goes_with_it(tmp_path):
    a = _a(tmp_path)
    q = _q(a)
    ref, r = _returned(a)
    first = a.handoff(None, "with a picture", [], scenario="toy", pictures={1: _pic(4, 4)})
    a.close_item(r.id)
    a.close_item(first)
    for k in range(20):
        a.close_item(a.handoff(None, f"n{k}", [], scenario="toy"))
    assert q.pic_dir(first).is_dir()
    dropped = a.tidy_handoffs()
    assert dropped == [r.id, first]
    assert not q.pic_dir(first).exists()
    assert a.draft("toy", ref).archived                      # the draft is its own row's
