# PlayLikeMe - ordinary frames kept by time from the newest frame, or by count
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json
import os

import numpy as np

from playlikeme.engine.frames import FrameStore, Keep
from playlikeme.frame import Frame

_seed = iter(range(1, 1_000_000))


def _frame(t_ms: int, seed: int | None = None) -> Frame:
    rng = np.random.default_rng(next(_seed) if seed is None else seed)
    return Frame(image=rng.integers(0, 256, (4, 4, 3), dtype=np.uint8), t_ms=t_ms, seq=0)


def put(store: FrameStore, t_ms: int, state: str | None = None, seed: int | None = None) -> str:
    return store.put(_frame(t_ms, seed), state=state)


def _kept(store: FrameStore) -> set[str]:
    return {p.stem for p in store.dir.glob("*.png")}


def test_time_window_keeps_the_last_minutes_from_the_newest_frame(tmp_path):
    store = FrameStore(tmp_path, keep=Keep(by="time", minutes=1))
    a, b, c, d = (put(store, t) for t in (0, 29_000, 61_000, 90_000))
    assert _kept(store) == {c, d}   # older than 90 000 - 60 000 = 30 000: gone


def test_the_edge_of_the_window_stays(tmp_path):
    store = FrameStore(tmp_path, keep=Keep(by="time", minutes=1))
    a = put(store, 0)
    b = put(store, 30_000)
    c = put(store, 90_000)
    assert _kept(store) == {b, c}   # 90 000 - 60 000 = 30 000 is the edge: kept; 0 is older: gone
    assert a not in _kept(store)


def test_a_paused_run_deletes_nothing_however_long(tmp_path):
    store = FrameStore(tmp_path, keep=Keep(by="time", minutes=1))
    ids = [put(store, t) for t in (0, 20_000, 40_000)]
    before = _kept(store)
    os.utime(store.dir / f"{ids[0]}.png", (1, 1))   # the wall clock moves on; no new frame
    assert _kept(store) == before == set(ids)


def test_count_rule_keeps_the_newest_n(tmp_path):
    store = FrameStore(tmp_path, keep=Keep(by="count", count=3))
    ids = [put(store, t * 1000) for t in range(5)]
    assert _kept(store) == set(ids[-3:])


def test_a_repeated_frame_takes_its_latest_time(tmp_path):
    store = FrameStore(tmp_path, keep=Keep(by="time", minutes=1))
    a = put(store, 0, seed=7)
    b = put(store, 30_000)
    assert put(store, 70_000, seed=7) == a
    assert _kept(store) == {a, b}   # a at 70 000; b at 30 000 >= 10 000


def test_pinned_held_and_per_screen_frames_outlive_the_window(tmp_path):
    store = FrameStore(tmp_path, keep=Keep(by="time", minutes=1, per_screen=2))
    flagged = put(store, 0)
    store.flag(flagged, around=0)
    held = put(store, 1_000)
    (tmp_path / "held.json").write_text(json.dumps({"held": [held]}), encoding="utf-8")
    s1, s2, s3 = (put(store, t, state="menu") for t in (2_000, 3_000, 4_000))
    newest = put(store, 200_000)
    assert _kept(store) == {flagged, held, s2, s3, newest}
    assert s1 not in _kept(store)


def test_finalize_keeps_the_window_as_ordinary_not_pinned(tmp_path):
    store = FrameStore(tmp_path, keep=Keep(by="time", minutes=1))
    old = put(store, 0)
    w1, w2 = put(store, 100_000), put(store, 120_000)
    store.finalize()
    saved = json.loads((tmp_path / "pins.json").read_text(encoding="utf-8"))
    assert saved["window"] == {w1: 100_000, w2: 120_000}
    assert not {w1, w2} & set(saved["pinned"])
    assert _kept(store) == {w1, w2} and old not in _kept(store)


def test_a_finished_run_is_finalized_again_with_the_current_window(tmp_path):
    store = FrameStore(tmp_path, keep=Keep(by="time", minutes=5))
    ids = [put(store, t) for t in (0, 100_000, 200_000)]
    store.finalize()
    assert _kept(store) == set(ids)
    again = FrameStore(tmp_path, keep=Keep(by="time", minutes=2))
    again.finalize()
    assert _kept(again) == set(ids[1:])
    assert set(json.loads((tmp_path / "pins.json").read_text(encoding="utf-8"))["window"]) == set(ids[1:])


def test_an_old_run_without_times_keeps_its_newest_50(tmp_path):
    store = FrameStore(tmp_path, keep=Keep(by="count", count=5000))
    ids = [put(store, 0) for _ in range(80)]
    pinned = ids[3]
    (tmp_path / "pins.json").write_text(json.dumps({"pinned": [pinned], "state_recent": {}, "version": 2}),
                                        encoding="utf-8")
    old = FrameStore(tmp_path)   # the default: by time; the frames have no recorded time
    old.adopt_order(ids)
    old.finalize()
    assert _kept(old) == set(ids[-50:]) | {pinned}
