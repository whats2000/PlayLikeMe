# PlayLikeMe - the storage limit for all frames, usage, clear now
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json
import os

from playlikeme.store.frame_budget import CUT_FILE, FrameBudget
from playlikeme.store.frame_settings import write_settings
from playlikeme.store.workspace import Workspace

GB = 1_000_000_000


def _frames(ws: Workspace, rid: str):
    d = ws.runs_dir / rid / "frames"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _file(d, name: str, size: int, mtime: int) -> str:
    p = d / f"{name}.png"
    p.write_bytes(b"\0" * size)
    os.utime(p, (mtime, mtime))
    return name


def _pins(d, pinned=()) -> None:
    (d / "pins.json").write_text(json.dumps({"pinned": list(pinned), "state_recent": {}, "version": 2,
                                             "timed": True}), encoding="utf-8")


def _two_runs(tmp_path):
    ws = Workspace(tmp_path)
    a, b = _frames(ws, "toy-0001"), _frames(ws, "toy-0002")
    _pins(a), _pins(b)
    _file(a, "a1", 100, 1000)   # the oldest
    _file(b, "b1", 100, 2000)
    _file(a, "a2", 100, 3000)
    _file(b, "b2", 100, 4000)
    return ws, a, b


def _left(d) -> set[str]:
    return {p.stem for p in d.glob("*.png")}


def _limit(ws, monkeypatch, n_bytes: int) -> None:
    # the setting is in GB; the tests count bytes
    monkeypatch.setattr("playlikeme.store.frame_budget.GB", 1)
    write_settings(ws, {"limit_gb": n_bytes})


def test_no_limit_deletes_nothing(tmp_path):
    ws, a, b = _two_runs(tmp_path)
    assert FrameBudget(ws).sweep() == 0
    assert _left(a) == {"a1", "a2"} and _left(b) == {"b1", "b2"}


def test_limit_trims_oldest_ordinary_across_runs(tmp_path, monkeypatch):
    ws, a, b = _two_runs(tmp_path)
    _limit(ws, monkeypatch, 399)
    assert FrameBudget(ws).sweep() == 100
    assert _left(a) == {"a2"} and _left(b) == {"b1", "b2"}


def test_protected_frames_are_never_trimmed_even_over_the_limit(tmp_path, monkeypatch):
    ws, a, b = _two_runs(tmp_path)
    _pins(a, ["a1", "a2"])
    (b / "held.json").write_text(json.dumps({"held": ["b1", "b2"]}), encoding="utf-8")
    _limit(ws, monkeypatch, 1)
    budget = FrameBudget(ws)
    assert budget.sweep() == 0
    u = budget.usage()
    assert u.used == 400 and u.protected == u.used


def test_a_cut_run_is_marked(tmp_path, monkeypatch):
    ws, a, b = _two_runs(tmp_path)
    _limit(ws, monkeypatch, 399)
    FrameBudget(ws).sweep()
    assert (a / CUT_FILE).is_file() and not (b / CUT_FILE).exists()
    assert isinstance(json.loads((a / CUT_FILE).read_text(encoding="utf-8"))["at"], int)


def test_usage_counts_protected_inside_used(tmp_path):
    ws, a, b = _two_runs(tmp_path)
    _pins(a, ["a1"])
    u = FrameBudget(ws).usage()
    assert u.used == 400 and u.protected == 100
    assert u.total > 0 and 0 <= u.free <= u.total


def test_clear_deletes_every_ordinary_frame_and_marks_no_cut(tmp_path):
    ws, a, b = _two_runs(tmp_path)
    _pins(a, ["a1"])
    (b / "held.json").write_text(json.dumps({"held": ["b2"]}), encoding="utf-8")
    budget = FrameBudget(ws)
    assert budget.clear() == 200
    assert _left(a) == {"a1"} and _left(b) == {"b2"}
    assert not (a / CUT_FILE).exists() and not (b / CUT_FILE).exists()
    assert budget.usage().used == budget.usage().protected == 200


def test_rate_counts_frames_saved_in_the_last_minute(tmp_path):
    import time
    ws, a, b = _two_runs(tmp_path)
    now = int(time.time())
    for i in range(6):
        _file(a, f"n{i}", 10, now - i)
    assert FrameBudget(ws).usage().rate == 6 / 60


def test_a_changed_window_reaches_finished_runs_on_the_next_sweep(tmp_path):
    ws = Workspace(tmp_path)
    d = _frames(ws, "toy-0001")
    for i, t in enumerate((0, 100_000, 200_000)):
        _file(d, f"w{i}", 10, 1000 + i)
    (d / "pins.json").write_text(json.dumps({"pinned": [], "state_recent": {}, "version": 2, "timed": True,
                                             "window": {"w0": 0, "w1": 100_000, "w2": 200_000}}),
                                 encoding="utf-8")
    budget = FrameBudget(ws)
    budget.sweep()
    assert _left(d) == {"w0", "w1", "w2"}   # 5 minutes hold all three
    write_settings(ws, {"keep_minutes": 2})
    budget.sweep()
    assert _left(d) == {"w1", "w2"}


def test_a_live_run_is_not_finalized_by_the_sweep(tmp_path):
    ws = Workspace(tmp_path)
    d = _frames(ws, "toy-0001")
    for i in range(3):
        _file(d, f"x{i}", 10, 1000 + i)
    (d / "pins.json").write_text(json.dumps({"pinned": [], "state_recent": {}, "version": 2, "timed": True,
                                             "window": {"x0": 0, "x1": 0, "x2": 500_000}}),
                                 encoding="utf-8")
    write_settings(ws, {"keep_minutes": 1})
    FrameBudget(ws, live=lambda: {"toy-0001"}).sweep()
    assert _left(d) == {"x0", "x1", "x2"}   # a finished run would keep only x2
    FrameBudget(ws).sweep()
    assert _left(d) == {"x2"}
