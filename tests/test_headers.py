# PlayLikeMe - every source file carries the project header
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# copied as it is into an author's own scenario, whose files are theirs
COPIED = ROOT / "src/playlikeme/store/node_template"
FILES = [f for f in sorted((ROOT / "src").rglob("*.py")) + sorted((ROOT / "tests").rglob("*.py")) if COPIED not in f.parents]


def test_every_file_has_the_header():
    for f in FILES:
        lines = f.read_text(encoding="utf-8").splitlines()
        assert lines[0].startswith("# PlayLikeMe - "), f
        assert lines[1] == "# Copyright (C) 2026 whats2000", f
        assert "# SPDX-License-Identifier: GPL-3.0-or-later" in lines[:30], f


def test_each_klickr_source_has_its_own_block():
    for f in FILES:
        text = f.read_text(encoding="utf-8")
        if "Adapted from Klick'r" not in text:
            continue
        head = text.split('"""')[0]
        blocks = head.count("# Adapted from Klick'r")
        assert blocks == head.count(".kt"), f
        assert blocks == len(re.findall(r"\.kt, commit [0-9a-f]{40}", head)), f
        assert blocks == head.count("Copyright (C) 2024 Kevin Buzeau"), f
