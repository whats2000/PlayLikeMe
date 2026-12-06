# PlayLikeMe - tests for geometry, image I/O and the replay backend
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import numpy as np

from playlikeme.backends.replay import ReplayBackend
from playlikeme.clock import FakeClock
from playlikeme.geometry import Point, Rect
from playlikeme.imageio import read_image, write_image


def img(v):
    return np.full((20, 30, 3), v, np.uint8)


def test_replay_frames_advance_then_freeze():
    clock = FakeClock()
    b = ReplayBackend([img(1), img(2)], clock, interval_ms=100)
    f0, f1, f2 = b.capture(), b.capture(), b.capture()
    assert (f0.seq, f1.seq, f2.seq) == (0, 1, 1)
    assert (f0.t_ms, f1.t_ms, f2.t_ms) == (100, 200, 300)
    assert f1.size == (30, 20)


def test_replay_records_inputs():
    b = ReplayBackend([img(1)], FakeClock())
    b.click(Point(5, 6))
    assert b.inputs == [("click", (Point(5, 6), "left"))]


def test_image_roundtrip_non_ascii_path(tmp_path):
    p = tmp_path / "使用者" / "テスト.png"
    write_image(p, img(7))
    assert (read_image(p) == img(7)).all()


def test_read_missing_image_raises(tmp_path):
    import pytest
    with pytest.raises(FileNotFoundError):
        read_image(tmp_path / "nope.png")


def test_rect_inside_and_center():
    assert Rect(0, 0, 10, 10).inside(10, 10)
    assert not Rect(5, 5, 10, 10).inside(10, 10)
    assert not Rect(-1, 0, 5, 5).inside(10, 10)
    assert Rect(0, 0, 10, 20).center() == Point(5, 10)
    assert Rect(0, 0, 10, 10).contains(Point(9, 9))
    assert not Rect(0, 0, 10, 10).contains(Point(10, 0))
