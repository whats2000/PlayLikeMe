# PlayLikeMe - a frozen copy of the queue fold the 2026-12-21 release reads with
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""How an older release folds the queue file: `HandoffQueue.items` as it was before the inbox
(2026-12-21). Never changed: a test folds a new queue with it, to show an older release still
reads what this one writes."""
from playlikeme.engine.runlog import RunLog


def fold(path) -> list[dict]:
    rows: dict[int, dict] = {}
    for o in RunLog.read(path):
        kind, ids = o.get("op"), o.get("ids", [o.get("id")])
        if kind == "add":
            rows[o["id"]] = {**o, "state": "new", "reply": None, "draft": None}
            continue
        for i in ids:
            r = rows.get(i)
            if r is None or r["state"] == "withdrawn":
                continue
            if kind == "seen" and r["state"] == "new":
                r["state"] = "seen"
            elif kind == "withdraw":
                r["state"] = "withdrawn"
            elif kind == "answer":
                r["state"] = "answered"
                if o.get("text") is not None:
                    r["reply"] = o["text"]
                if o.get("draft") is not None:
                    r["draft"] = o["draft"]
    return [{"id": r["id"], "incident": r["incident"], "note": r["note"], "marks": r["marks"],
             "state": r["state"], "added": r["added"], "reply": r["reply"], "draft": r["draft"],
             "scenario": r.get("scenario")}
            for r in sorted(rows.values(), key=lambda r: -r["id"])]
