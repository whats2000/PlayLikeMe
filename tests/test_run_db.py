# PlayLikeMe - tests for a run's database
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json

import pytest

from playlikeme.engine import rundb
from playlikeme.engine.decisions import EventRecord
from playlikeme.engine.incident import IncidentKind, Pause
from playlikeme.engine.rundb import BLOCK, RunDb, RunReader, convert
from playlikeme.engine.runlog import RunLog
from playlikeme.engine.runner import RunStatus, StepReport

H = 3600_000
WALL = 1_800_000_000_000


class Wall:
    """Wall-clock ms that follow the engine time of the step being written."""
    now = WALL

    def __call__(self):
        return self.now


RULE = EventRecord("e", "screen", "blocked", 0, [])


def rep(seq, state="list", **kw):
    return StepReport(seq, state, **kw)


def pause():
    return Pause(IncidentKind.UNKNOWN_STATE, "pause.unknown_state", {})


def write(path, reports, step_ms=1000, **kw):
    wall = Wall()
    db = RunDb(path, wall=wall, **kw)
    for i, r in enumerate(reports):
        wall.now = WALL + i * step_ms
        r.decisions = r.decisions or [RULE]
        db.append(r, i * step_ms, r.frame, {"n": 1.0}, "v1", "live")
    return db


def test_what_is_appended_is_read_back_as_the_log_had_it(tmp_path):
    reports = [rep(0), rep(1, fired=["a"], acts=[{"event": "a", "kind": "click", "at": [1, 2]}]),
               rep(2, None, refused=[("b", "why")]), rep(3, swapped=True)]
    write(tmp_path / "run.db", reports).close()
    old = RunLog(tmp_path / "log.jsonl")
    for i, r in enumerate(reports):
        old.append(r, i * 1000, None, {"n": 1.0}, "v1", "live")
    old.close()
    with RunReader(tmp_path / "run.db") as r:
        got = list(r.lines(full=True))
    for ln in got:
        ln.pop("wall_ms"), ln.pop("idx")
    assert got == list(RunLog.read(tmp_path / "log.jsonl"))


def test_the_count_goes_on_after_a_reopen(tmp_path):
    p = tmp_path / "run.db"
    write(p, [rep(0), rep(1)]).close()
    db = RunDb(p)
    assert db.count == 2 and db.append(rep(2), 5000, None) == 2
    db.close()


def test_a_reader_sees_each_step_while_the_run_writes(tmp_path):
    db = write(tmp_path / "run.db", [rep(0)])
    with RunReader(tmp_path / "run.db") as r:
        assert r.count() == 1
        db.append(rep(1), 1000, None)
        assert r.count() == 2
    db.close()


def test_one_step_has_its_values_whether_its_block_is_full_or_not(tmp_path):
    db = write(tmp_path / "run.db", [rep(i) for i in range(BLOCK + 5)])
    with RunReader(tmp_path / "run.db") as r:
        for seq in (0, BLOCK - 1, BLOCK, BLOCK + 4):
            assert r.find(seq)["seq"] == seq and r.find(seq)["decisions"][0]["event_id"] == "e"
        assert r.find(9999) is None
    db.close()


def test_a_stretch_is_asked_for_by_place_time_or_step(tmp_path):
    write(tmp_path / "run.db", [rep(i * 2) for i in range(1000)]).close()
    with RunReader(tmp_path / "run.db") as r:
        assert [ln["idx"] for ln in r.lines(first=10, last=12)] == [10, 11, 12]
        assert len(list(r.lines(limit=500))) == 500
        assert r.at_wall(WALL + 10_000) == 10
        assert r.at_seq(20) == 10
        assert [ln["idx"] for ln in r.newest(3)] == [997, 998, 999]


def test_events_say_what_went_wrong_and_whether_the_run_went_on(tmp_path):
    db = write(tmp_path / "run.db", [
        rep(0), rep(1, refused=[("b", "why")]), rep(2, None), rep(3, None),
        rep(4, None, status=RunStatus.PAUSED, pause=pause())])
    with RunReader(tmp_path / "run.db") as r:
        ev = r.events()
        assert [(e["seq"], e["kind"], e["level"]) for e in ev] == [
            (1, "refuse", "warn"), (2, "unknown", "warn"), (4, "pause", "error")]
        assert ev[-1]["back"] is None and ev[-1]["near"] == "list"      # the last screen it knew
        db.append(rep(5), 9000, None)
        assert r.events(level="error")[0]["back"] == 5                  # the step it went on with
    db.close()


def test_waiting_for_the_next_screen_is_no_warning(tmp_path):
    write(tmp_path / "run.db", [rep(0), rep(1, None, status=RunStatus.EXPECTING), rep(2, "menu")]).close()
    with RunReader(tmp_path / "run.db") as r:
        assert r.events() == []


def test_totals_and_hours_need_no_step(tmp_path):
    act = {"event": "a", "kind": "click", "at": [1, 2]}
    reports = [rep(i, "list" if i % 2 else "menu", acts=[act] if i % 10 == 0 else []) for i in range(120)]
    write(tmp_path / "run.db", reports, step_ms=60_000).close()
    with RunReader(tmp_path / "run.db") as r:
        t = r.totals()
        assert t["steps"] == 120 and t["acts"] == 12
        assert t["dwell_ms"] == {"menu": 60 * 60_000, "list": 59 * 60_000}
        hours = r.overview(H)
        assert sum(h["steps"] for h in hours) == 120 and sum(h["acts"] for h in hours) == 12
        assert 2 <= len(hours) <= 3 and all(h["t"] % H == 0 for h in hours)


def test_bars_of_hours_begin_at_the_readers_midnight(tmp_path):
    n = 4 * 24
    write(tmp_path / "run.db", [rep(i) for i in range(n)], step_ms=H).close()
    with RunReader(tmp_path / "run.db") as r:
        for zone in (8, -5, 5.5):                                # hours east of UTC
            midnight = WALL // (24 * H) * 24 * H - round(zone * H)
            for size in (3 * H, 12 * H, 24 * H):
                bars = r.overview(size, midnight=midnight)
                assert all((b["t"] - midnight) % size == 0 for b in bars)
                assert sum(b["steps"] for b in bars) == n
                first = bars[0]["t"]
                assert first <= WALL < first + size


def test_old_quiet_steps_go_and_what_matters_stays(tmp_path):
    n = BLOCK * 8
    err, warn, click = BLOCK + 20, BLOCK * 3 + 20, BLOCK * 5 + 3
    reports = [rep(i) for i in range(n)]
    reports[err] = rep(err, None, status=RunStatus.PAUSED, pause=pause())
    reports[warn] = rep(warn, refused=[("b", "why")])
    reports[click] = rep(click, fired=["a"])
    db = write(tmp_path / "run.db", reports, step_ms=60_000, full_ms=BLOCK * 60_000)
    while db.thin():
        pass
    with RunReader(tmp_path / "run.db") as r:
        kept = {ln["idx"] for ln in r.lines()}
        assert {0, err, warn, click} <= kept
        assert set(range(err - 5, err + 6)) <= kept              # five minutes either side
        assert set(range(warn - 10, warn + 11)) <= kept          # ten steps either side
        assert click - 1 not in kept and err + 20 not in kept
        assert set(range(n - BLOCK, n)) <= kept                  # the newest are whole
        assert r.find(err - 3)["decisions"] and r.find(warn + 10)["decisions"]
        assert r.find(click)["decisions"] == [] and r.find(click)["fired"] == ["a"]
        assert r.totals()["steps"] == n                          # still counted
        assert sum(h["steps"] for h in r.overview(H)) == n
    db.close()


def test_what_surrounds_errors_outlives_what_surrounds_warnings(tmp_path):
    n = BLOCK * 6
    reports = [rep(i) for i in range(n)]
    warn = BLOCK + 60
    reports[20] = rep(20, None, status=RunStatus.PAUSED, pause=pause())
    reports[warn] = rep(warn, refused=[("b", "why")])

    def left(name, budget):
        db = write(tmp_path / name, reports, step_ms=60_000, full_ms=BLOCK * 60_000, around_bytes=budget)
        while db.thin():
            pass
        size = db.around_bytes()
        db.close()
        with RunReader(tmp_path / name) as r:
            assert r.find(warn)["refused"] == [["b", "why"]]     # the warning itself stays
            return size, bool(r.find(18)["decisions"]), bool(r.find(warn - 2)["decisions"])
    size, *kept = left("roomy.db", 10**9)
    assert kept == [True, True]
    assert left("tight.db", size - 1)[1:] == (True, False)
    assert left("none.db", 1)[1:] == (False, False)


def test_a_run_that_is_young_is_not_thinned(tmp_path):
    db = write(tmp_path / "run.db", [rep(i) for i in range(BLOCK * 3)])
    assert db.thin() is False
    db.close()


def test_an_old_log_is_converted_beside_itself(tmp_path):
    log = RunLog(tmp_path / "log.jsonl")
    for i in range(BLOCK + 10):
        log.append(rep(i), i * 1000, None, {"n": 1.0}, "v1", "live")
    log.close()
    with (tmp_path / "log.jsonl").open("a") as f:
        f.write('{"partial"')
    p = convert(tmp_path)
    assert p == tmp_path / "run.db" and (tmp_path / "log.jsonl").is_file()
    with RunReader(p) as r:
        assert r.count() == BLOCK + 10 and r.totals()["wall_estimated"] is True
        last = r.newest(1)[0]
        assert abs(last["wall_ms"] - (tmp_path / "log.jsonl").stat().st_mtime * 1000) < 1000
        assert last["wall_ms"] - r.find(0)["wall_ms"] == last["t_ms"]
    assert convert(tmp_path) == p                  # once is enough


def test_a_conversion_cut_short_leaves_nothing_that_looks_done(tmp_path, monkeypatch):
    (tmp_path / "log.jsonl").write_text(json.dumps({"seq": 0, "t_ms": 0}) + "\n")
    monkeypatch.setattr(rundb.os, "replace", lambda *a: (_ for _ in ()).throw(OSError("busy")))
    with pytest.raises(OSError):
        convert(tmp_path)
    assert not (tmp_path / "run.db").exists()


def test_the_cost_of_a_step_does_not_grow_with_the_run(tmp_path):
    """Counted in work done by SQLite, not in time: the same for any machine."""
    db = write(tmp_path / "run.db", [rep(i) for i in range(BLOCK * 2)])

    def work(k):
        ticks = 0

        def tick():
            nonlocal ticks
            ticks += 1
        db._c.set_progress_handler(tick, 10)
        for i in range(BLOCK):
            db.append(rep(k + i), (k + i) * 1000, None, {"n": 0.0})
        db._c.set_progress_handler(None, 0)
        return ticks
    early = work(BLOCK * 2)
    for i in range(BLOCK * 3, BLOCK * 40):
        db.append(rep(i), i * 1000, None, {"n": 0.0})
    assert work(BLOCK * 40) <= early * 1.2 + 5
    db.close()


def _counted(lines):
    """The plain way to count what `before` answers: from every step."""
    out = {"dwell_ms": {}, "unknown_ms": 0, "waiting_ms": 0, "fired": {}, "moves": {}}
    for a, b in zip(lines, lines[1:]):
        if a["state"]:
            out["dwell_ms"][a["state"]] = out["dwell_ms"].get(a["state"], 0) + b["t_ms"] - a["t_ms"]
        else:
            out["unknown_ms"] += b["t_ms"] - a["t_ms"]
    for prev, ln in zip([None] + lines, lines[:-1]):
        for e in ln["fired"]:
            of = out["fired"].setdefault(ln["state"], {})
            of[e] = of.get(e, 0) + 1
        if prev and prev["state"] and ln["state"] and prev["state"] != ln["state"]:
            to = out["moves"].setdefault(prev["state"], {})
            to[ln["state"]] = to.get(ln["state"], 0) + 1
    return out


@pytest.mark.parametrize("thin", [False, True])
def test_what_came_before_a_step_is_known_without_reading_it(tmp_path, thin):
    n = BLOCK * 4 + 40
    reports = [rep(i, ["menu", "list", None, "list"][i // 9 % 4], fired=["go"] if i % 9 == 4 and i // 9 % 4 != 2 else [])
               for i in range(n)]
    write(tmp_path / "all.db", reports).close()
    with RunReader(tmp_path / "all.db") as r:
        lines = list(r.lines())
    db = write(tmp_path / "run.db", reports, **({"full_ms": 100_000} if thin else {}))
    while db.thin():
        pass
    with RunReader(tmp_path / "run.db") as r:
        kept = {ln["idx"] for ln in r.lines()}
        assert (len(kept) < n) is thin
        for at in (0, 1, 50, BLOCK, BLOCK + 1, BLOCK * 2 + 77, n - 1):
            if at not in kept:
                continue
            got = r.before(at)
            assert {k: got[k] for k in _counted([])} == _counted(lines[:at + 1]), at
    db.close()


def test_where_the_run_landed_after_an_event_is_remembered(tmp_path):
    write(tmp_path / "run.db", [rep(0, "menu", fired=["go"]), rep(1, None), rep(2, "list"), rep(3, "list", fired=["ok"]),
                                rep(4, "list"), rep(5, "menu")]).close()
    with RunReader(tmp_path / "run.db") as r:
        assert r.totals()["landed"] == {"go": ["list"]}      # "ok" stayed where it was


def test_an_observe_run_counts_what_it_would_have_fired(tmp_path):
    db = RunDb(tmp_path / "run.db")
    db._keeping(db._put, {"seq": 0, "t_ms": 0, "state": "menu", "fired": [], "status": "running",
                          "decisions": [{"event_id": "go", "outcome": "fired"}, {"event_id": "no", "outcome": "blocked"}]}, WALL)
    db.close()
    with RunReader(tmp_path / "run.db") as r:
        assert r.totals()["fired"] == {"menu": {"go": 1}}


def test_memory_comes_with_every_step_and_is_stored_when_it_changes(tmp_path):
    db = RunDb(tmp_path / "run.db")
    for i in range(BLOCK * 2):
        db.append(rep(i), i * 1000, None, {"n": float(i // 100)})
    with RunReader(tmp_path / "run.db") as r:
        assert [ln["values"]["n"] for ln in r.lines(first=98, last=101)] == [0.0, 0.0, 1.0, 1.0]
        assert [ln["values"]["n"] for ln in r.lines(first=150, last=151)] == [1.0, 1.0]
        assert r._c.execute("SELECT COUNT(*) FROM steps WHERE vals IS NOT NULL").fetchone()[0] == 3
    db.close()
    again = RunDb(tmp_path / "run.db")
    again.append(rep(999), 10**6, None, {"n": 2.0})
    assert again._c.execute("SELECT COUNT(*) FROM steps WHERE vals IS NOT NULL").fetchone()[0] == 3
    again.close()
