# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The author's note and marks on an incident, kept in its bundle."""
import json
from dataclasses import asdict
from pathlib import Path

from playlikeme.files import swap_in
from playlikeme.store.marks import Mark


def read_feedback(bundle: Path) -> list[dict]:
    f = Path(bundle) / "feedback.json"
    if not f.is_file():
        return []
    return json.loads(f.read_text(encoding="utf-8"))["items"]


def _write(bundle: Path, items: list[dict]) -> None:
    f = bundle / "feedback.json"
    tmp = f.with_name("feedback.json.tmp")
    tmp.write_text(json.dumps({"items": items}, indent=2), encoding="utf-8")
    swap_in(tmp, f)


def add_feedback(bundle: Path, note: str, marks: list[Mark], by: str, added: str,
                 handoff: int | None = None) -> None:
    """Marks are kept as boxes on frames the bundle already holds; no frame is copied.
    `handoff`: the queued handoff that carried the note, so withdrawing it takes the note back."""
    bundle = Path(bundle)
    row = {"note": note, "marks": [{**asdict(m), "box": list(m.box)} for m in marks],
           "by": by, "added": added}
    if handoff is not None:
        row["handoff"] = handoff
    _write(bundle, read_feedback(bundle) + [row])


def remove_feedback(bundle: Path, handoff: int) -> None:
    """Take off the note handoff `handoff` left; notes of other handoffs, or of none, stay."""
    bundle = Path(bundle)
    items = read_feedback(bundle)
    kept = [r for r in items if r.get("handoff") != handoff]
    if len(kept) != len(items):
        _write(bundle, kept)
