# PlayLikeMe - the app's own folder
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Everything the engine writes is in one folder, the app's own (docs/design.md, What the engine
stores): `workspace/` and `scenarios/` in it. There is no second place: never the user data
folder."""
import sys
from pathlib import Path


def app_folder() -> Path:
    """The app's folder: for the released app the folder its executable is in; run from a clone
    (or any source tree) its root; installed as a package, the folder it was started from."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    root = Path(__file__).resolve().parents[2]
    if (root / "pyproject.toml").is_file():
        return root
    return Path.cwd()


def default_workspace(workspace: Path | None = None) -> Path:
    """`--workspace` when given, else `workspace/` in the app's folder."""
    return Path(workspace) if workspace is not None else app_folder() / "workspace"


def default_scenarios(scenarios: Path | None = None) -> Path:
    """`--scenarios` when given, else `scenarios/` in the app's folder."""
    return Path(scenarios) if scenarios is not None else app_folder() / "scenarios"
