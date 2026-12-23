# PlayLikeMe - the authoring core's inbox: reading, ending, withdrawing, refusals, the change hook
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest

from fixtures.workspace import incident_folder
from playlikeme.authoring.core import ItemRefused
from playlikeme.store.feedback import read_feedback
from playlikeme.store.git import StoreError
from playlikeme.store.handoffs import HandoffQueue

from test_store_handoffs import _a, _mark


def _heard(a):
    calls = []
    a.on_inbox = calls.append
    return calls


def _size(a):
    return a.ws.queue_file.stat().st_size


def test_reading_marks_read_listing_does_not(tmp_path):
    a = _a(tmp_path)
    one = a.handoff(None, "first", [], scenario="toy")
    two = a.handoff(None, "second", [], scenario="toy")
    assert [h.id for h in a.inbox()] == [one, two]          # oldest first
    assert [h.state for h in a.inbox()] == ["new", "new"]
    assert a.inbox_counts() == (2, 2)
    h = a.read_item(one)
    assert (h.id, h.state) == (one, "read")
    assert a.inbox_counts() == (2, 1)
    assert a.read_item(one).state == "read"
    with pytest.raises(StoreError, match="^no item 99$"):
        a.read_item(99)


def test_close_ends_a_waiting_item(tmp_path):
    a = _a(tmp_path)
    i = a.handoff(None, "look", [], scenario="toy")
    a.close_item(i)
    assert a.inbox() == []
    [h] = a.inbox(include_all=True)
    assert (h.state, h.draft) == ("ended", None)


def test_withdraw_and_restore_keep_the_state_and_files(tmp_path):
    from test_handoff_pictures import _pic
    a = _a(tmp_path)
    bundle = incident_folder(a.ws, "toy-000001-stuck")
    i = a.handoff("toy-000001-stuck", "it missed", [_mark()], pictures={1: _pic(4, 4)})
    a.read_item(i)
    q = HandoffQueue(a.ws.queue_file)
    a.withdraw_item(i)
    h = q.item(i)
    assert (h.state, h.before) == ("withdrawn", "read")
    assert q.pic_dir(i).is_dir()                            # kept: restore and rewrite need them
    assert read_feedback(bundle) == []                      # its note on the incident goes
    a.unwithdraw_item(i)
    assert q.item(i).state == "read"
    [note] = read_feedback(bundle)
    assert (note["note"], note["handoff"]) == ("it missed", i)
    a.close_item(i)
    with pytest.raises(ItemRefused) as e:
        a.withdraw_item(i)
    assert e.value.code == "not_waiting"
    with pytest.raises(ItemRefused) as e:
        a.unwithdraw_item(i)
    assert e.value.code == "not_waiting"
    j = a.handoff(None, "old name", [], scenario="toy")
    a.withdraw_handoff(j)                                   # the old name still withdraws
    assert q.item(j).state == "withdrawn"


def test_refusals_name_the_reason(tmp_path):
    a = _a(tmp_path)
    q = HandoffQueue(a.ws.queue_file)
    w = a.handoff(None, "taken back", [], scenario="toy")
    a.withdraw_item(w)
    old = a.handoff(None, "first try", [], scenario="toy")
    new = q.add(None, "second try", [], "t", scenario="toy", replaces=old)
    d = a.handoff(None, "drafted", [], scenario="toy")
    q.answer(d, None, "draft/3")
    e = a.handoff(None, "ended", [], scenario="toy")
    a.close_item(e)
    cases = [(w, "withdrawn", f"the author withdrew item {w}"),
             (old, "replaced", f"item {old} was replaced by item {new}: work on item {new}"),
             (d, "dealt", f"item {d} is already drafted (draft/3)"),
             (e, "dealt", f"item {e} is already ended")]
    for i, code, words in cases:
        size = _size(a)
        acts = [a.close_item] + ([lambda x: a.reply_handoff(x, "words")] if code != "dealt" else [])
        for act in acts:
            with pytest.raises(ItemRefused) as err:
                act(i)
            assert (err.value.code, str(err.value), err.value.status) == (code, words, 409)
        assert _size(a) == size                             # nothing written


def test_hook_hears_every_change(tmp_path):
    a = _a(tmp_path)
    calls = _heard(a)
    i = a.handoff(None, "look", [], scenario="toy")
    assert calls == [{"type": "inbox", "waiting": 1, "unread": 1, "new": i}]
    a.inbox()                                               # a listing changes nothing
    a.read_item(i)
    a.read_item(i)                                          # already read: nothing changed
    a.withdraw_item(i)
    a.unwithdraw_item(i)
    a.close_item(i)
    assert calls[1:] == [{"type": "inbox", "waiting": 1, "unread": 0, "new": None},
                         {"type": "inbox", "waiting": 0, "unread": 0, "new": None},
                         {"type": "inbox", "waiting": 1, "unread": 0, "new": None},
                         {"type": "inbox", "waiting": 0, "unread": 0, "new": None}]


def test_a_hook_that_raises_is_not_the_callers_error(tmp_path, caplog):
    a = _a(tmp_path)

    def boom(_):
        raise RuntimeError("bus gone")
    a.on_inbox = boom
    i = a.handoff(None, "look", [], scenario="toy")
    assert a.inbox()[0].id == i
    assert "bus gone" in caplog.text


def test_reply_handoff_still_ends(tmp_path):
    a = _a(tmp_path)
    i = a.handoff(None, "look", [], scenario="toy")
    a.reply_handoff(i, "not a bug")
    [h] = a.inbox(include_all=True)
    assert (h.state, h.reply) == ("ended", "not a bug")


def test_reply_handoff_after_a_draft_still_works_and_changes_nothing(tmp_path):
    """The old flow: a draft for the handoff's incident ends it, then reply_handoff says why. A
    deprecated tool keeps working: it is taken, and the item stays as it is."""
    a = _a(tmp_path)
    d = a.handoff(None, "drafted", [], scenario="toy")
    HandoffQueue(a.ws.queue_file).answer(d, None, "draft/3")
    e = a.handoff(None, "ended", [], scenario="toy")
    a.close_item(e)
    size = _size(a)
    a.reply_handoff(d, "raised the bar")
    a.reply_handoff(e, "nothing to change")
    assert _size(a) == size
    states = {h.id: (h.state, h.draft) for h in a.inbox(include_all=True)}
    assert states[d] == ("drafted", "draft/3") and states[e] == ("ended", None)


def test_a_draft_for_the_incident_drafts_its_read_handoff(tmp_path):
    from test_authoring_drafts import yaml_with
    from test_store_handoffs import AGENT
    a = _a(tmp_path)
    i = a.handoff("toy-000001-stuck", "it missed", [])
    a.read_item(i)
    calls = _heard(a)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "fix", AGENT, incident="toy-000001-stuck")
    [h] = a.inbox(include_all=True)
    assert (h.state, h.draft) == ("drafted", ref)
    assert calls == [{"type": "inbox", "waiting": 0, "unread": 0, "new": None}]
