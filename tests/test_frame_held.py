# PlayLikeMe - frames an unsent draft references are kept as a warning's are
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import numpy as np

from fixtures.runs import write_run
from playlikeme.engine.frames import FrameStore, Keep
from playlikeme.frame import Frame
from playlikeme.store.workspace import Workspace


def _frame(seed: int) -> Frame:
    rng = np.random.default_rng(seed)
    return Frame(image=rng.integers(0, 256, (16, 16, 3), dtype=np.uint8), t_ms=0, seq=seed)


def _kept(store: FrameStore) -> set[str]:
    return {p.stem for p in store.dir.glob("*.png")}


def _ref(rid: str, fid: str) -> str:
    return f"run/{rid}/{fid}"


def test_a_held_frame_outlives_the_rolling_window_of_the_run_that_keeps_going(tmp_path):
    ws = Workspace(tmp_path)
    run = ws.new_run("toy", keep=Keep(by="count", count=5, per_screen=10))
    ids = [run.frames.put(_frame(i)) for i in range(5)]
    # the author marks ids[0] while the run goes on: the daemon is told, not the run's own store
    assert ws.hold_frames([_ref(run.id, ids[0])]) == 1
    ids += [run.frames.put(_frame(i)) for i in range(5, 40)]
    kept = _kept(run.frames)
    assert ids[0] in kept and ids[1] not in kept
    assert kept == {ids[0]} | set(ids[-5:])


def test_a_held_frame_outlives_the_end_of_its_run(tmp_path):
    ws = Workspace(tmp_path)
    run = ws.new_run("toy", keep=Keep(by="count", count=3, per_screen=10))
    ids = [run.frames.put(_frame(i)) for i in range(3)]
    ws.hold_frames([_ref(run.id, ids[0])])
    ids += [run.frames.put(_frame(i)) for i in range(3, 20)]
    run.frames.finalize()
    assert ids[0] in _kept(run.frames)


def test_the_byte_budget_never_deletes_a_held_frame(tmp_path):
    probe = FrameStore(tmp_path / "probe")
    size = probe.path(probe.put(_frame(0))).stat().st_size
    ws = Workspace(tmp_path / "ws")
    run = ws.new_run("toy", max_bytes=4 * size, keep=Keep(by="count", count=50, per_screen=10))
    first = run.frames.put(_frame(1))
    ws.hold_frames([_ref(run.id, first)])
    for i in range(2, 30):
        run.frames.put(_frame(i))
    assert first in _kept(run.frames)


def test_a_held_frame_outlives_the_cleanup_of_an_older_run_read_from_its_log(tmp_path):
    ws = Workspace(tmp_path)
    run = ws.new_run("toy")
    store = run.frames
    run.log.close()
    ids = [store.put(_frame(i)) for i in range(80)]
    write_run(run.dir, ({"t_ms": i, "seq": i, "state": "a", "fired": [], "refused": [],
                         "status": "running", "pause": None, "frame": fid}
                        for i, fid in enumerate(ids)))
    # a run from before pins were recorded: its cleanup reads what to keep from the log
    store.pinned.clear()
    (run.dir / "frames" / "pins.json").unlink(missing_ok=True)
    ws.hold_frames([_ref(run.id, ids[0])])
    ws.finish_runs("toy")
    kept = _kept(FrameStore(run.dir / "frames"))
    assert ids[0] in kept and ids[1] not in kept   # the newest 50 stay anyway; ids[1] is older


def test_holding_again_adds_to_what_is_held_and_survives_a_restart(tmp_path):
    ws = Workspace(tmp_path)
    run = ws.new_run("toy", keep=Keep(by="count", count=2, per_screen=10))
    a, b = run.frames.put(_frame(1)), run.frames.put(_frame(2))
    ws.hold_frames([_ref(run.id, a)])
    ws.hold_frames([_ref(run.id, b), _ref(run.id, a)])
    again = FrameStore(run.dir / "frames", keep=Keep(by="count", count=2, per_screen=10))
    for i in range(3, 20):
        again.put(_frame(i))
    assert {a, b} <= _kept(again)


def test_only_frames_of_kept_runs_are_held(tmp_path):
    ws = Workspace(tmp_path)
    run = ws.new_run("toy")
    fid = run.frames.put(_frame(1))
    refs = [
        _ref(run.id, fid),
        _ref(run.id, "0" * 16),            # no such frame (already cleared)
        _ref("toy-0099", fid),             # no such run
        "incident/x/1",                    # not a run frame
        "../../etc",                       # not a ref at all
    ]
    assert ws.hold_frames(refs) == 1
