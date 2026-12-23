# PlayLikeMe - the inbox queue: kinds, five states, the fold and the keep rule
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import shutil
from pathlib import Path

import legacy_queue
from playlikeme.store.handoffs import HandoffQueue

FIXTURE = Path(__file__).parent / "fixtures" / "queue_2026_12_21.jsonl"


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
        q.answer(i, None, None)
    q.keep_newest(20)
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


def test_keep_newest_keeps_every_waiting_item(tmp_path):
    q = _q(tmp_path)
    waiting, others = [], []
    for k in range(55):               # interleaved: waiting and dealt-with items of every age
        i = _add(q)
        _files(q, i)
        if k % 11 < 5:
            waiting.append(i)
            if k % 2:
                q.mark_read([i])
        else:
            q.answer(i, None, "draft/1" if k % 3 else None)
            others.append(i)
    assert len(waiting) == 25 and len(others) == 30
    dropped = q.keep_newest(20)
    assert sorted(h.id for h in q.items()) == waiting
    assert dropped == others
    assert all(_has_files(q, i) for i in waiting) and not any(_has_files(q, i) for i in others)

    q2 = HandoffQueue(tmp_path / "q2" / "handoffs.jsonl")
    waiting, others = [], []
    for k in range(35):
        i = _add(q2)
        _files(q2, i)
        if k in (0, 7, 14, 21, 28):
            waiting.append(i)
        else:
            q2.withdraw(i) if k % 2 else q2.answer(i, None, None)
            others.append(i)
    q2.keep_newest(20)
    assert sorted(h.id for h in q2.items()) == sorted(waiting + others[-15:])
    assert not any(_has_files(q2, i) for i in others[:-15])
    assert all(_has_files(q2, i) for i in others[-15:])
    assert q2.next_id() == 36


def test_withdrawn_keeps_its_files_until_dropped(tmp_path):
    q = _q(tmp_path)
    first = _add(q)
    _files(q, first)
    q.withdraw(first)
    assert _has_files(q, first)
    assert q.keep_newest(20) == []
    for _ in range(20):
        q.answer(_add(q), None, None)
    assert q.keep_newest(20) == [first]
    assert not _has_files(q, first)
