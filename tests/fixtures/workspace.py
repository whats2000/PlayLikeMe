# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A throwaway workspace holding the toy scenario."""
from pathlib import Path

from fixtures.toy import write_toy_scenario


def toy_workspace(tmp_path, doc: dict | None = None) -> Path:
    root = Path(tmp_path) / "ws"
    write_toy_scenario(root / "scenarios" / "toy", doc)
    return root
