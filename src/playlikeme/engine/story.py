# PlayLikeMe - an incident's story, from its run's log
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The steps from the last screen a run recognised to the step it paused on, read back from
the run log as the runner recorded them: what each step was recognised as (or came closest
to, with its score and bar), what it did and where it clicked, and whether its frame changed
from the step before. A log written before these were recorded reads as None for each: the
story then says less, never something it does not know."""
from collections.abc import Iterable, Sequence


def _said(trace: Iterable[dict]) -> dict[int, str]:
    """What the incident's trace says each step tried (`fire` / `would_fire`): a run that only
    observes fires nothing, so its steps' own records are empty."""
    out: dict[int, str] = {}
    for e in trace or ():
        d = e.get("detail") if isinstance(e, dict) else None
        if (isinstance(e, dict) and e.get("kind") in ("fire", "would_fire") and isinstance(e.get("seq"), int)
                and isinstance(d, dict) and isinstance(d.get("event"), str)):
            out.setdefault(e["seq"], d["event"])
    return out


def _closest(v) -> dict | None:
    if (isinstance(v, dict) and isinstance(v.get("state"), str)
            and all(isinstance(v.get(k), (int, float)) and not isinstance(v.get(k), bool) for k in ("score", "bar"))):
        return {"state": v["state"], "score": float(v["score"]), "bar": float(v["bar"])}
    return None


def _point(v) -> list[int] | None:
    if isinstance(v, list) and len(v) == 2 and all(isinstance(x, int) and not isinstance(x, bool) for x in v):
        return list(v)
    return None


def incident_story(lines: Sequence[dict], at: int, run: str, trace: Iterable[dict] = ()) -> list[dict]:
    """The story of the incident on log line `at` of run `run`: one item per step (a line that
    repeats the step before's seq is a poll with no new frame, and is left out), from the last
    line with a recognised state to `at`. [] when nothing was recognised before it.

    Each item: seq, state (None: not recognised), closest ({state, score, bar} or None), action
    (the first event fired, or the trace's word for it; None: nothing), click ([x, y] or None),
    changed (True / False / None: not recorded) and frame (a frame ref, or None: none kept)."""
    if not 0 <= at < len(lines):
        return []
    head = next((j for j in range(at - 1, -1, -1) if lines[j].get("state")), None)
    if head is None:
        return []
    said = _said(trace)
    out: list[dict] = []
    for j in range(head, at + 1):
        ln = lines[j]
        if out and ln.get("seq") == out[-1]["seq"]:
            continue
        fired = [e for e in ln.get("fired") or [] if isinstance(e, str)]
        clicks = ln.get("clicks") if isinstance(ln.get("clicks"), list) else []
        frame = ln.get("frame")
        if j == head and not frame and j + 1 < len(lines):
            frame = lines[j + 1].get("before_frame")   # kept when the next step turned unknown
        changed = ln.get("changed")
        out.append({
            "seq": ln.get("seq"),
            "state": ln.get("state") or None,
            "closest": _closest(ln.get("closest")),
            "action": fired[0] if fired else said.get(ln.get("seq")),
            "click": _point(clicks[0]) if fired and clicks else None,
            "changed": changed if isinstance(changed, bool) else None,
            "frame": f"run/{run}/{frame}" if isinstance(frame, str) and frame else None,
        })
    return out
