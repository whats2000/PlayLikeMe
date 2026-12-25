# PlayLikeMe - the inbox queue: kinds, five states, the fold and the keep rule
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json
import shutil
from datetime import datetime, timedelta
from pathlib import Path

import legacy_queue
from playlikeme.store.handoffs import HandoffQueue

FIXTURE = Path(__file__).parent / "fixtures" / "queue_2026_12_21.jsonl"
T0 = "2026-12-01T09:00:00"
LATER = datetime(2026, 12, 30, 9, 0, 0)


def _today(tmp_path) -> HandoffQueue:
    q = HandoffQueue(tmp_path / "queue" / "handoffs.jsonl")
    q.path.parent.mkdir(parents=True)
    shutil.copyfile(FIXTURE, q.path)
    return q


def _q(tmp_path) -> HandoffQueue:
    return HandoffQueue(tmp_path / "queue" / "handoffs.jsonl")


def _add(q, note="n"):
    return q.add(None, note, [], "2026-12-23T10:00:00+08:00", scenario="toy")


def _by_id(q):
    return {h.id: h for h in q.items()}


def test_queue_written_today_loads(tmp_path):
    q = _today(tmp_path)
    items = _by_id(q)
    assert sorted(items) == [4, 5, 6, 7, 8]
    assert items[4].note == "the start button is not found"
    assert items[4].marks[0].box == (10, 20, 30, 40) and items[4].context == {"view": "graph"}
    assert {i: h.state for i, h in items.items()} == {4: "read", 5: "drafted", 6: "ended", 7: "withdrawn", 8: "new"}
    assert (items[5].made, items[5].draft) == ("draft/2", "draft/2")
    assert (items[6].reply, items[6].made) == ("not a bug: the wait is on purpose", None)
    assert all(h.kind == "handoff" for h in items.values())
    assert q.next_id() == 9
    for _ in range(25):
        i = _add(q)
        q.answer(i, None, None, at=T0)
    q.tidy(7, LATER)
    kept = _by_id(q)
    assert 4 in kept and kept[4].state == "read" and 8 in kept


def test_older_release_reads_new_queue(tmp_path):
    q = _q(tmp_path)
    a = _add(q, "first")                                   # 1: replaced below
    b = q.add(None, "why not", [], "t", scenario="toy", kind="returned", returned=3)   # 2
    c = _add(q, "drafted")                                 # 3
    d = _add(q, "ended")                                   # 4
    q.mark_read([c, d])
    q.answer(c, None, "draft/4", by="agent")
    q.answer(d, None, None, by="agent")
    e = q.add(None, "again", [], "t", scenario="toy", replaces=a)   # 5
    q.withdraw(a, by=e)
    f = _add(q, "back")                                    # 6
    q.withdraw(f)
    q.unwithdraw(f)
    q.unreplace(e)
    old = {r["id"]: r for r in legacy_queue.fold(q.path)}
    assert sorted(old) == [a, b, c, d, e, f]
    assert (old[b]["incident"], old[b]["note"], old[b]["marks"], old[b]["state"]) == (None, "why not", [], "new")
    assert (old[c]["state"], old[c]["draft"]) == ("answered", "draft/4")
    assert old[d]["state"] == "answered"
    assert old[a]["state"] == "withdrawn"
    assert old[f]["state"] == "withdrawn"    # the older release does not know unwithdraw


def test_states_follow_the_ops(tmp_path):
    q = _q(tmp_path)
    i = _add(q)
    assert q.item(i).state == "new"
    q.mark_read([i])
    assert q.item(i).state == "read"
    q.answer(i, None, "draft/1")
    assert (q.item(i).state, q.item(i).made) == ("drafted", "draft/1")
    q.answer(i, None, "draft/2")      # the draft was replaced by a newer one: the item follows it
    assert (q.item(i).state, q.item(i).made) == ("drafted", "draft/2")
    q.answer(i, None, None)           # a drafted item is not ended by a later word
    assert q.item(i).state == "drafted"
    j = _add(q)
    q.answer(j, "done", None)
    assert q.item(j).state == "ended"
    q.answer(j, None, "draft/3")
    assert (q.item(j).state, q.item(j).made) == ("ended", None)
    k = _add(q)
    q.mark_read([k])
    q.withdraw(k)
    assert (q.item(k).state, q.item(k).before) == ("withdrawn", "read")
    q.mark_read([k])
    q.answer(k, None, "draft/9")
    assert q.item(k).state == "withdrawn"
    q.unwithdraw(k)
    assert (q.item(k).state, q.item(k).before) == ("read", None)
    q.withdraw(j)                     # only a waiting item is withdrawn
    assert q.item(j).state == "ended"
    assert q.item(999) is None
    q.mark_seen([_add(q)])            # the old name still works
    assert q.items()[0].state == "read"


def test_replace_in_the_add_line_alone(tmp_path):
    q = _q(tmp_path)
    n = _add(q)
    q.mark_read([n])
    m = q.add(None, "again", [], "t", scenario="toy", replaces=n)   # no withdraw line: a crash
    assert (q.item(n).state, q.item(n).replaced_by, q.item(n).before) == ("withdrawn", m, "read")
    assert (q.item(m).replaces, q.item(m).follows, q.item(m).state) == (n, None, "new")
    q.withdraw(n, by=m)               # the courtesy line changes nothing
    assert (q.item(n).state, q.item(n).replaced_by, q.item(n).before) == ("withdrawn", m, "read")
    q.unwithdraw(n)                   # a replaced item's way back is unreplace, not unwithdraw
    assert q.item(n).state == "withdrawn"
    e = _add(q)
    q.answer(e, None, None)
    r = q.add(None, "after", [], "t", scenario="toy", replaces=e)
    assert (q.item(r).replaces, q.item(r).follows) == (None, e)
    assert (q.item(e).state, q.item(e).replaced_by) == ("ended", None)
    f = q.add(None, "follows", [], "t", scenario="toy", follows=e)
    assert q.item(f).follows == e


def test_unreplace(tmp_path):
    q = _q(tmp_path)
    n = _add(q)
    q.mark_read([n])
    m = q.add(None, "again", [], "t", scenario="toy", replaces=n)
    q.withdraw(n, by=m)
    q.mark_read([m])
    q.unreplace(m)
    assert (q.item(n).state, q.item(n).replaced_by, q.item(n).before) == ("read", None, None)
    assert (q.item(m).state, q.item(m).before) == ("withdrawn", "read")
    assert (q.item(m).replaces, q.item(m).follows) == (None, n)
    q.unwithdraw(m)                   # restored while the original waits: it replaces again
    q.withdraw(n, by=m)
    assert (q.item(m).state, q.item(m).replaces, q.item(m).follows) == ("read", n, None)
    assert (q.item(n).state, q.item(n).replaced_by) == ("withdrawn", m)


def _files(q, i):
    for d in (q.pic_dir(i), q.frames_dir(i)):
        d.mkdir(parents=True, exist_ok=True)
        (d / "x.png").write_bytes(b"x")
    q.shot_path(i).parent.mkdir(parents=True, exist_ok=True)
    q.shot_path(i).write_bytes(b"x")


def _has_files(q, i):
    return q.pic_dir(i).exists() or q.frames_dir(i).exists() or q.shot_path(i).exists()




def _lines(q):
    return [json.loads(x) for x in q.path.read_text(encoding="utf-8").splitlines() if x.strip()]


def test_state_changing_lines_carry_the_time(tmp_path):
    q = _q(tmp_path)
    a, b, c = _add(q), _add(q), _add(q)
    q.answer(a, None, "draft/1", at="2026-12-02T10:00:00")
    q.withdraw(b, at="2026-12-03T10:00:00")
    q.unwithdraw(b, at="2026-12-04T10:00:00")
    m = q.add(None, "again", [], "2026-12-05T10:00:00", scenario="toy", replaces=c)
    q.withdraw(c, by=m, at="2026-12-05T10:00:00")
    q.unreplace(m, at="2026-12-06T10:00:00")
    ops = [o for o in _lines(q) if o["op"] in ("answer", "withdraw", "unwithdraw", "unreplace")]
    assert all("at" in o for o in ops)
    items = _by_id(q)
    assert items[a].dealt_at == "2026-12-02T10:00:00"
    assert items[b].dealt_at is None                 # restored: waiting again, its clock stopped
    assert items[c].dealt_at is None                 # given back by the unreplace
    assert items[m].dealt_at == "2026-12-06T10:00:00"
    q.withdraw(b, at="2026-12-07T10:00:00")
    assert q.item(b).dealt_at == "2026-12-07T10:00:00"   # dealt with again: the clock starts again
    q.answer(a, None, "draft/2", at="2026-12-08T10:00:00")
    assert q.item(a).dealt_at == "2026-12-02T10:00:00"   # following its draft is not dealing again


def test_a_replace_in_the_add_line_is_dealt_with_when_added(tmp_path):
    q = _q(tmp_path)
    n = _add(q)
    m = q.add(None, "again", [], "2026-12-05T10:00:00", scenario="toy", replaces=n)
    assert (q.item(n).state, q.item(n).replaced_by, q.item(n).dealt_at) == ("withdrawn", m, "2026-12-05T10:00:00")


def test_dealt_with_items_go_after_the_days_with_their_files_and_lines(tmp_path):
    q = _q(tmp_path)
    now = datetime(2026, 12, 20, 12, 0, 0)
    old = (now - timedelta(days=7)).isoformat(timespec="seconds")
    young = (now - timedelta(days=6, hours=23)).isoformat(timespec="seconds")
    waiting, gone, kept = [], [], []
    for k in range(12):
        i = _add(q)
        _files(q, i)
        when = old if k % 2 else young
        if k % 4 == 0:
            waiting.append(i)
            if k % 8:
                q.mark_read([i])
            continue
        [lambda: q.answer(i, None, "draft/1", at=when), lambda: q.answer(i, None, None, at=when),
         lambda: q.withdraw(i, at=when)][k % 3]()
        (gone if when == old else kept).append(i)
    very_old = q.add(None, "waits for ever", [], "2020-01-01T00:00:00", scenario="toy")
    waiting.append(very_old)
    dropped = q.tidy(7, now)
    assert dropped == sorted(gone)
    assert sorted(h.id for h in q.items()) == sorted(waiting + kept)
    assert not any(_has_files(q, i) for i in gone)
    assert all(_has_files(q, i) for i in waiting + kept if i != very_old)
    assert not any(o.get("id") in gone or set(o.get("ids", [])) & set(gone) for o in _lines(q))
    assert q.next_id() == very_old + 1
    assert q.tidy(7, now) == []


def test_a_replaced_item_goes_by_the_time_it_was_replaced(tmp_path):
    q = _q(tmp_path)
    n = _add(q)
    _files(q, n)
    m = q.add(None, "again", [], "2026-12-01T10:00:00", scenario="toy", replaces=n)
    q.withdraw(n, by=m, at="2026-12-01T10:00:00")
    assert q.tidy(7, datetime(2026, 12, 8, 9, 59, 59)) == []
    assert _has_files(q, n)                               # Restore and rewrite still need them
    assert q.tidy(7, datetime(2026, 12, 8, 10, 0, 0)) == [n]
    assert not _has_files(q, n)
    assert q.item(m).state == "new"                       # the waiting one stays, following the one gone
    assert q.item(m).follows == n


def test_a_restored_item_does_not_go(tmp_path):
    q = _q(tmp_path)
    i = _add(q)
    q.withdraw(i, at="2026-12-01T10:00:00")
    q.unwithdraw(i, at="2026-12-02T10:00:00")
    assert q.tidy(1, datetime(2026, 12, 30)) == []
    assert q.item(i).state == "new"


def test_items_dealt_with_before_lines_had_a_time_are_stamped_once(tmp_path):
    q = _today(tmp_path)       # a queue the 2026-12-21 release wrote: no time on any line
    start = datetime(2026, 12, 23, 18, 0, 0)
    assert q.tidy(7, start) == []
    stamps = [o for o in _lines(q) if o["op"] == "dealt"]
    assert sorted(o["id"] for o in stamps) == [5, 6, 7]   # drafted, ended, withdrawn; never a waiting one
    assert all(o["at"] == "2026-12-23T18:00:00" for o in stamps)
    assert q.tidy(7, start + timedelta(days=3)) == []
    assert len([o for o in _lines(q) if o["op"] == "dealt"]) == 3    # once
    assert {i: h.dealt_at for i, h in _by_id(q).items()} == {
        4: None, 5: "2026-12-23T18:00:00", 6: "2026-12-23T18:00:00", 7: "2026-12-23T18:00:00", 8: None}
    assert q.tidy(7, start + timedelta(days=7)) == [5, 6, 7]
    assert sorted(_by_id(q)) == [4, 8]


def test_an_older_release_folds_the_lines_with_times(tmp_path):
    q = _today(tmp_path)
    q.tidy(7, datetime(2026, 12, 23, 18, 0, 0))
    i = _add(q)
    q.withdraw(i, at="2026-12-23T18:01:00")
    j = _add(q)
    q.answer(j, None, "draft/3", at="2026-12-23T18:02:00")
    old = {r["id"]: r["state"] for r in legacy_queue.fold(q.path)}
    assert old == {4: "seen", 5: "answered", 6: "answered", 7: "withdrawn", 8: "new", i: "withdrawn", j: "answered"}


def test_a_time_with_an_offset_reads(tmp_path):
    q = _q(tmp_path)
    i = _add(q)
    q.answer(i, None, None, at=datetime(2026, 12, 1, 10, 0, 0).astimezone().isoformat(timespec="seconds"))
    assert q.tidy(7, datetime(2026, 12, 8, 9, 0, 0)) == []
    assert q.tidy(7, datetime(2026, 12, 8, 10, 0, 0)) == [i]
