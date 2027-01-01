# PlayLikeMe - run log
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""One JSON line per runner step, so a run can be replayed afterwards."""
import json
from collections.abc import Callable, Iterator
from pathlib import Path

from playlikeme.engine.decisions import to_json
from playlikeme.files import swap_in


def _json_safe(value):
    """A pause argument as the log can hold it: itself when JSON takes it, else its text."""
    try:
        json.dumps(value)
        return value
    except (TypeError, ValueError):
        return str(value)


END_FILE = "end.json"   # beside the log: how the run ended


def write_end(folder: Path, status: str, reason: str) -> None:
    """Record how the run in `folder` ended. Its last steps may still wait to be written then."""
    tmp = Path(folder) / f"{END_FILE}.tmp"
    tmp.write_text(json.dumps({"status": status, "reason": reason}, ensure_ascii=False), encoding="utf-8")
    swap_in(tmp, Path(folder) / END_FILE)


def read_end(folder: Path) -> tuple[str, str] | None:
    """The status and reason the run in `folder` ended with; None: not recorded (an older run,
    or one whose daemon died with it)."""
    try:
        doc = json.loads((Path(folder) / END_FILE).read_text(encoding="utf-8"))
        return str(doc["status"]), str(doc["reason"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def pause_record(pause) -> dict | None:
    """Why a step paused the run, as the log keeps it."""
    if pause is None:
        return None
    try:
        reason = pause.text("en")
    except (KeyError, IndexError, ValueError):
        reason = pause.key
    return {"kind": str(pause.kind), "reason": reason, "key": pause.key,
            "args": {str(k): _json_safe(v) for k, v in pause.args.items()}}


def record(report, t_ms: int, frame_id: str | None, values: dict | None = None,
           version: str | None = None, mode: str | None = None) -> dict:
    """All that is kept of a step, as JSON can hold it."""
    pause = pause_record(report.pause)
    line = {
        "t_ms": t_ms,
        "seq": report.seq,
        "state": report.state,
        "fired": list(report.fired),
        "refused": [list(r) for r in report.refused],
        "status": str(report.status),
        "pause": pause,
        "stop": getattr(report, "stop_reason", "") or None,
        "frame": frame_id,
        "decisions": [to_json(r) for r in report.decisions],
        "swapped": report.swapped,
        "values": values,
        "version": version,
        "mode": mode,
        # an incident's story (older lines lack these: readers take a missing one as unknown)
        "closest": getattr(report, "closest", None),
        "clicks": list(getattr(report, "clicks", None) or []),
        # every input the step sent, also by an event that then failed; [] : it sent nothing
        "acts": list(getattr(report, "acts", None) or []),
        # an Observe run: the inputs it would send (None: a run that acts)
        "would": list(getattr(report, "would", None) or []) if mode == "observe" else None,
        "changed": getattr(report, "changed", None),
    }
    if getattr(report, "shed", False):
        line["shed"] = True       # the writer was far behind: the decisions and frame were not kept
    if getattr(report, "kept_frame", None):
        line["held"] = report.kept_frame    # the run was held or stopped here: what it saw last
    if getattr(report, "before_frame", None):
        line["before_frame"] = report.before_frame
    return line


class RunLog:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        glue = False
        self.count = 0   # lines in the file: the number of the next one
        self.continues: str | None = None   # the run this one carries on from; named on its first line
        self.run_settings: dict | None = None   # what it waits for and where each came from; on its first line too
        if self.path.is_file() and self.path.stat().st_size:
            with self.path.open("rb") as f:
                f.seek(-1, 2)
                glue = f.read(1) != b"\n"
        if self.path.is_file():
            with self.path.open("rb") as f:
                self.count = sum(1 for raw in f if raw.strip())
        self._f = self.path.open("a", encoding="utf-8")
        if glue:  # a crash left a partial line: keep it apart from the next record
            self._f.write("\n")
            self._f.flush()

    def append(self, report, t_ms: int, frame_id: str | None, values: dict | None = None,
               version: str | None = None, mode: str | None = None) -> int:
        """Write the step's line; returns its number in the log (0 for the first)."""
        line = record(report, t_ms, frame_id, values, version, mode)
        if self.continues is not None and self.count == 0:
            line["continues"] = self.continues
        if self.run_settings is not None and self.count == 0:
            line["run_settings"] = self.run_settings
        self._f.write(json.dumps(line, ensure_ascii=False) + "\n")
        self._f.flush()
        self.count += 1
        return self.count - 1

    def close(self) -> None:
        self._f.close()

    @staticmethod
    def read(path: Path) -> Iterator[dict]:
        with Path(path).open("rb") as f:
            for raw in f:
                try:
                    rec = json.loads(raw.decode("utf-8"))
                except ValueError:  # UnicodeDecodeError and JSONDecodeError
                    continue  # a partial line left by a crash
                if isinstance(rec, dict):
                    yield rec

    @staticmethod
    def read_brief(path: Path, keep: Callable[[dict, dict | None], bool] | None = None) -> Iterator[dict]:
        """`read`, without each line's `decisions`, which are most of a long run's log and most of
        the time it takes to parse. A line `keep(line, the one before it)` is true for has them."""
        prev = None
        with Path(path).open("rb") as f:
            for raw in f:
                # append writes them between these two; a quote inside a text is escaped, so it
                # never looks like either
                a, b = raw.find(b', "decisions": ['), raw.rfind(b'], "swapped": ')
                cut = 0 <= a < b
                try:
                    rec = json.loads((raw[:a] + raw[b + 1:] if cut else raw).decode("utf-8"))
                except ValueError:
                    continue  # a partial line left by a crash
                if not isinstance(rec, dict):
                    continue
                if keep is not None and keep(rec, prev):
                    if cut:
                        rec["decisions"] = json.loads(raw[a + len(b', "decisions": '):b + 1].decode("utf-8"))
                else:
                    rec.pop("decisions", None)
                yield rec
                prev = rec

    @staticmethod
    def find(path: Path, seq: int) -> dict | None:
        """The first line of step `seq`. Only lines that hold that number are parsed: parsing all
        of a long run's log, tens of MB, takes seconds."""
        spaced, compact = b'"seq": %d' % seq, b'"seq":%d' % seq
        with Path(path).open("rb") as f:
            for raw in f:
                if spaced not in raw and compact not in raw:
                    continue
                try:
                    rec = json.loads(raw.decode("utf-8"))
                except ValueError:
                    continue  # a partial line left by a crash
                if isinstance(rec, dict) and rec.get("seq") == seq:
                    return rec
        return None
