# PlayLikeMe - which steps still show a frame, kept as ranges beside the frames
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A step shows its own frame, else the nearest earlier step's. A range is kept (True),
cleared (False: its frame existed and was deleted) or never had a frame (None: steps
before the run's first saved frame, or a run with no frames at all). The retention code records which step ranges still have that frame,
so the panel never derives it over tens of thousands of steps. The index is written
before any file it names is deleted (it errs towards 'cleared')."""
import json
import threading
import time

import numpy as np

from playlikeme.engine.frames import FrameStore
from playlikeme.engine.ranges import FrameRanges, build_ranges
from playlikeme.frame import Frame
from playlikeme.store.janitor import Janitor


def _frame(seed):
    rng = np.random.default_rng(seed)
    return Frame(image=rng.integers(0, 256, (12, 12, 3), dtype=np.uint8), t_ms=0, seq=seed)


def _read(store):
    return json.loads((store.dir / "ranges.json").read_text(encoding="utf-8"))


def test_a_frameless_step_inherits_the_nearest_earlier_frame_and_the_first_ones_show_none():
    r = FrameRanges()
    for i, f in enumerate([None, None, "a", None, None, "b", None, "c"]):
        r.add(i, f)
    assert r.ranges() == [[0, 1, None], [2, 7, True]]    # adjacent kept ranges merge
    r.gone("a")
    assert r.ranges() == [[0, 1, None], [2, 4, False], [5, 7, True]]
    r.gone("c")
    r.gone("b")
    assert r.ranges() == [[0, 1, None], [2, 7, False]]    # cleared never turns into never-had
    assert r.n == 8


def test_a_run_that_never_kept_a_frame_is_never_had_throughout():
    r = FrameRanges()
    for i in range(4):
        r.add(i, None)
    assert r.ranges() == [[0, 3, None]]
    assert FrameRanges().ranges() == []
    assert build_ranges([{"frame": None}] * 3, ()).ranges() == [[0, 2, None]]


def test_a_frame_that_is_already_gone_when_the_index_is_built_reads_cleared_not_never_had():
    lines = [{"frame": None}, {"frame": "a"}, {"frame": None}]
    assert build_ranges(lines, ()).ranges() == [[0, 0, None], [1, 2, False]]


def test_a_frame_shared_by_two_steps_clears_both():
    r = FrameRanges()
    for i, f in enumerate(["a", None, "b", "a", None]):
        r.add(i, f)
    r.gone("a")
    assert r.ranges() == [[0, 1, False], [2, 2, True], [3, 4, False]]


def test_live_append_extends_the_last_range_without_recomputing():
    r = FrameRanges()
    r.add(0, "a")
    for i in range(1, 5000):
        r.add(i, None)
    assert r.ranges() == [[0, 4999, True]]
    assert len(r._segs) == 1
    r.add(5000, "b")
    r.gone("a")
    assert r.ranges() == [[0, 4999, False], [5000, 5000, True]]


def test_twenty_thousand_steps_with_few_frames_make_few_ranges():
    lines = []
    for i in range(21387):
        lines.append({"frame": f"{i:016x}" if i % 61 == 0 else None})
    kept = {ln["frame"] for ln in lines if ln["frame"]}
    keep = {f for k, f in enumerate(sorted(kept)) if k % 60 == 0}    # 351 of 351*... kept
    r = build_ranges(lines, keep)
    rs = r.ranges()
    assert r.n == 21387 and rs[0][0] == 0 and rs[-1][1] == 21386
    assert all(a[1] + 1 == b[0] for a, b in zip(rs, rs[1:]))      # covers every step, no gap
    assert len(rs) <= 2 * len(keep) + 1                           # as many ranges as kept stretches, not steps
    assert all(a[2] != b[2] for a, b in zip(rs, rs[1:]))          # alternating, nothing to merge


def test_build_from_a_log_and_the_files_that_exist():
    lines = [{"frame": None}, {"frame": "a"}, {"frame": None}, {"frame": "b"}, {"frame": None}]
    assert build_ranges(lines, {"b"}).ranges() == [[0, 0, None], [1, 2, False], [3, 4, True]]
    assert build_ranges([], set()).ranges() == []


def test_the_store_records_what_the_rolling_window_deletes(tmp_path):
    store = FrameStore(tmp_path, keep_recent=2)
    for i in range(6):
        store.step(i * 2, store.put(_frame(i)))
        store.step(i * 2 + 1, None)
    assert _read(store)["ranges"] == [[0, 7, False], [8, 11, True]]
    assert len(list(tmp_path.glob("*.png"))) == 2


def test_finalize_marks_everything_it_deletes(tmp_path):
    store = FrameStore(tmp_path, keep_recent=0)
    ids = []
    for i in range(4):
        ids.append(store.put(_frame(i), "s" if i == 3 else None))
        store.step(i, ids[-1])
    store.finalize()
    assert _read(store)["ranges"] == [[0, 2, False], [3, 3, True]]
    assert [p.stem for p in tmp_path.glob("*.png")] == [ids[3]]


def test_the_index_is_written_before_a_file_is_deleted_and_the_step_loop_is_not_delayed(tmp_path):
    jan = Janitor()
    store = FrameStore(tmp_path, keep_recent=1, janitor=jan)
    release = threading.Event()
    seen = []
    real = store._unlink

    def slow(fid):
        r = _read(store)["ranges"]
        step = fid_step[fid]
        seen.append(any(a <= step <= b and not kept for a, b, kept in r))   # already cleared in the file
        release.wait(5)
        real(fid)

    store._unlink = slow
    fid_step = {}
    t0 = time.monotonic()
    for i in range(30):
        fid = store.put(_frame(i))
        fid_step[fid] = i
        store.step(i, fid)
    loop_s = time.monotonic() - t0
    assert loop_s < 1.0                                   # unlinks are blocked, the loop is not
    assert not release.is_set()
    release.set()
    assert jan.drain(10)
    assert seen and all(seen)
    assert [p.stem for p in tmp_path.glob("*.png")] == [fid for fid, i in fid_step.items() if i == 29]
    assert _read(store)["ranges"] == [[0, 28, False], [29, 29, True]]
    jan.close()


def test_appends_and_trims_from_two_threads_leave_a_consistent_index(tmp_path):
    jan = Janitor()
    store = FrameStore(tmp_path, keep_recent=3, janitor=jan)
    lines = []

    def loop():
        for i in range(400):
            fid = store.put(_frame(i)) if i % 3 == 0 else None
            lines.append({"frame": fid})
            store.step(i, fid)

    t = threading.Thread(target=loop)
    t.start()
    while t.is_alive():                       # the janitor trims while the loop appends
        time.sleep(0.001)
    t.join()
    assert jan.drain(10)
    on_disk = {p.stem for p in tmp_path.glob("*.png")}
    assert _read(store)["ranges"] == build_ranges(lines, on_disk).ranges()
    jan.close()


def test_a_frame_put_again_while_its_deletion_is_pending_stays(tmp_path):
    jan = Janitor()
    store = FrameStore(tmp_path, keep_recent=1, janitor=jan)
    gate = threading.Event()
    jan.submit(gate.wait)                       # holds the worker: nothing is deleted yet
    a = store.put(_frame(1)); store.step(0, a)
    store.put(_frame(2)); store.step(1, store._order[-1])    # `a` leaves the window
    store.put(_frame(1)); store.step(2, a)                   # the same picture again
    gate.set()
    assert jan.drain(10)
    assert (tmp_path / f"{a}.png").is_file()
    assert _read(store)["ranges"][-1] == [2, 2, True]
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
    from playlikeme.engine.runlog import RunLog

    class R:
        seq, state, fired, refused, status, pause, swapped, decisions = 0, None, (), (), "running", None, False, ()
    log = RunLog(tmp_path / "log.jsonl")
    assert [log.append(R, i, None) for i in range(3)] == [0, 1, 2]
    log.close()
    assert RunLog(tmp_path / "log.jsonl").append(R, 9, None) == 3
