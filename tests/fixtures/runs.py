# PlayLikeMe - a run's steps, read and written by tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A run is written by hand as the older kind of log, which the store converts when it is read."""
import json
from collections.abc import Iterable
from pathlib import Path

from playlikeme.engine.rundb import DB_FILE, LOG_FILE, open_run


def read_run(folder: Path) -> list[dict]:
    """Every step the run in `folder` left, decisions and all; [] before its first."""
    db = open_run(folder)
    if db is None:
        return []
    with db:
        return list(db.lines(full=True))


def write_run(folder: Path, lines: Iterable[dict]) -> None:
    """Make these the steps of the run in `folder`, in place of any it had."""
    folder.mkdir(parents=True, exist_ok=True)
    for p in folder.glob(f"{DB_FILE}*"):
        p.unlink()
    (folder / LOG_FILE).write_text("".join(json.dumps(x) + "\n" for x in lines), encoding="utf-8")
