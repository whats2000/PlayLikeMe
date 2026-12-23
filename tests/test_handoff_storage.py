# PlayLikeMe - a handoff keeps its own copies of the frames it names, and its own cleanup
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs are kept by count alone (the newest few of a scenario). A handoff that names a frame of
a run copies that frame into its own storage when it is sent, so the agent can still read it
after the run is deleted. Items clean up after themselves: every waiting one stays, and the rest
fill up to HANDOFFS_KEEP items in all, each going with its files and entries. A withdrawn one keeps
its files until then (restore and rewrite need them)."""
import shutil

from fixtures.toy import BUTTONS
from playlikeme.mcp import tools
from playlikeme.store.handoffs import HANDOFFS_KEEP, HandoffQueue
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


def _end(q, ids):
    for i in ids:
        q.answer(i, None, None)


def test_withdrawing_a_handoff_keeps_its_files(auth):
    hid = auth.handoff(None, f"see run/{RID}/{FID}", [], _marks(), PROMPT, "toy", pictures={1: _pic(4, 4)})
    q = HandoffQueue(auth.ws.queue_file)
    assert any(q.frames_dir(hid).glob("*.png")) and q.pic_dir(hid).is_dir()
    auth.withdraw_handoff(hid)
    assert any(q.frames_dir(hid).glob("*.png")) and q.pic_dir(hid).is_dir()


def test_only_the_newest_handoffs_keep_their_files_and_entries(auth):
    ids = [auth.handoff(None, f"see run/{RID}/{FID} #{i}", [], None, None, "toy") for i in range(HANDOFFS_KEEP + 3)]
    q = HandoffQueue(auth.ws.queue_file)
    _end(q, ids)   # the agent has dealt with them all
    auth.tidy_handoffs()
    kept = [h.id for h in q.items()]
    assert sorted(kept) == ids[-HANDOFFS_KEEP:]
    assert not q.frames_dir(ids[0]).exists() and q.frames_dir(ids[-1]).exists()
    assert sum(1 for _ in q.path.open(encoding="utf-8")) < 2 * HANDOFFS_KEEP + 5   # the file shrank too (an add and an answer each)


def test_a_waiting_handoff_is_never_dropped(auth):
    ids = [auth.handoff(None, f"see run/{RID}/{FID} #{i}", [], None, None, "toy") for i in range(HANDOFFS_KEEP + 3)]
    q = HandoffQueue(auth.ws.queue_file)
    q.mark_seen(ids[:1])   # read, so still waiting
    _end(q, ids[1:])       # only the oldest still waits
    dropped = auth.tidy_handoffs()
    assert dropped == ids[1:4]   # 20 in all, the waiting one counted
    assert [h.id for h in q.items()] == sorted(ids[:1] + ids[4:], reverse=True)
    assert q.frames_dir(ids[0]).exists() and not q.frames_dir(ids[1]).exists()
    # once the agent deals with it, it is the oldest of the rest: the next one sent pushes it out
    _end(q, ids[:1])
    assert auth.tidy_handoffs() == []
    _end(q, [auth.handoff(None, "one more", [], None, None, "toy")])
    assert auth.tidy_handoffs() == [ids[0]]


def test_unread_handoffs_are_kept_beyond_the_newest_twenty(auth):
    ids = [auth.handoff(None, f"n{i}", [], None, None, "toy") for i in range(HANDOFFS_KEEP * 2)]
    assert auth.tidy_handoffs() == []   # nothing was read: nothing goes
    assert len(HandoffQueue(auth.ws.queue_file).items()) == len(ids)


def test_a_withdrawn_handoff_goes_even_unread(auth):
    ids = [auth.handoff(None, f"n{i}", [], None, None, "toy") for i in range(HANDOFFS_KEEP + 1)]
    q = HandoffQueue(auth.ws.queue_file)
    _end(q, ids[1:])
    auth.withdraw_handoff(ids[0])
    assert auth.tidy_handoffs() == [ids[0]]


def test_ids_keep_counting_up_after_old_handoffs_are_dropped(auth):
    ids = [auth.handoff(None, f"n{i}", [], None, None, "toy") for i in range(HANDOFFS_KEEP + 2)]
    _end(HandoffQueue(auth.ws.queue_file), ids)
    auth.tidy_handoffs()
    nxt = auth.handoff(None, "next", [], None, None, "toy")
    assert nxt == ids[-1] + 1


def test_the_daemon_tidies_handoffs_when_it_cleans_up(tmp_path):
    from fixtures.workspace import toy_workspace
    from playlikeme.authoring.core import Authoring
    from playlikeme.clock import FakeClock
    from playlikeme.daemon.bus import Bus
    from playlikeme.daemon.host import RunnerHost
    from test_daemon_host import endless_backend
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ids = [a.handoff(None, f"n{i}", [], None, None, "toy") for i in range(HANDOFFS_KEEP + 2)]
    _end(HandoffQueue(a.ws.queue_file), ids)
    host = RunnerHost(a, Bus(), FakeClock, endless_backend)   # its start cleans what earlier sessions left
    host.shutdown()
    assert len(HandoffQueue(a.ws.queue_file).items()) == HANDOFFS_KEEP
