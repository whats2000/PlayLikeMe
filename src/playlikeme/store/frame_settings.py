# PlayLikeMe - frame keeping settings (workspace.json)
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""What is kept of the recorded frames, for the whole workspace (Settings > Advanced): keys of
workspace.json beside `runs_keep`. Every key is optional; a missing or unusable value reads as its
default and one out of range is clamped, so an older workspace reads as before.

    frames_keep_by       "time" | "count"        default "time"
    frames_keep_minutes  1-120                   default 5
    frames_keep_count    50-5000                 default 300
    frames_per_screen    5-100                   default 20
    frames_limit_gb      1-500, absent = no limit
    runs_keep            1-20 (a larger value written by hand is read as it is)   default 3
    inbox_keep_days      1-90                    default 7 (the agent's inbox: how long an item
                                                 the agent dealt with stays, store/handoffs.py)
"""
import json
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from playlikeme.engine.frames import Keep

if TYPE_CHECKING:
    from playlikeme.store.workspace import Workspace

RUNS_KEEP = 3
INBOX_KEEP_DAYS = 7

# the API's name -> (workspace.json key, low, high); keep_by and limit_gb are apart
_INTS = {
    "keep_minutes": ("frames_keep_minutes", 1, 120),
    "keep_count": ("frames_keep_count", 50, 5000),
    "per_screen": ("frames_per_screen", 5, 100),
    "runs_keep": ("runs_keep", 1, 20),
    "inbox_keep_days": ("inbox_keep_days", 1, 90),
}
_LIMIT = ("frames_limit_gb", 1, 500)
KEYS = ("keep_by", "keep_minutes", "keep_count", "limit_gb", "per_screen", "runs_keep", "inbox_keep_days")


@dataclass(frozen=True)
class FrameSettings:
    keep: Keep
    limit_gb: float | None
    runs_keep: int
    inbox_keep_days: int = INBOX_KEEP_DAYS

    def as_json(self) -> dict:
        return {"keep_by": self.keep.by, "keep_minutes": self.keep.minutes,
                "keep_count": self.keep.count, "limit_gb": self.limit_gb,
                "per_screen": self.keep.per_screen, "runs_keep": self.runs_keep,
                "inbox_keep_days": self.inbox_keep_days}


def _is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v


def parse(data: dict) -> FrameSettings:
    """The settings in workspace.json's object `data`: defaults for what is missing or unusable,
    clamped into range."""
    def num(key: str, low: int, high: int | None, default: int) -> int:
        v = data.get(key)
        if not _is_int(v):
            return default
        return max(low, v if high is None else min(high, v))

    d = Keep()
    by = data.get("frames_keep_by")
    limit = data.get(_LIMIT[0])
    return FrameSettings(
        keep=Keep(by=by if by in ("time", "count") else d.by,
                  minutes=num("frames_keep_minutes", 1, 120, d.minutes),
                  count=num("frames_keep_count", 50, 5000, d.count),
                  per_screen=num("frames_per_screen", 5, 100, d.per_screen)),
        limit_gb=min(_LIMIT[2], max(_LIMIT[1], limit)) if _is_num(limit) else None,
        runs_keep=num("runs_keep", 1, None, RUNS_KEEP),   # as before: no upper bound when read
        inbox_keep_days=num("inbox_keep_days", 1, 90, INBOX_KEEP_DAYS),
    )


def load(path: Path) -> FrameSettings | None:
    """The settings in `path`; None when the file cannot be read or is not a JSON object (a
    running store then keeps what it had)."""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return parse(data) if isinstance(data, dict) else None


def read_settings(path: Path) -> FrameSettings:
    """The settings in `path`; the defaults when it is missing or unreadable."""
    return load(path) or parse({})


def write_settings(ws: "Workspace", changes: dict) -> FrameSettings:
    """Write `changes` (any of KEYS, by their API names) into ws's workspace.json, keeping every
    other key. A key unknown or a value out of range is a ValueError and nothing is written;
    `limit_gb: None` removes the limit."""
    out: dict = {}
    for k, v in changes.items():
        if k == "keep_by":
            if v not in ("time", "count"):
                raise ValueError(f"keep_by must be time or count, not {v!r}")
            out["frames_keep_by"] = v
        elif k == "limit_gb":
            if v is not None and not (_is_num(v) and _LIMIT[1] <= v <= _LIMIT[2]):
                raise ValueError(f"limit_gb must be {_LIMIT[1]}-{_LIMIT[2]} or null")
            out[_LIMIT[0]] = v
        elif k in _INTS:
            key, low, high = _INTS[k]
            if not (_is_int(v) and low <= v <= high):
                raise ValueError(f"{k} must be a whole number {low}-{high}")
            out[key] = v
        else:
            raise ValueError(f"unknown setting {k!r}")

    def change(data: dict) -> None:
        for key, v in out.items():
            if v is None:
                data.pop(key, None)
            else:
                data[key] = v

    ws._change_settings(change)
    return read_settings(ws.root / "workspace.json")
