# PlayLikeMe - a handoff keeps its own copies of the frames it names, and its own cleanup
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs are kept by count alone (the newest few of a scenario). A handoff that names a frame of
a run copies that frame into its own storage when it is sent, so the agent can still read it
after the run is deleted. Items clean up after themselves: every waiting one stays, and the rest
go `inbox_keep_days` (default 7) after they were dealt with, each with its files and entries, at
start, after each inbox change and after a settings change. A withdrawn one keeps its files until
then (restore and rewrite need them)."""
import shutil

from fixtures.toy import BUTTONS
from playlikeme.mcp import tools
from playlikeme.store.frame_settings import write_settings
from playlikeme.store.handoffs import HandoffQueue
from test_handoff_format import FID, RID, _imgs, auth  # noqa: F401 (auth: a fixture)
from test_handoff_pictures import PROMPT, _marks, _pic


def _gone(auth):
    shutil.rmtree(auth.ws.run_dir(RID))


def test_a_frame_mark_still_reads_after_its_run_is_deleted(auth):
    b = BUTTONS["list"]["go0"]
    auth.handoff(None, "look", [], _marks(), PROMPT, "toy", pictures={2: _pic(5, 5)})
    _gone(auth)
    [box] = _imgs(tools.get_handoff_image(auth, 1, "mark 2"))
    assert box.shape[0] >= b.h and box.shape[1] >= b.w      # cut from the copied frame, not the 5 px picture


def test_a_frame_ref_in_the_words_reads_with_get_frame_after_the_run_is_deleted(auth):
    auth.handoff(None, f"see run/{RID}/{FID}", [], None, None, "toy")
    _gone(auth)
    [img] = _imgs(tools.get_frame(auth, f"run/{RID}/{FID}"))
    assert img.size


def test_a_frame_already_gone_when_sent_is_simply_not_copied(auth):
    (auth.ws.run_dir(RID) / "frames" / f"{FID}.png").unlink()
    hid = auth.handoff(None, f"see run/{RID}/{FID}", [], None, None, "toy")
    assert not any(HandoffQueue(auth.ws.queue_file).frames_dir(hid).glob("*.png"))


DAY_MS = 24 * 3600 * 1000


def _end(auth, ids):
    for i in ids:
        auth.close_item(i)


def _all_files(auth, hid):
    q = HandoffQueue(auth.ws.queue_file)
    return [q.pic_dir(hid), q.frames_dir(hid), q.shot_path(hid)]


def test_withdrawing_a_handoff_keeps_its_files(auth):
    hid = auth.handoff(None, f"see run/{RID}/{FID}", [], _marks(), PROMPT, "toy", pictures={1: _pic(4, 4)})
    q = HandoffQueue(auth.ws.queue_file)
    assert any(q.frames_dir(hid).glob("*.png")) and q.pic_dir(hid).is_dir()
    auth.withdraw_handoff(hid)
    assert any(q.frames_dir(hid).glob("*.png")) and q.pic_dir(hid).is_dir()


def test_a_dealt_with_handoff_goes_after_seven_days_with_its_files(auth):
    hid = auth.handoff(None, f"see run/{RID}/{FID}", [], _marks(), PROMPT, "toy",
                       screenshot=_pic(6, 6), pictures={1: _pic(4, 4)})
    assert all(p.exists() for p in _all_files(auth, hid))        # pics/, frames/ and shots/
    _end(auth, [hid])
    auth.clock.advance(7 * DAY_MS - 1000)
    assert auth.tidy_handoffs() == []
    assert all(p.exists() for p in _all_files(auth, hid))
    auth.clock.advance(1000)
    assert auth.tidy_handoffs() == [hid]
    assert not any(p.exists() for p in _all_files(auth, hid))
    assert auth.item(hid) is None
    assert str(hid) not in [str(o.get("id")) for o in HandoffQueue(auth.ws.queue_file)._ops() if o.get("op") != "next"]


def test_the_days_come_from_the_settings(auth):
    write_settings(auth.ws, {"inbox_keep_days": 2})
    hid = auth.handoff(None, "n", [], None, None, "toy")
    _end(auth, [hid])
    auth.clock.advance(2 * DAY_MS)
    assert auth.tidy_handoffs() == [hid]


def test_an_inbox_change_cleans_up(auth):
    old = auth.handoff(None, f"see run/{RID}/{FID}", [], None, None, "toy")
    _end(auth, [old])
    auth.clock.advance(8 * DAY_MS)
    new = auth.handoff(None, "a later one", [], None, None, "toy")   # the change itself cleans up
    assert auth.item(old) is None and auth.item(new) is not None
    assert not HandoffQueue(auth.ws.queue_file).frames_dir(old).exists()


def test_a_waiting_handoff_is_never_dropped(auth):
    ids = [auth.handoff(None, f"see run/{RID}/{FID} #{i}", [], None, None, "toy") for i in range(3)]
    auth.mark_handoffs_seen(ids[:1])     # read, so still waiting
    auth.clock.advance(365 * DAY_MS)
    assert auth.tidy_handoffs() == []
    assert sorted(h.id for h in HandoffQueue(auth.ws.queue_file).items()) == ids
    # once the agent deals with it, its clock starts: it goes 7 days later
    _end(auth, ids[:1])
    auth.clock.advance(7 * DAY_MS)
    assert auth.tidy_handoffs() == ids[:1]


def test_a_withdrawn_handoff_keeps_its_files_until_its_time_and_restore_stops_the_clock(auth):
    a = auth.handoff(None, f"see run/{RID}/{FID}", [], None, None, "toy")
    b = auth.handoff(None, f"see run/{RID}/{FID} b", [], None, None, "toy")
    auth.withdraw_item(a)
    auth.withdraw_item(b)
    auth.clock.advance(6 * DAY_MS)
    auth.unwithdraw_item(b)
    auth.clock.advance(DAY_MS)
    assert auth.tidy_handoffs() == [a]
    assert auth.item(b).state == "new"
    assert HandoffQueue(auth.ws.queue_file).frames_dir(b).exists()


def test_ids_keep_counting_up_after_old_handoffs_are_dropped(auth):
    ids = [auth.handoff(None, f"n{i}", [], None, None, "toy") for i in range(3)]
    _end(auth, ids)
    auth.clock.advance(7 * DAY_MS)
    assert auth.tidy_handoffs() == ids
    nxt = auth.handoff(None, "next", [], None, None, "toy")
    assert nxt == ids[-1] + 1


def test_the_daemon_tidies_handoffs_at_start(tmp_path):
    from datetime import datetime
    from fixtures.workspace import toy_workspace
    from playlikeme.authoring.core import Authoring
    from playlikeme.clock import FakeClock
    from playlikeme.daemon.bus import Bus
    from playlikeme.daemon.host import RunnerHost
    from test_daemon_host import endless_backend
    a = Authoring(toy_workspace(tmp_path), FakeClock(local_start=datetime(2026, 12, 23, 9, 0, 0)))
    q = HandoffQueue(a.ws.queue_file)
    old = q.add(None, "an old one", [], "2026-12-01T09:00:00", scenario="toy")
    q.answer(old, None, None, at="2026-12-01T10:00:00")
    undated = q.add(None, "before lines had a time", [], "2026-12-01T09:00:00", scenario="toy")
    q.answer(undated, None, None)
    host = RunnerHost(a, Bus(), FakeClock, endless_backend)   # its start cleans what earlier sessions left
    host.shutdown()
    assert [h.id for h in q.items()] == [undated]
    assert q.item(undated).dealt_at == "2026-12-23T09:00:00"   # stamped at this start: 7 days from now
