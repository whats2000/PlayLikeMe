# PlayLikeMe - a file swapped in while something still reads the old one
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""On Windows a file that is open anywhere (another thread, a virus scanner) cannot be replaced: the
swap waits a moment for it instead of failing what the author asked for."""
import json
import os
import threading

import pytest

from playlikeme.authoring.core import _write_json


def test_a_draft_is_written_while_something_still_reads_it(tmp_path):
    f = tmp_path / "1.json"
    _write_json(f, {"state": "pending"})
    reader = f.open(encoding="utf-8")
    threading.Timer(0.25, reader.close).start()
    _write_json(f, {"state": "live"})
    assert json.loads(f.read_text(encoding="utf-8")) == {"state": "live"}
    assert [p.name for p in tmp_path.iterdir()] == ["1.json"]


def test_one_that_stays_refused_says_so_and_leaves_nothing_behind(tmp_path, monkeypatch):
    from playlikeme import files
    monkeypatch.setattr(files.time, "sleep", lambda s: None)

    def refused(src, dest):
        raise PermissionError(13, "Access is denied")
    tmp, dest = tmp_path / "a.tmp", tmp_path / "a"
    tmp.write_text("new")
    dest.write_text("old")
    monkeypatch.setattr(os, "replace", refused)
    with pytest.raises(PermissionError):
        files.swap_in(tmp, dest)
    assert dest.read_text() == "old" and not tmp.exists()
