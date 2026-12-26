# PlayLikeMe - which steps still show a frame
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A step shows its own frame, else the nearest earlier step's. A range is kept (True),
cleared (False: its frame existed and was deleted) or never had a frame (None: steps
before the run's first saved frame, or a run with no frames at all)."""
import threading
import time

import numpy as np

from playlikeme.engine.frames import FrameStore, Keep
from playlikeme.engine.ranges import frame_ranges
from playlikeme.frame import Frame
from playlikeme.store.janitor import Janitor


def _frame(seed):
    rng = np.random.default_rng(seed)
    return Frame(image=rng.integers(0, 256, (12, 12, 3), dtype=np.uint8), t_ms=0, seq=seed)


def _of(*frames):
    return [{"frame": f} for f in frames]


def test_a_frameless_step_inherits_the_nearest_earlier_frame_and_the_first_ones_show_none():
    lines = _of(None, None, "a", None, None, "b", None, "c")
    assert frame_ranges(lines, {"a", "b", "c"}) == [[0, 1, None], [2, 7, True]]    # neighbours merge
    assert frame_ranges(lines, {"b", "c"}) == [[0, 1, None], [2, 4, False], [5, 7, True]]
    assert frame_ranges(lines, ()) == [[0, 1, None], [2, 7, False]]    # cleared never reads never-had


def test_a_run_that_never_kept_a_frame_is_never_had_throughout():
    assert frame_ranges(_of(None, None, None), ()) == [[0, 2, None]]
    assert frame_ranges([], ()) == []


def test_a_frame_shared_by_two_steps_clears_both():
    assert frame_ranges(_of("a", None, "b", "a", None), {"b"}) == [[0, 1, False], [2, 2, True], [3, 4, False]]


def test_twenty_thousand_steps_with_few_frames_make_few_ranges():
    lines = _of(*(f"{i:016x}" if i % 61 == 0 else None for i in range(21387)))
    keep = {ln["frame"] for k, ln in enumerate(lines) if ln["frame"] and k % 3660 == 0}
    rs = frame_ranges(lines, keep)
    assert rs[0][0] == 0 and rs[-1][1] == 21386
    assert all(a[1] + 1 == b[0] for a, b in zip(rs, rs[1:]))      # covers every step, no gap
    assert len(rs) <= 2 * len(keep) + 1                           # as many ranges as kept stretches, not steps
    assert all(a[2] != b[2] for a, b in zip(rs, rs[1:]))          # alternating, nothing to merge


def test_the_step_loop_does_not_wait_for_frames_to_be_deleted(tmp_path):
    jan = Janitor()
    store = FrameStore(tmp_path, keep=Keep(by="count", count=1, per_screen=10), janitor=jan)
    release = threading.Event()
    real = store._unlink
    store._unlink = lambda fid: (release.wait(5), real(fid))
    t0 = time.monotonic()
    ids = [store.put(_frame(i)) for i in range(30)]
    assert time.monotonic() - t0 < 1.0                    # unlinks are blocked, the loop is not
    release.set()
    assert jan.drain(10)
    assert [p.stem for p in tmp_path.glob("*.png")] == [ids[-1]]
    jan.close()


def test_a_frame_put_again_while_its_deletion_is_pending_stays(tmp_path):
    jan = Janitor()
    store = FrameStore(tmp_path, keep=Keep(by="count", count=1, per_screen=10), janitor=jan)
    gate = threading.Event()
    jan.submit(gate.wait)                       # holds the worker: nothing is deleted yet
    a = store.put(_frame(1))
    store.put(_frame(2))                        # `a` leaves the window
    store.put(_frame(1))                        # the same picture again
    gate.set()
    assert jan.drain(10)
    assert (tmp_path / f"{a}.png").is_file()
    jan.close()


def test_janitor_runs_jobs_in_order_and_drain_gives_up_on_a_stuck_one():
    jan = Janitor()
    out = []
    for i in range(5):
        jan.submit(lambda i=i: out.append(i))
    assert jan.drain(5) and out == [0, 1, 2, 3, 4]
    block = threading.Event()
    jan.submit(block.wait)
    assert jan.drain(0.1) is False
    block.set()
    jan.close()


def test_run_log_says_which_line_it_wrote(tmp_path):
    from playlikeme.engine.rundb import RunDb

    class R:
        seq, state, fired, refused, status, pause, swapped, decisions = 0, None, (), (), "running", None, False, ()
    log = RunDb(tmp_path / "run.db")
    assert [log.append(R, i, None) for i in range(3)] == [0, 1, 2]
    log.close()
    assert RunDb(tmp_path / "run.db").append(R, 9, None) == 3
