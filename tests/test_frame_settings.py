# PlayLikeMe - frame keeping settings in workspace.json, read by a running store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json
import os

import numpy as np
import pytest

from playlikeme.engine.frames import FrameStore, Keep
from playlikeme.frame import Frame
from playlikeme.store.frame_settings import FrameSettings, read_settings, write_settings
from playlikeme.store.workspace import StoreBroken, Workspace

_seed = iter(range(1, 1_000_000))


def _put(store: FrameStore, t_ms: int) -> str:
    rng = np.random.default_rng(next(_seed))
    return store.put(Frame(image=rng.integers(0, 256, (4, 4, 3), dtype=np.uint8), t_ms=t_ms, seq=0))


def _kept(store: FrameStore) -> set[str]:
    return {p.stem for p in store.dir.glob("*.png")}


def _write(path, data) -> None:
    # a new stamp each write, also within one tick of the file system's clock
    path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
    st = path.stat()
    os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000_000 * next(_seed)))


def test_missing_keys_read_as_defaults(tmp_path):
    (tmp_path / "workspace.json").write_text("{}", encoding="utf-8")
    s = read_settings(tmp_path / "workspace.json")
    assert s == FrameSettings(keep=Keep("time", 5, 300, 20), limit_gb=None, runs_keep=3)
    assert read_settings(tmp_path / "missing.json") == s


def test_values_are_clamped(tmp_path):
    _write(tmp_path / "workspace.json", {"frames_keep_minutes": 999, "frames_per_screen": 1,
                                         "frames_keep_count": 7, "frames_limit_gb": 9999, "runs_keep": 0})
    s = read_settings(tmp_path / "workspace.json")
    assert s.keep.minutes == 120 and s.keep.per_screen == 5 and s.keep.count == 50
    assert s.limit_gb == 500 and s.runs_keep == 1


def test_wrong_types_read_as_defaults(tmp_path):
    _write(tmp_path / "workspace.json", {"frames_keep_by": "hours", "frames_keep_minutes": "ten",
                                         "frames_limit_gb": True, "runs_keep": 2.5})
    s = read_settings(tmp_path / "workspace.json")
    assert s.keep.by == "time" and s.keep.minutes == 5 and s.limit_gb is None and s.runs_keep == 3


def test_other_keys_survive_a_write(tmp_path):
    ws = Workspace(tmp_path)
    ws.save_chrome_port(9555)
    ws.save_launch_choice("toy", {"url": "http://example.test/"})
    s = write_settings(ws, {"keep_by": "count", "keep_count": 120, "limit_gb": 20})
    assert s.keep.by == "count" and s.keep.count == 120 and s.limit_gb == 20
    assert ws.chrome_port == 9555 and ws.launch_choice("toy") == {"url": "http://example.test/"}
    s = write_settings(ws, {"limit_gb": None})
    assert s.limit_gb is None and "frames_limit_gb" not in json.loads((tmp_path / "workspace.json").read_text())


def test_a_write_out_of_range_is_refused(tmp_path):
    ws = Workspace(tmp_path)
    with pytest.raises(ValueError):
        write_settings(ws, {"keep_minutes": 0})
    with pytest.raises(ValueError):
        write_settings(ws, {"keep_by": "hours"})
    with pytest.raises(ValueError):
        write_settings(ws, {"unknown": 1})


def test_runs_keep_reads_through_the_settings(tmp_path):
    ws = Workspace(tmp_path)
    write_settings(ws, {"runs_keep": 7})
    assert ws.runs_keep == 7


def test_a_running_store_takes_a_change_on_its_next_put(tmp_path):
    ws = Workspace(tmp_path)
    write_settings(ws, {"keep_minutes": 5})
    run = ws.new_run("toy")
    ids = [_put(run.frames, t * 1000) for t in range(60)]
    assert _kept(run.frames) == set(ids)
    _write(tmp_path / "workspace.json", {"frames_keep_by": "count", "frames_keep_count": 50})
    ids.append(_put(run.frames, 61_000))
    assert run.frames.keep.by == "count"
    assert _kept(run.frames) == set(ids[-50:])


def test_a_broken_file_keeps_the_last_good_settings(tmp_path):
    ws = Workspace(tmp_path)
    write_settings(ws, {"keep_by": "count", "keep_count": 50})
    run = ws.new_run("toy")
    assert run.frames.keep.by == "count"
    _write(tmp_path / "workspace.json", "{")
    _put(run.frames, 0)
    assert run.frames.keep.by == "count" and run.frames.keep.count == 50
    (tmp_path / "workspace.json").unlink()
    _put(run.frames, 1)
    assert run.frames.keep.count == 50


def test_a_broken_file_is_not_overwritten(tmp_path):
    ws = Workspace(tmp_path)
    (tmp_path / "workspace.json").write_text("[1]", encoding="utf-8")
    with pytest.raises(StoreBroken):
        write_settings(ws, {"keep_minutes": 3})


def test_inbox_keep_days_reads_with_a_default_and_clamps(tmp_path):
    path = tmp_path / "workspace.json"
    assert read_settings(path).inbox_keep_days == 7
    for raw, read in ((3, 3), (0, 1), (-4, 1), (91, 90), (400, 90), ("ten", 7), (2.5, 7), (True, 7), (None, 7)):
        _write(path, {"inbox_keep_days": raw})
        assert read_settings(path).inbox_keep_days == read, raw
    _write(path, "not json")
    assert read_settings(path).inbox_keep_days == 7


def test_inbox_keep_days_writes_in_range_only(tmp_path):
    ws = Workspace(tmp_path)
    s = write_settings(ws, {"inbox_keep_days": 30})
    assert s.inbox_keep_days == 30 and s.as_json()["inbox_keep_days"] == 30
    assert json.loads((tmp_path / "workspace.json").read_text())["inbox_keep_days"] == 30
    for bad in (0, 91, 2.5, "7", True, None):
        with pytest.raises(ValueError):
            write_settings(ws, {"inbox_keep_days": bad})
    assert read_settings(tmp_path / "workspace.json").inbox_keep_days == 30
