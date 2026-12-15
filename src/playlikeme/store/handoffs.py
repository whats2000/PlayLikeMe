# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The queue of incidents handed to the coding agent."""
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal

from playlikeme.engine.runlog import RunLog
from playlikeme.store.git import StoreError
from playlikeme.store.samples import Mark


class UnknownIncident(StoreError):
    pass


@dataclass(frozen=True)
class Handoff:
    id: int
    incident: str | None       # None: a free message, not about one incident
    note: str
    marks: list[Mark]
    state: Literal["new", "seen", "answered", "withdrawn"]
    added: str
    reply: str | None
    draft: str | None
    context: dict | None = None
    prompt: str | None = None
    scenario: str | None = None  # the incident's, or the one a free message names
    shot: bool = False           # a panel screenshot came with it (an older handoff; read it with shot_path)
    pics: tuple[int, ...] = ()   # the marks whose own picture came with it (read each with pic_path)


class HandoffQueue:
    """Append-only op lines ("add", "seen", "answer", "withdraw"), folded on read.
    A withdrawn handoff stays withdrawn: a later seen or answer does not change it."""

    def __init__(self, path: Path):
        self.path = Path(path)

    def _ops(self) -> list[dict]:
        return list(RunLog.read(self.path)) if self.path.is_file() else []

    def _append(self, op: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        glue = False
        if self.path.is_file() and self.path.stat().st_size:
            with self.path.open("rb") as f:
                f.seek(-1, 2)
                glue = f.read(1) != b"\n"
        with self.path.open("a", encoding="utf-8") as f:
            f.write(("\n" if glue else "") + json.dumps(op, ensure_ascii=False) + "\n")

    def next_id(self) -> int:
        """The id the next `add` gives."""
        return 1 + sum(1 for o in self._ops() if o.get("op") == "add")

    def add(self, incident: str | None, note: str, marks: list[Mark], added: str,
            context: dict | None = None, prompt: str | None = None,
            scenario: str | None = None) -> int:
        id = self.next_id()
        self._append({"op": "add", "id": id, "incident": incident, "note": note,
                      "marks": [{**asdict(m), "box": list(m.box)} for m in marks], "added": added,
                      "context": context, "prompt": prompt, "scenario": scenario})
        return id

    def items(self) -> list[Handoff]:
        rows: dict[int, dict] = {}
        for o in self._ops():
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
        return [Handoff(r["id"], r["incident"], r["note"],
                        [Mark(m["frame"], tuple(m["box"]), m["label"], m["template"]) for m in r["marks"]],
                        r["state"], r["added"], r["reply"], r["draft"], r.get("context"), r.get("prompt"),
                        r.get("scenario"), self._shot(r["id"]), self._pics(r["id"]))
                for r in sorted(rows.values(), key=lambda r: -r["id"])]

    def shot_path(self, id: int) -> Path:
        return self.path.parent / "shots" / f"{id}.png"

    def _shot(self, id: int) -> bool:
        return self.shot_path(id).is_file()

    def pic_dir(self, id: int) -> Path:
        return self.path.parent / "pics" / str(id)

    def pic_path(self, id: int, n: int) -> Path:
        """Mark `n`'s own picture, as the panel cut it."""
        return self.pic_dir(id) / f"mark-{n}.png"

    def _pics(self, id: int) -> tuple[int, ...]:
        d = self.pic_dir(id)
        if not d.is_dir():
            return ()
        ns = (f.stem.removeprefix("mark-") for f in d.glob("mark-*.png"))
        return tuple(sorted(int(n) for n in ns if n.isdigit()))

    def mark_seen(self, ids: list[int]) -> None:
        if ids:
            self._append({"op": "seen", "ids": list(ids)})

    def withdraw(self, id: int) -> None:
        self._append({"op": "withdraw", "id": id})

    def answer(self, id: int, text: str | None, draft: str | None) -> None:
        self._append({"op": "answer", "id": id, "text": text, "draft": draft})
