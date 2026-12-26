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


def incident_folder(ws, iid: str, run: str | None = None) -> Path:
    """Where a test puts incident bundle `iid`: in `run`'s folder, else in its scenario's first
    run (made when it has none), as the engine keeps them. The folder is made."""
    from playlikeme.store.records import INCIDENT_OWNER
    owner = INCIDENT_OWNER.fullmatch(iid)
    if run is None:
        scenario = owner["scenario"]
        runs = ws.runs(scenario)
        run = runs[0] if runs else f"{scenario}-0001"
    d = ws.run_incidents_dir(run) / owner["name"]
    d.mkdir(parents=True, exist_ok=True)
    return d
