# PlayLikeMe - frame retention tests: rolling window, pinned anomalies, run end
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json

import numpy as np

from playlikeme.engine.frames import FrameStore
from playlikeme.frame import Frame


def _frame(seed: int) -> Frame:
    rng = np.random.default_rng(seed)
    return Frame(image=rng.integers(0, 256, (16, 16, 3), dtype=np.uint8), t_ms=0, seq=seed)


def _kept(store: FrameStore) -> set[str]:
    return {p.stem for p in store.dir.glob("*.png")}


def test_ordinary_frames_form_a_rolling_window(tmp_path):
    store = FrameStore(tmp_path, keep_recent=5)
    ids = [store.put(_frame(i)) for i in range(20)]
    assert _kept(store) == set(ids[-5:])


def test_anomaly_pins_ten_before_itself_and_ten_after(tmp_path):
    store = FrameStore(tmp_path, keep_recent=12)
    ids = [store.put(_frame(i)) for i in range(25)]
    store.flag(ids[-1])                       # the anomaly step's own frame is ids[24]
    ids += [store.put(_frame(i)) for i in range(25, 60)]
    kept = _kept(store)
    assert set(ids[14:35]) <= kept            # 10 before, itself, 10 after
    assert kept == set(ids[14:35]) | set(ids[-12:])
    assert store.get(ids[0]) is None


def test_anomaly_without_a_frame_pins_the_ten_before_and_after(tmp_path):
    store = FrameStore(tmp_path, keep_recent=10)
    ids = [store.put(_frame(i)) for i in range(5)]
    store.flag(None)
    assert set(ids[-5:]) <= _kept(store)      # fewer than ten exist: all of them
    ids += [store.put(_frame(i)) for i in range(5, 30)]
    assert set(ids[5:15]) <= _kept(store) and ids[15] not in _kept(store)


def test_latest_ten_frames_of_each_state_survive_the_window(tmp_path):
    store = FrameStore(tmp_path, keep_recent=3)
    menu = [store.put(_frame(i), state="menu") for i in range(14)]
    other = store.put(_frame(100), state="list")
    for i in range(200, 220):
        store.put(_frame(i))
    kept = _kept(store)
    assert set(menu[-10:]) <= kept and not set(menu[:4]) & kept and other in kept


def test_finalize_keeps_pinned_and_latest_ten_per_state(tmp_path):
    store = FrameStore(tmp_path, keep_recent=50)
    ids = [store.put(_frame(i), state="a" if i < 20 else "b") for i in range(40)]
    store.flag(ids[5])
    store.finalize()
    assert _kept(store) == set(ids[0:6]) | set(ids[10:20]) | set(ids[30:40])


def test_pins_survive_a_restart(tmp_path):
    store = FrameStore(tmp_path, keep_recent=50)
    ids = [store.put(_frame(i), state="s") for i in range(15)]
    store.flag(ids[12])
    assert not list(tmp_path.glob("*.tmp"))
    saved = json.loads((tmp_path / "pins.json").read_text(encoding="utf-8"))
    assert set(saved["pinned"]) == set(ids[2:13]) and saved["state_recent"] == {"s": ids[5:15]}
    again = FrameStore(tmp_path, keep_recent=50)
    assert again.pinned == set(ids[2:13]) and again.state_recent == {"s": ids[5:15]}
    again.finalize()
    assert _kept(again) == set(ids[2:15])


def test_a_damaged_pins_file_is_ignored(tmp_path):
    (tmp_path / "pins.json").write_text("{not json", encoding="utf-8")
    store = FrameStore(tmp_path)
    store.put(_frame(1))
    assert store.pinned == set()


def test_finalize_takes_extra_pins_and_states_for_runs_without_a_record(tmp_path):
    store = FrameStore(tmp_path)
    ids = [store.put(_frame(i)) for i in range(6)]
    (tmp_path / "pins.json").unlink(missing_ok=True)
    old = FrameStore(tmp_path)
    old.finalize(state_recent={"menu": [ids[1]]}, pinned={ids[4]})
    assert _kept(old) == {ids[1], ids[4]}


def test_byte_budget_remains_a_backstop_for_pins(tmp_path):
    probe = FrameStore(tmp_path / "probe")
    size = probe.path(probe.put(_frame(0))).stat().st_size
    store = FrameStore(tmp_path / "s", max_bytes=4 * size, keep_recent=2)
    for i in range(30):
        fid = store.put(_frame(i))
        store.flag(fid)
    total = sum(p.stat().st_size for p in (tmp_path / "s").glob("*.png"))
    assert total <= 4 * size * 1.1 + 2 * size


def test_flag_since_a_mark_pins_the_streak_from_its_start(tmp_path):
    store = FrameStore(tmp_path, keep_recent=50)
    ids = [store.put(_frame(i)) for i in range(30)]
    token = store.mark()
    ids += [store.put(_frame(i)) for i in range(30, 45)]
    store.flag(ids[-1], since=token)
    assert set(ids[20:45]) == store.pinned      # ten before the streak, and the streak itself


def test_the_record_carries_a_rule_version(tmp_path):
    from playlikeme.engine.frames import RULE_VERSION
    store = FrameStore(tmp_path)
    store.flag(store.put(_frame(1)))
    assert json.loads((tmp_path / "pins.json").read_text(encoding="utf-8"))["version"] == RULE_VERSION
    assert FrameStore(tmp_path).version == RULE_VERSION
    (tmp_path / "pins.json").write_text('{"pinned": [], "state_recent": {}}', encoding="utf-8")
    assert FrameStore(tmp_path).version < RULE_VERSION


def test_a_warning_with_around_zero_pins_only_its_own_frame(tmp_path):
    store = FrameStore(tmp_path, keep_recent=50)
    ids = [store.put(_frame(i)) for i in range(25)]
    store.keep_recent = 3
    store.flag(ids[-1], around=0)
    ids += [store.put(_frame(i)) for i in range(25, 50)]
    assert _kept(store) == {ids[24]} | set(ids[-3:])


def test_around_sets_the_count_before_and_after(tmp_path):
    store = FrameStore(tmp_path, keep_recent=50)
    ids = [store.put(_frame(i)) for i in range(25)]
    store.keep_recent = 3
    store.flag(ids[-1], around=3)
    ids += [store.put(_frame(i)) for i in range(25, 50)]
    assert _kept(store) == set(ids[21:28]) | set(ids[-3:])


def test_a_later_flag_cannot_shorten_pending_after_pins(tmp_path):
    store = FrameStore(tmp_path, keep_recent=50)
    ids = [store.put(_frame(i)) for i in range(25)]
    store.keep_recent = 3
    store.flag(ids[-1])                        # ten after, still pending
    ids.append(store.put(_frame(25)))
    store.flag(ids[-1], around=0)              # a warning meanwhile: keeps the longer wait
    ids += [store.put(_frame(i)) for i in range(26, 50)]
    assert set(ids[25:35]) <= _kept(store) and ids[35] not in _kept(store)


def test_a_longer_later_flag_extends_pending_after_pins(tmp_path):
    store = FrameStore(tmp_path, keep_recent=50)
    ids = [store.put(_frame(i)) for i in range(25)]
    store.keep_recent = 3
    store.flag(ids[-1], around=1)
    store.flag(ids[-1], around=4)
    ids += [store.put(_frame(i)) for i in range(25, 50)]
    assert set(ids[25:29]) <= _kept(store) and ids[29] not in _kept(store)
