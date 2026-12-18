# PlayLikeMe - MCP server
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""An incident's span as the agent gets it: the story in lines (one for the range, one per
step, identical steps in a row merged), then separate pictures - the start, each middle step
whose frame changed, the end - each after a line saying what it is. The click point is drawn
on the copy that is sent, never on a kept frame."""
from collections.abc import Callable

import cv2
import numpy as np

END_SIDE = 960       # the long side of the start and the end
MID_SIDE = 640       # of a middle frame
MAX_FRAMES = 16      # pictures in one span; past it, the middle ones left out are listed by seq


def _num(v: float) -> str:
    return f"{v:.2f}"


def _what(s: dict) -> str:
    c = s.get("closest")
    if s.get("state"):
        if c and c.get("state") == s["state"]:
            return f"recognised as {s['state']} ({_num(c['score'])}/{_num(c['bar'])})"
        return f"recognised as {s['state']}"
    if c:
        return f"unrecognised (closest {c['state']} {_num(c['score'])}/{_num(c['bar'])})"
    return "unrecognised"


def _act(s: dict) -> str:
    if not s.get("action"):
        return "no action"
    return f"{s['action']} at {list(s['click'])}" if s.get("click") else s["action"]


def _change(s: dict) -> str | None:
    return {True: "frame changed", False: "frame unchanged"}.get(s.get("changed"))


def _range(a, b) -> str:
    return f"#{a}" if a == b else f"#{a}–#{b}"


def story_lines(steps: list[dict]) -> list[str]:
    """The range, then one line per step; steps in a row that read the same are one line
    (`×n`). What the log did not record (an older run) is left out, never guessed."""
    if not steps:
        return []
    first, last, mid = steps[0], steps[-1], steps[1:-1]
    out = []
    if mid:
        out.append(f"range: #{first['seq']} last recognised {first.get('state')} → "
                   f"{_range(mid[0]['seq'], mid[-1]['seq'])} unrecognised, retried → #{last['seq']} gave up")
    else:
        out.append(f"range: #{first['seq']} last recognised {first.get('state')} → #{last['seq']} gave up")
    key = lambda s: (_what(s), _act(s), s.get("changed"))  # noqa: E731
    i = 0
    while i < len(steps):
        j = i
        while j + 1 < len(steps) and key(steps[j + 1]) == key(steps[i]):
            j += 1
        s, n = steps[i], j - i + 1
        parts = [_what(s), _act(s) + (f" ×{n}" if n > 1 else ""), _change(s)]
        out.append(f"{_range(s['seq'], steps[j]['seq'])} " + " · ".join(p for p in parts if p))
        i = j + 1
    return out


def step_line(s: dict) -> str:
    """The line before a step's picture: `#seq · state · action/click · changed`."""
    return " · ".join(p for p in (f"#{s['seq']}", _what(s), _act(s), _change(s)) if p)


def shown(steps: list[dict]) -> tuple[list[int], list[int]]:
    """Which steps get a picture (indices): the start, each middle step whose frame changed,
    the end; and the middle ones left out past MAX_FRAMES (the newest are kept)."""
    if not steps:
        return [], []
    mid = [i for i in range(1, len(steps) - 1) if steps[i].get("changed") is True]
    room = MAX_FRAMES - (2 if len(steps) > 1 else 1)
    dropped = mid[:-room] if len(mid) > room else []
    keep = [0] + [i for i in mid if i not in dropped] + ([len(steps) - 1] if len(steps) > 1 else [])
    return keep, dropped


def _marked(img: np.ndarray, at) -> np.ndarray:
    """A copy of `img` with the click point drawn on it: a ring and a cross, sized to the frame."""
    out = img.copy()
    x, y = int(at[0]), int(at[1])
    r = max(8, round(max(img.shape[:2]) / 60))
    w = max(2, r // 4)
    for colour, thick in (((255, 255, 255), w + 2), ((0, 0, 255), w)):
        cv2.circle(out, (x, y), r, colour, thick, cv2.LINE_AA)
        cv2.line(out, (x - r - r // 2, y), (x - r // 2, y), colour, thick, cv2.LINE_AA)
        cv2.line(out, (x + r // 2, y), (x + r + r // 2, y), colour, thick, cv2.LINE_AA)
        cv2.line(out, (x, y - r - r // 2), (x, y - r // 2), colour, thick, cv2.LINE_AA)
        cv2.line(out, (x, y + r // 2), (x, y + r + r // 2), colour, thick, cv2.LINE_AA)
    return out


def span_items(steps: list[dict], frame_of: Callable[[str], np.ndarray | None],
               encode: Callable[..., bytes], run: str | None = None) -> list[dict]:
    """The span's pictures as content items: before each, a text item saying what it is. A
    frame no longer kept is said in its line, with no picture."""
    keep, dropped = shown(steps)
    out: list[dict] = []
    for k, i in enumerate(keep):
        s = steps[i]
        end = i in (0, len(steps) - 1)
        role = "start" if i == 0 else "end" if i == len(steps) - 1 else "changed"
        img = None
        if s.get("frame"):
            try:
                img = frame_of(s["frame"])
            except Exception:
                img = None
        line = f"{role}: {step_line(s)}"
        if img is None:
            out.append({"type": "text", "text": f"{line} (no frame kept)"})
            continue
        if s.get("click"):
            img = _marked(img, s["click"])
        shown_as = f" · {s['frame']}" + (f" (frame from #{s['frame_from']})" if s.get("frame_from") is not None else "")
        out.append({"type": "text", "text": line + shown_as})
        out.append({"type": "image", "png": encode(img, None, END_SIDE if end else MID_SIDE, 0)})
    if dropped:
        seqs = ", ".join(f"#{steps[i]['seq']}" for i in dropped)
        where = f'get_step("{run}", <seq>) / get_frame' if run else "get_step / get_frame"
        out.append({"type": "text", "text": f"not shown (more than {MAX_FRAMES} frames): {seqs}; read them with {where}"})
    return out
