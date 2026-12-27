# PlayLikeMe - a run's database
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""What a run leaves, in one SQLite file, so that a run of days answers as fast as one of minutes.

A step is a small row; its decisions and values, most of what a run writes, are compressed in
blocks of 128 steps. Totals, counts per minute and the list of what went wrong are kept up as
steps are written, so no reader works them out. Once a step is older than `full_ms` it is
thinned: a quiet one is only counted, another keeps its row, and what surrounds an error or a
warning stays whole.

One thread writes (`RunDb`). Anyone reads meanwhile (`RunReader`): WAL keeps them apart."""
import json
import os
import sqlite3
import threading
import time
import zlib
from collections.abc import Callable, Iterator
from pathlib import Path

from playlikeme.engine.runlog import RunLog, record

DB_FILE = "run.db"
LOG_FILE = "log.jsonl"         # what a run wrote before it had a database
FORMAT = 1
BLOCK = 128
FULL_MS = 48 * 3600_000        # steps this much older than the newest are thinned
ERROR_MS = 5 * 60_000          # either side of an error: whole
WARN_STEPS = 10                # either side of a warning: whole
AROUND_BYTES = 200_000_000     # what those surroundings may take
MINUTE = 60_000

_RAN = ("running", "expecting")
_WAITED = ("held", "paused", "yielded")
_NEW, _BETWEEN = object(), object()

_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS steps (idx INTEGER PRIMARY KEY, seq INTEGER, t_ms INTEGER, wall_ms INTEGER,
    state TEXT, status TEXT, frame TEXT, quiet INTEGER, vals TEXT, body TEXT);
CREATE INDEX IF NOT EXISTS steps_loud ON steps (idx) WHERE quiet = 0;
CREATE INDEX IF NOT EXISTS steps_vals ON steps (idx) WHERE vals IS NOT NULL;
CREATE INDEX IF NOT EXISTS steps_seq ON steps (seq);
CREATE INDEX IF NOT EXISTS steps_wall ON steps (wall_ms);
CREATE INDEX IF NOT EXISTS steps_frame ON steps (idx, frame, seq, state) WHERE frame IS NOT NULL;
CREATE TABLE IF NOT EXISTS tail (idx INTEGER PRIMARY KEY, body TEXT);
CREATE TABLE IF NOT EXISTS blocks (b INTEGER PRIMARY KEY, around INTEGER, bytes INTEGER, body BLOB);
CREATE INDEX IF NOT EXISTS blocks_around ON blocks (around, b, bytes) WHERE around > 0;
CREATE TABLE IF NOT EXISTS marks (b INTEGER PRIMARY KEY, body TEXT);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, idx INTEGER, seq INTEGER, t_ms INTEGER,
    wall_ms INTEGER, level TEXT, kind TEXT, near TEXT, body TEXT, back INTEGER);
CREATE INDEX IF NOT EXISTS events_idx ON events (idx);
CREATE INDEX IF NOT EXISTS events_level ON events (level, t_ms);
CREATE TABLE IF NOT EXISTS minutes (m INTEGER PRIMARY KEY, steps INTEGER, acts INTEGER,
    refused INTEGER, warns INTEGER, errors INTEGER, shed INTEGER);
"""


def _dump(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


# -- what a run has done so far: how long in each state, what fired, where it went ------------------

def nothing() -> dict:
    return {"dwell_ms": {}, "unknown_ms": 0, "waiting_ms": 0,
            "fired": {},        # state -> event -> times
            "moves": {},        # state -> the next state known -> times
            "landed": {},       # event -> the other states the run was next seen in
            "known": None,      # the last state recognised
            "from": None}       # what fired in it, until the next state is known


def _pass(n: dict, prev: tuple | None, t: int) -> None:
    """The time from the step `prev` (t, state, status, ...) to `t` goes to what it was in."""
    if prev is None:
        return
    gap = max(0, t - prev[0])
    if prev[2] in _WAITED:
        n["waiting_ms"] += gap
    elif prev[1]:
        n["dwell_ms"][prev[1]] = n["dwell_ms"].get(prev[1], 0) + gap
    else:
        n["unknown_ms"] += gap


def _take(n: dict, state: str | None, fired: list[str]) -> None:
    if state is None:
        return
    if n["known"] is not None and state != n["known"]:
        to = n["moves"].setdefault(n["known"], {})
        to[state] = to.get(state, 0) + 1
        for e in n["from"] or ():
            if state not in n["landed"].setdefault(e, []):
                n["landed"][e].append(state)
    of = n["fired"].setdefault(state, {}) if fired else {}
    for e in fired:
        of[e] = of.get(e, 0) + 1
    n["known"], n["from"] = state, fired or None


def _fired(line: dict) -> list[str]:
    """What fired in a step; in an Observe run, which fires nothing, what would have."""
    return list(line.get("fired") or line.get("matched") or ())


def _wall() -> int:
    return int(time.time() * 1000)


class RunDb:
    """The run's side: one step at a time, each one committed."""

    def __init__(self, path: Path, wall: Callable[[], int] = _wall, full_ms: int = FULL_MS,
                 around_bytes: int = AROUND_BYTES):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.continues: str | None = None   # the run this one carries on from; named on its first step
        self._wall, self._full_ms, self._budget = wall, full_ms, around_bytes
        # the run's writer thread is not the one that opened it; only one uses it at a time
        self._c = sqlite3.connect(self.path, isolation_level=None, check_same_thread=False, timeout=5.0)
        self._c.execute("PRAGMA journal_mode=WAL")
        self._c.execute("PRAGMA synchronous=NORMAL")   # a crash of the machine may lose the last steps, no more
        self._c.executescript(_SCHEMA)
        self._c.execute("INSERT OR IGNORE INTO meta VALUES ('format', ?)", (str(FORMAT),))
        self._totals = json.loads(self._meta("totals") or "null") or {
            "steps": 0, "acts": 0, "warns": 0, "errors": 0, "stops": 0, "shed": 0, "start_ms": None, "end_ms": None,
            "wall_start": None, "wall_end": None, "wall_estimated": False,
            **nothing()}
        self._thinned = int(self._meta("thinned") or 0)     # the first block not thinned yet
        self.count = self._totals["steps"]                  # steps written: the number of the next one
        last = self._c.execute("SELECT t_ms, state, status, body FROM steps ORDER BY idx DESC LIMIT 1").fetchone()
        last = last and (*last[:3], bool(json.loads(last[3]).get("pause")))
        self._prev = last
        self._at = _NEW if last is None else _BETWEEN if last[1] is None and last[2] == "expecting" else last[1]
        self._stuck = self._c.execute("SELECT 1 FROM events WHERE level='error' AND back IS NULL").fetchone() is not None
        vals = self._c.execute("SELECT vals FROM steps WHERE vals IS NOT NULL ORDER BY idx DESC LIMIT 1").fetchone()
        self._vals: str | None = vals and vals[0]           # the memory stored last

    def _meta(self, key: str) -> str | None:
        row = self._c.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return row and row[0]

    def _set(self, key: str, value: str) -> None:
        self._c.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", (key, value))

    def _whole(self, fn: Callable, *args):
        """Run `fn` as one transaction: all of it is written, or none."""
        self._c.execute("BEGIN IMMEDIATE")
        try:
            out = fn(*args)
            self._c.execute("COMMIT")
            return out
        except BaseException:
            if self._c.in_transaction:
                self._c.execute("ROLLBACK")
            raise

    def append(self, report, t_ms: int, frame_id: str | None, values: dict | None = None,
               version: str | None = None, mode: str | None = None) -> int:
        """Write the step; returns its number in the run (0 for the first)."""
        line = record(report, t_ms, frame_id, values, version, mode)
        if self.continues is not None and self.count == 0:
            line["continues"] = self.continues
        return self._keeping(self._put, line, self._wall())

    def give_frame(self, seq: int, frame_id: str) -> None:
        """Step `seq`, the last one written, had its frame saved after its line was (a hold)."""
        self._whole(self._give_frame, seq, frame_id)

    def _give_frame(self, seq: int, frame_id: str) -> None:
        row = self._c.execute("SELECT idx, seq, frame, body FROM steps ORDER BY idx DESC LIMIT 1").fetchone()
        if row is None or row[1] != seq or row[2]:
            return
        self._c.execute("UPDATE steps SET frame=?, quiet=0, body=? WHERE idx=?",
                        (frame_id, _dump({**json.loads(row[3]), "frame": frame_id}), row[0]))

    def _keeping(self, fn: Callable, *args):
        """As `_whole`; what is remembered of the run goes back too when the write fails."""
        was = (json.dumps(self._totals), self.count, self._prev, self._at, self._stuck, self._vals)
        try:
            return self._whole(fn, *args)
        except BaseException:
            totals, self.count, self._prev, self._at, self._stuck, self._vals = was
            self._totals = json.loads(totals)
            raise

    def _put(self, line: dict, wall: int) -> int:
        idx, t = self.count, line.get("t_ms") or 0
        state, status = line.get("state"), line.get("status")
        decisions, vals = line.pop("decisions", None) or [], _dump(line.pop("values", None))
        if not line.get("fired") and (would := [d["event_id"] for d in decisions if d.get("outcome") == "fired"]):
            line["matched"] = would
        vals, self._vals = (None if vals == self._vals else vals), vals
        events = self._events(line, state, status)
        moved = self._prev is None or self._prev[1] != state
        quiet = not (moved or events or vals or status not in _RAN or line.get("stop") or line.get("frame")
                     or line.get("swapped") or line.get("fired") or line.get("acts") or line.get("would"))
        self._c.execute("INSERT INTO steps VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (idx, line.get("seq"), t, wall, state, status, line.get("frame") or None, int(quiet), vals,
                         _dump(line)))
        self._c.execute("INSERT INTO tail VALUES (?,?)", (idx, _dump(decisions)))
        if self._stuck and status in _RAN:
            self._c.execute("UPDATE events SET back=? WHERE level='error' AND back IS NULL", (line.get("seq"),))
            self._stuck = False
        for level, kind, body in events:
            self._c.execute("INSERT INTO events (idx,seq,t_ms,wall_ms,level,kind,near,body) "
                            "VALUES (?,?,?,?,?,?,?,?)",
                            (idx, line.get("seq"), t, wall, level, kind, state or self._totals["known"], _dump(body)))
            self._stuck = self._stuck or level == "error"
        self._count_in(line, events, t, wall)
        self._prev = (t, state, status, bool(line.get("pause")))
        self.count += 1
        if self.count % BLOCK == 0:
            self._seal(idx // BLOCK)
            so_far = {k: self._totals[k] for k in nothing()}
            self._c.execute("INSERT OR REPLACE INTO marks VALUES (?,?)",
                            (self.count // BLOCK, _dump([so_far, self._prev[:3]])))
        return idx

    def _events(self, line: dict, state: str | None, status: str | None) -> list[tuple[str, str, dict]]:
        """What went wrong in this step, as the panel's log words it (`domain/logLines.ts`)."""
        out = []
        if state is None and status in _WAITED:
            self._at = None        # on hold with no screen: nothing to say
        else:
            at = state if state is not None else _BETWEEN if status == "expecting" else None
            if at is None and self._at is not None:
                out.append(("warn", "unknown", {}))
            self._at = at
        out += [("warn", "refuse", {"event": r[0], "why": r[1]}) for r in line.get("refused") or []]
        if line.get("pause"):
            out.append(("error", "pause", line["pause"]))
        return out

    def _count_in(self, line: dict, events: list, t: int, wall: int) -> None:
        n, acts = self._totals, len(line.get("acts") or [])
        warns = sum(1 for e in events if e[0] == "warn")
        errors = len(events) - warns
        if self._prev is None:
            n["start_ms"], n["wall_start"] = t, wall
        _pass(n, self._prev, t)
        _take(n, line.get("state"), _fired(line))
        n["end_ms"], n["wall_end"] = t, wall
        n["stops"] += bool(line.get("pause")) and not (self._prev and self._prev[3])
        for key, by in (("steps", 1), ("acts", acts), ("warns", warns), ("errors", errors),
                        ("shed", int(bool(line.get("shed"))))):
            n[key] += by
        self._set("totals", _dump(n))
        self._c.execute("INSERT INTO minutes VALUES (?,1,?,?,?,?,?) ON CONFLICT (m) DO UPDATE SET steps=steps+1, "
                        "acts=acts+excluded.acts, refused=refused+excluded.refused, warns=warns+excluded.warns, "
                        "errors=errors+excluded.errors, shed=shed+excluded.shed",
                        (wall // MINUTE, acts, len(line.get("refused") or []), warns, errors, int(bool(line.get("shed")))))

    def _seal(self, b: int) -> None:
        """The block is full: its steps' details become one compressed piece."""
        rows = self._c.execute("SELECT idx, body FROM tail WHERE idx BETWEEN ? AND ? ORDER BY idx",
                               (b * BLOCK, b * BLOCK + BLOCK - 1)).fetchall()
        self._store(b, 0, {i: json.loads(body) for i, body in rows})
        self._c.execute("DELETE FROM tail WHERE idx < ?", ((b + 1) * BLOCK,))

    def _store(self, b: int, around: int, details: dict) -> None:
        body = zlib.compress(_dump(details).encode("utf-8"), 6)
        self._c.execute("INSERT OR REPLACE INTO blocks VALUES (?,?,?,?)", (b, around, len(body), body))

    # -- thinning ------------------------------------------------------------

    def around_bytes(self) -> int:
        return self._c.execute("SELECT COALESCE(SUM(bytes), 0) FROM blocks WHERE around > 0").fetchone()[0]

    def thin(self) -> bool:
        """Thin the oldest block that has grown old; False: there is none. A small piece of work,
        for when the writer has nothing else to do."""
        b = self._thinned
        if self._prev is None or (b + 1) * BLOCK > self.count:
            return False
        lo, hi = b * BLOCK, b * BLOCK + BLOCK - 1
        ends = self._c.execute("SELECT MIN(t_ms), MAX(t_ms) FROM steps WHERE idx BETWEEN ? AND ?", (lo, hi)).fetchone()
        if ends[1] is not None and ends[1] >= self._prev[0] - self._full_ms:
            return False
        self._whole(self._thin, b, lo, hi, *ends)
        self._thinned = b + 1
        return True

    def _thin(self, b: int, lo: int, hi: int, t0: int | None, t1: int | None) -> None:
        if t0 is not None:
            errors = [t for t, in self._c.execute("SELECT t_ms FROM events WHERE level='error' AND t_ms BETWEEN ? AND ?",
                                                  (t0 - ERROR_MS, t1 + ERROR_MS))]
            warns = [i for i, in self._c.execute("SELECT idx FROM events WHERE level='warn' AND idx BETWEEN ? AND ?",
                                                 (lo - WARN_STEPS, hi + WARN_STEPS))]
            whole, gone, around = set(), [], 0
            for idx, t, quiet in self._c.execute("SELECT idx, t_ms, quiet FROM steps WHERE idx BETWEEN ? AND ?", (lo, hi)):
                if any(abs(t - e) <= ERROR_MS for e in errors):
                    whole.add(idx)
                    around = 2
                elif any(abs(idx - w) <= WARN_STEPS for w in warns):
                    whole.add(idx)
                    around = max(around, 1)
                elif quiet:
                    gone.append((idx,))
            self._c.executemany("DELETE FROM steps WHERE idx=?", gone)
            row = self._c.execute("SELECT body FROM blocks WHERE b=?", (b,)).fetchone()
            if row is not None:
                kept = {i: d for i, d in _unpack(row[0]).items() if i in whole}
                if kept:
                    self._store(b, around, kept)
                else:
                    self._c.execute("DELETE FROM blocks WHERE b=?", (b,))
        left = self.around_bytes()
        while left > self._budget:      # the oldest warnings' surroundings first, then the errors'
            old, size = self._c.execute("SELECT b, bytes FROM blocks WHERE around > 0 ORDER BY around, b LIMIT 1").fetchone()
            self._c.execute("DELETE FROM blocks WHERE b=?", (old,))
            left -= size
        self._set("thinned", str(b + 1))

    def close(self) -> None:
        self._c.close()


def _unpack(body: bytes) -> dict[int, list]:
    return {int(i): d for i, d in json.loads(zlib.decompress(body)).items()}


class RunReader:
    """The run as it stands, for one question or a few: open it, ask, close it."""

    def __init__(self, path: Path):
        self._c = sqlite3.connect(f"{Path(path).resolve().as_uri()}?mode=ro", uri=True,
                                  isolation_level=None, timeout=5.0)
        self._block: tuple[int, dict[int, list]] | None = None    # the block read last

    def __enter__(self) -> "RunReader":
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def close(self) -> None:
        self._c.close()

    def totals(self) -> dict:
        row = self._c.execute("SELECT value FROM meta WHERE key='totals'").fetchone()
        return json.loads(row[0]) if row else {}

    def count(self) -> int:
        """Steps the run has taken, the thinned ones too."""
        return self.totals().get("steps", 0)

    def _whole(self, rows, full: bool) -> Iterator[dict]:
        """Steps from their rows, in order: each with the memory as it was, stored where it changed."""
        vals = None
        for idx, wall, own, body in rows:
            if own is not None:
                vals = own
            elif vals is None:
                vals = self._c.execute("SELECT vals FROM steps WHERE vals IS NOT NULL AND idx < ? "
                                       "ORDER BY idx DESC LIMIT 1", (idx,)).fetchone()[0]
            line = {**json.loads(body), "values": json.loads(vals), "idx": idx, "wall_ms": wall}
            if full:
                line["decisions"] = self._decisions(idx) or []
            yield line

    def _decisions(self, idx: int) -> list | None:
        b = idx // BLOCK
        if self._block is None or self._block[0] != b:
            row = self._c.execute("SELECT body FROM blocks WHERE b=?", (b,)).fetchone()
            if row is None:            # not full yet (or thinned away)
                tail = self._c.execute("SELECT body FROM tail WHERE idx=?", (idx,)).fetchone()
                if tail is not None:
                    return json.loads(tail[0])
                row = self._c.execute("SELECT body FROM blocks WHERE b=?", (b,)).fetchone()   # sealed just now
                if row is None:
                    return None
            self._block = (b, _unpack(row[0]))
        return self._block[1].get(idx)

    def lines(self, first: int = 0, last: int | None = None, limit: int = -1, full: bool = False) -> Iterator[dict]:
        """The steps from number `first` to `last`, oldest first; `full`: with their decisions."""
        rows = self._c.execute("SELECT idx, wall_ms, vals, body FROM steps WHERE idx BETWEEN ? AND ? ORDER BY idx LIMIT ?",
                               (first, 2**62 if last is None else last, limit))
        return self._whole(rows, full)

    def loud(self, limit: int, before: int | None = None, odd: bool = False) -> list[dict]:
        """The newest `limit` steps in which something happened (with `odd`, only a warning or an error),
        before number `before`, oldest first."""
        of = "idx IN (SELECT idx FROM events)" if odd else "quiet = 0"
        rows = self._c.execute(f"SELECT idx, wall_ms, vals, body FROM steps WHERE {of} AND idx < ? "
                               "ORDER BY idx DESC LIMIT ?", (2**62 if before is None else before, limit)).fetchall()
        return list(self._whole(reversed(rows), False))

    def newest(self, n: int, full: bool = False) -> list[dict]:
        rows = self._c.execute("SELECT idx, wall_ms, vals, body FROM steps ORDER BY idx DESC LIMIT ?", (n,)).fetchall()
        return list(self._whole(reversed(rows), full))

    def find(self, seq: int) -> dict | None:
        """The first line of step `seq`, whole."""
        row = self._c.execute("SELECT idx, wall_ms, vals, body FROM steps WHERE seq=? ORDER BY idx LIMIT 1", (seq,)).fetchone()
        return next(self._whole([row], True)) if row else None

    def at_seq(self, seq: int) -> int | None:
        """The number of step `seq`, or of the last one kept before it."""
        row = self._c.execute("SELECT idx FROM steps WHERE seq<=? ORDER BY seq DESC, idx LIMIT 1", (seq,)).fetchone()
        return row and row[0]

    def after_seq(self, seq: int) -> int:
        """The number of the first step after the last one of step `seq` (none yet: the next number)."""
        row = self._c.execute("SELECT idx FROM steps WHERE seq<=? ORDER BY seq DESC, idx DESC LIMIT 1", (seq,)).fetchone()
        return row[0] + 1 if row else 0

    def at_wall(self, ms: int) -> int | None:
        """The number of the first step kept at or after a time; past the end, the last one."""
        row = self._c.execute("SELECT idx FROM steps WHERE wall_ms>=? ORDER BY wall_ms, idx LIMIT 1", (ms,)).fetchone() \
            or self._c.execute("SELECT idx FROM steps ORDER BY idx DESC LIMIT 1").fetchone()
        return row and row[0]

    def pauses(self, seq: int, kind: str) -> list[dict]:
        """The pauses of this kind on step `seq`: idx, t_ms, wall_ms, near, back."""
        rows = self._c.execute("SELECT e.body, e.idx, e.t_ms, e.wall_ms, e.near, e.back FROM steps s JOIN events e ON e.idx = s.idx "
                               "WHERE s.seq = ? AND e.kind = 'pause' ORDER BY e.idx", (seq,))
        return [dict(zip(("idx", "t_ms", "wall_ms", "near", "back"), r)) for body, *r in rows
                if json.loads(body).get("kind") == kind]

    def frames(self, last: int | None = None, limit: int = -1) -> list[dict]:
        """The steps that kept a frame, newest first (up to number `last`): idx, seq, state, frame."""
        rows = self._c.execute("SELECT idx, seq, state, frame FROM steps WHERE frame IS NOT NULL AND idx <= ? "
                               "ORDER BY idx DESC LIMIT ?", (2**62 if last is None else last, limit))
        return [dict(zip(("idx", "seq", "state", "frame"), r)) for r in rows]

    def around(self, idx: int, frames_after: int = 5) -> tuple[int, int]:
        """The stretch an incident on step `idx` is told from: from the last recognised step
        before it (or the frame that stands in for that one's) to the `frames_after`-th frame after."""
        def one(sql: str, *args) -> int | None:
            row = self._c.execute(sql, args).fetchone()
            return row and row[0]
        head = one("SELECT idx FROM steps WHERE idx < ? AND state IS NOT NULL ORDER BY idx DESC LIMIT 1", idx)
        if head is None:
            head = idx
        first = one("SELECT idx FROM steps WHERE idx <= ? AND frame IS NOT NULL ORDER BY idx DESC LIMIT 1", head)
        after = self._c.execute("SELECT idx FROM steps WHERE idx > ? AND frame IS NOT NULL ORDER BY idx LIMIT ?",
                                (idx, frames_after)).fetchall()
        return head if first is None else first, after[-1][0] if after else idx

    def last_at(self, ms: int) -> int | None:
        """The number of the last step kept at or before a time; before the start, the first one."""
        row = self._c.execute("SELECT idx FROM steps WHERE wall_ms<=? ORDER BY wall_ms DESC, idx DESC LIMIT 1", (ms,)).fetchone() \
            or self._c.execute("SELECT idx FROM steps ORDER BY idx LIMIT 1").fetchone()
        return row and row[0]

    def waiting_into(self, idx: int) -> int:
        """The number of the step before `idx` when the run stood still from it on (held, paused,
        handed over), else `idx`."""
        row = self._c.execute("SELECT idx, status FROM steps WHERE idx < ? ORDER BY idx DESC LIMIT 1", (idx,)).fetchone()
        return row[0] if row and row[1] in _WAITED else idx

    def back_from(self, last: int, n: int) -> int:
        """The number of the step `n` - 1 kept steps before `last` (the first, when there are fewer)."""
        row = self._c.execute("SELECT MIN(idx), MIN(wall_ms) FROM (SELECT idx, wall_ms FROM steps WHERE idx <= ? "
                              "ORDER BY idx DESC LIMIT ?)", (last, n)).fetchone()
        return row[0]

    def events(self, level: str | None = None, limit: int = 500, before: int | None = None) -> list[dict]:
        """What went wrong, oldest first: the newest `limit`, or those before event `before`."""
        rows = self._c.execute(
            "SELECT id, idx, seq, t_ms, wall_ms, level, kind, near, body, back FROM events "
            "WHERE id < ? AND (? IS NULL OR level = ?) ORDER BY id DESC LIMIT ?",
            (2**62 if before is None else before, level, level, limit)).fetchall()
        keys = ("id", "idx", "seq", "t_ms", "wall_ms", "level", "kind", "near", "body", "back")
        return [{**(e := dict(zip(keys, r))), "body": json.loads(e["body"])} for r in reversed(rows)]

    def before(self, idx: int) -> dict:
        """What the run had done when step `idx` began, as `totals` has it for the whole run."""
        mark = self._c.execute("SELECT b, body FROM marks WHERE b <= ? ORDER BY b DESC LIMIT 1", (idx // BLOCK,)).fetchone()
        first, (n, prev) = (mark[0] * BLOCK, json.loads(mark[1])) if mark else (0, (nothing(), None))
        for i, t, state, status, body in self._c.execute(
                "SELECT idx, t_ms, state, status, body FROM steps WHERE idx BETWEEN ? AND ? ORDER BY idx", (first, idx)):
            _pass(n, prev, t)
            if i < idx:
                _take(n, state, _fired(json.loads(body)))
            prev = (t, state, status)
        return n

    def overview(self, bucket_ms: int, since: int = 0, until: int = 2**62, midnight: int = 0) -> list[dict]:
        """Counts per `bucket_ms` of wall-clock time; a bucket with no step has no row. One begins at
        `midnight`, the reader's: a day is then their day, not UTC's."""
        size = max(1, bucket_ms // MINUTE)
        off = midnight // MINUTE % size
        rows = self._c.execute(
            "SELECT (m - ?) / ? * ? + ?, SUM(steps), SUM(acts), SUM(refused), SUM(warns), SUM(errors), SUM(shed) FROM minutes "
            "WHERE m BETWEEN ? AND ? GROUP BY 1 ORDER BY 1", (off, size, size, off, since // MINUTE, until // MINUTE))
        return [dict(zip(("t", "steps", "acts", "refused", "warns", "errors", "shed"), (m * MINUTE, *rest))) for m, *rest in rows]


# -- runs from before ----------------------------------------------------------

def _last_t(log: Path) -> int:
    """The engine time of a log's last whole line."""
    size, take = log.stat().st_size, 1 << 20
    while True:
        with log.open("rb") as f:
            f.seek(max(0, size - take))
            for raw in reversed(f.read().splitlines()):
                try:
                    return int(json.loads(raw.decode("utf-8"))["t_ms"])
                except (ValueError, KeyError, TypeError):
                    continue
        if take >= size:
            return 0
        take *= 8


_converting = threading.Lock()


def open_run(folder: Path) -> RunReader | None:
    """To read the run in `folder` (an older one is converted first); None: it has left nothing."""
    path = convert(folder)
    return RunReader(path) if path is not None else None


def convert(folder: Path) -> Path | None:
    """The database of the run in `folder`, made from its log if it has none yet (None: it has
    neither). The log stays. It holds no wall-clock time: that is estimated from its last write."""
    folder = Path(folder)
    out, log = folder / DB_FILE, folder / LOG_FILE
    if out.is_file():
        return out
    if not log.is_file():
        return None
    with _converting:              # one at a time: the second to ask finds it done
        return out if out.is_file() else _convert(folder, log, out)


def _convert(folder: Path, log: Path, out: Path) -> Path:
    tmp = folder / f"{DB_FILE}.tmp"
    shift = int(log.stat().st_mtime * 1000) - _last_t(log)
    for p in folder.glob(f"{DB_FILE}.tmp*"):
        p.unlink()
    db = RunDb(tmp)
    try:
        db._totals["wall_estimated"] = True

        def some(lines: list[dict]) -> None:
            for ln in lines:
                db._put(ln, (ln.get("t_ms") or 0) + shift)
        batch = []
        for ln in RunLog.read(log):
            batch.append(ln)
            if len(batch) == BLOCK * 8:
                db._keeping(some, batch)
                batch = []
        db._keeping(some, batch)
        while db.thin():
            pass
    finally:
        db.close()
    os.replace(tmp, out)
    return out
