# PlayLikeMe - a rewrite is a new item that replaces a waiting one or follows another
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import shutil

import pytest

from fixtures.workspace import incident_folder
from playlikeme.authoring.core import ItemRefused
from playlikeme.store.feedback import read_feedback
from playlikeme.store.git import StoreError
from playlikeme.store.handoffs import HandoffQueue

from test_authoring_drafts import yaml_with
from test_handoff_format import FID, RID, auth  # noqa: F401 (auth: a fixture)
from test_handoff_pictures import PROMPT, _marks
from test_store_handoffs import AGENT, _a


def _q(a):
    return HandoffQueue(a.ws.queue_file)


def _lines(a):
    return a.ws.queue_file.read_text(encoding="utf-8").splitlines()


def test_rewrite_of_waiting_replaces(tmp_path):
    a = _a(tmp_path)
    calls = []
    n = a.handoff("toy-000001-stuck", "first words", [])
    a.read_item(n)
    a.on_inbox = calls.append
    m = a.handoff("toy-000001-stuck", "better words", [], rewrites=n)
    old, new = _q(a).item(n), _q(a).item(m)
    assert (old.state, old.replaced_by, old.before) == ("withdrawn", m, "read")
    assert (new.state, new.replaces, new.follows) == ("new", n, None)
    assert calls == [{"type": "inbox", "waiting": 1, "unread": 1, "new": m}]
    notes = read_feedback(incident_folder(a.ws, "toy-000001-stuck"))
    assert [r["handoff"] for r in notes] == [m]               # the original's note on the incident goes


@pytest.mark.parametrize("how", ["ended", "drafted", "withdrawn"])
def test_rewrite_of_ended_or_drafted_or_withdrawn_follows(tmp_path, how):
    a = _a(tmp_path)
    n = a.handoff(None, "first", [], scenario="toy")
    if how == "ended":
        a.close_item(n)
    elif how == "drafted":
        a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "fix", AGENT, item=n)
    else:
        a.withdraw_item(n)
    m = a.handoff(None, "again", [], scenario="toy", rewrites=n)
    assert (_q(a).item(m).follows, _q(a).item(m).replaces) == (n, None)
    assert _q(a).item(n).state == how and _q(a).item(n).replaced_by is None
    with pytest.raises(StoreError, match="^no item 99$"):
        a.handoff(None, "x", [], scenario="toy", rewrites=99)


def test_replaced_item_refuses_before_any_write(tmp_path):
    a = _a(tmp_path)
    n = a.handoff(None, "first", [], scenario="toy")
    a.read_item(n)
    m = a.handoff(None, "second", [], scenario="toy", rewrites=n)
    size = a.ws.queue_file.stat().st_size
    with pytest.raises(ItemRefused, match=f"^item {n} was replaced by item {m}: work on item {m}$"):
        a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "fix", AGENT, item=n)
    assert a._state("toy").get("last_draft") is None and a._repo("toy").draft_numbers() == []
    assert a.ws.queue_file.stat().st_size == size
    with pytest.raises(ItemRefused) as e:
        a.close_item(n)
    assert e.value.code == "replaced"


def test_unreplace_brings_the_original_back_as_it_was(tmp_path):
    a = _a(tmp_path)
    bundle = incident_folder(a.ws, "toy-000001-stuck")
    n = a.handoff("toy-000001-stuck", "first", [])
    a.read_item(n)
    m = a.handoff("toy-000001-stuck", "second", [], rewrites=n)
    a.read_item(m)                                            # the agent read the new one meanwhile
    before = len(_lines(a))
    a.undo_rewrite(m)
    assert _lines(a)[before:] == ['{"op": "unreplace", "id": %d, "at": "2026-01-05T00:00:00"}' % m]
    assert (_q(a).item(n).state, _q(a).item(n).replaced_by) == ("read", None)
    assert _q(a).item(m).state == "withdrawn"
    assert [r["handoff"] for r in read_feedback(bundle)] == [n]
    e = a.handoff(None, "x", [], scenario="toy")
    a.close_item(e)
    f = a.handoff(None, "y", [], scenario="toy", rewrites=e)
    a.undo_rewrite(f)                                         # it followed: only it is withdrawn
    assert (_q(a).item(f).state, _q(a).item(e).state) == ("withdrawn", "ended")


def test_withdraw_of_a_replacement_gives_the_original_back_and_restore_replaces_again(tmp_path):
    a = _a(tmp_path)
    n = a.handoff(None, "first", [], scenario="toy")
    m = a.handoff(None, "second", [], scenario="toy", rewrites=n)
    a.withdraw_item(m)
    assert (_q(a).item(n).state, _q(a).item(m).state, _q(a).item(m).follows) == ("new", "withdrawn", n)
    a.unwithdraw_item(m)                                      # the original still waits: replaced again
    assert (_q(a).item(n).state, _q(a).item(n).replaced_by) == ("withdrawn", m)
    assert (_q(a).item(m).state, _q(a).item(m).replaces) == ("new", n)
    a.withdraw_item(m)
    a.close_item(n)
    a.unwithdraw_item(m)                                      # it no longer waits: m follows it
    assert (_q(a).item(m).state, _q(a).item(m).follows, _q(a).item(n).state) == ("new", n, "ended")


def test_rewrite_frames_come_from_the_originals_copy(auth):
    q = HandoffQueue(auth.ws.queue_file)
    n = auth.handoff(None, "look", [], _marks(), PROMPT, "toy")
    shutil.rmtree(auth.ws.run_dir(RID))                       # the run is gone
    ref = f"run/{RID}/{FID}"
    assert auth.ws.frame(ref) is not None                     # read from the original's copy
    m = auth.handoff(None, "look again", [], _marks(), PROMPT, "toy", rewrites=n)
    assert q.frame_copy(m, ref).is_file()                     # copied again: it never depends on n
    shutil.rmtree(q.frames_dir(n))
    assert auth.ws.frame(ref) is not None
