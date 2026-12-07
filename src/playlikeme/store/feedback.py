# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The author's note and marks on an incident, kept in its bundle."""
import json
import os
from dataclasses import asdict
from pathlib import Path

from playlikeme.store.samples import Mark


def read_feedback(bundle: Path) -> list[dict]:
    f = Path(bundle) / "feedback.json"
    if not f.is_file():
        return []
    return json.loads(f.read_text(encoding="utf-8"))["items"]


def add_feedback(bundle: Path, note: str, marks: list[Mark], by: str, added: str) -> None:
    """Marks are kept as boxes on frames the bundle already holds; no frame is copied."""
    bundle = Path(bundle)
    row = {"note": note, "marks": [{**asdict(m), "box": list(m.box)} for m in marks],
           "by": by, "added": added}
    f = bundle / "feedback.json"
    tmp = f.with_name("feedback.json.tmp")
    tmp.write_text(json.dumps({"items": read_feedback(bundle) + [row]}, indent=2), encoding="utf-8")
    os.replace(tmp, f)
