# PlayLikeMe - frame store tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from pathlib import Path

import numpy as np

from playlikeme.engine.frames import FrameStore, Keep
from playlikeme.frame import Frame


def _frame(seed: int, size: int = 32) -> Frame:
    rng = np.random.default_rng(seed)
    img = rng.integers(0, 256, (size, size, 3), dtype=np.uint8)
    return Frame(image=img, t_ms=0, seq=seed)


def test_put_returns_stable_id(tmp_path):
    store = FrameStore(tmp_path)
    a = store.put(_frame(1))
    b = store.put(_frame(1))
    assert a == b and len(a) == 16
    assert store.put(_frame(2)) != a
    assert len(list(tmp_path.glob("*.png"))) == 2


def test_get_round_trips(tmp_path):
    store = FrameStore(tmp_path)
    f = _frame(3)
    fid = store.put(f)
    assert store.path(fid).is_file()
    assert np.array_equal(store.get(fid), f.image)


def test_prune_keeps_recent_frames(tmp_path):
    one = FrameStore(tmp_path / "probe")
    size = one.path(one.put(_frame(0))).stat().st_size
    store = FrameStore(tmp_path / "s", max_bytes=3 * size, keep=Keep(by="count", count=2, per_screen=10))
    ids = [store.put(_frame(i)) for i in range(10)]
    assert all(store.get(i) is not None for i in ids[-2:])
    assert store.get(ids[0]) is None
    total = sum(p.stat().st_size for p in (tmp_path / "s").glob("*.png"))
    assert total <= 3 * size * 1.1


def test_missing_id_is_none(tmp_path):
    store = FrameStore(tmp_path)
    assert store.path("deadbeefdeadbeef") is None
    assert store.get("deadbeefdeadbeef") is None


def test_protected_frames_survive_a_tiny_budget(tmp_path):
    probe = FrameStore(tmp_path / "probe")
    size = probe.path(probe.put(_frame(0))).stat().st_size
    store = FrameStore(tmp_path / "s", max_bytes=size, keep=Keep(by="count", count=3, per_screen=10))
    ids = [store.put(_frame(i)) for i in range(1, 7)]
    assert all(store.get(i) is not None for i in ids[-3:])
    assert all(store.get(i) is None for i in ids[:3])
    total = sum(p.stat().st_size for p in (tmp_path / "s").glob("*.png"))
    assert total > size


def test_untracked_files_are_pruned_first(tmp_path):
    d = tmp_path / "s"
    d.mkdir()
    stray = d / "0123456789abcdef.png"
    stray.write_bytes(b"x" * 100_000)
    store = FrameStore(d, max_bytes=50_000, keep=Keep(by="count", count=2, per_screen=10))
    store._order.clear()  # simulate a file this store never tracked
    store.put(_frame(1))
    assert not stray.exists()


def test_a_put_does_not_list_the_folder(tmp_path, monkeypatch):
    """A run of days keeps thousands of frames: the folder is read once, when the store opens."""
    store = FrameStore(tmp_path / "s", keep=Keep(by="count", count=2, per_screen=10))
    listed = []
    real = Path.glob
    monkeypatch.setattr(Path, "glob", lambda self, p: listed.append(p) or real(self, p))
    for i in range(5):
        store.put(_frame(i))
    assert listed == []
    monkeypatch.undo()
    assert len(list((tmp_path / "s").glob("*.png"))) == 2
