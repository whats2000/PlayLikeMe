# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The agent's inbox: everything the author handed to the coding agent.

Each item is a handoff from the composer or a draft sent back ("returned"), in one of five states:
`new` and `read` are waiting; `drafted` (a draft came of it), `ended` (dealt with, no draft) and
`withdrawn` (the author took it back, or a rewrite replaced it) are dealt with.

A handoff keeps its own files beside the queue: the panel's pictures of its marks, an older
handoff's screenshot, and a copy of every run frame it names (runs are deleted by count; the
copy lets the agent read the frame afterwards). A returned item owns no files. Every waiting
item stays, with no limit; the rest fill up to HANDOFFS_KEEP items in all, newest first, and an
older one goes with its files and its lines. A withdrawn item keeps its files until then
(restore and rewrite need them).

The file is a public contract: an older release folds it too (tests/legacy_queue.py). New
lines are additive: a returned item's `add` reads there as a free handoff, `drafted`/`ended` are
the old `answer` op, a replace's courtesy `withdraw` is a plain withdraw, and the new ops
(`unwithdraw`, `unreplace`) are ignored."""
import json
import shutil
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal

from playlikeme.engine.runlog import RunLog
from playlikeme.store.git import StoreError
from playlikeme.store.marks import Mark


HANDOFFS_KEEP = 20   # items in all once every waiting one is counted; waiting ones are never dropped

Kind = Literal["handoff", "returned"]
State = Literal["new", "read", "drafted", "ended", "withdrawn"]
WAITING = ("new", "read")
_LEGACY = {"new": "new", "read": "seen", "drafted": "answered", "ended": "answered", "withdrawn": "withdrawn"}


class UnknownIncident(StoreError):
    pass


@dataclass(frozen=True)
class Handoff:
    id: int
    incident: str | None       # None: a free message, not about one incident
    note: str                  # the author's words; a returned item's reason
    marks: list[Mark]
    state: State
    added: str
    reply: str | None          # words of an old `answer` line (reply_handoff): shown to nobody in the panel
    draft: str | None          # `draft/<n>` a drafted item made (it follows that draft's replacements)
    context: dict | None = None
    prompt: str | None = None
    scenario: str | None = None  # the incident's, or the one a free message names
    shot: bool = False           # a panel screenshot came with it (an older handoff; read it with shot_path)
    pics: tuple[int, ...] = ()   # the marks whose own picture came with it (read each with pic_path)
    kind: Kind = "handoff"
    returned: int | None = None  # a returned item's draft number
    replaces: int | None = None  # the waiting item this one replaced (a rewrite)
    follows: int | None = None   # the item this one was rewritten from, when that one no longer waited
    replaced_by: int | None = None
    before: State | None = None  # a withdrawn item's state before
    made_in: str | None = None   # the scenario of the draft a drafted item made

    @property
    def made(self) -> str | None:
        return self.draft

    @property
    def waiting(self) -> bool:
        return self.state in WAITING

    @property
    def legacy_state(self) -> str:
        """The state as the 2026-12-21 release named it (`seen`, `answered`), for old readers."""
        return _LEGACY[self.state]


Item = Handoff


def subject(h: Handoff, width: int = 80) -> str:
    """What an item is about, on one line: a handoff's words (cut at `width`), or which draft
    was sent back and why."""
    if h.kind == "returned":
        why = " ".join(h.note.split())
        return f"draft {h.returned} of {h.scenario}" + (f": {why}" if why else ", no reason given")
    words = " ".join(h.note.split()) or "(marks only)"
    return words if len(words) <= width else words[:width - 1] + "…"


class HandoffQueue:
    """Append-only op lines, folded on read: `add`, `seen` (read), `answer` (drafted with a draft,
    else ended), `withdraw` (with `by`: replaced by that item), `unwithdraw`, `unreplace`, and
    `next` (keeps the id count once older lines are dropped)."""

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
        """The id the next `add` gives: one past the highest ever given (a "next" line keeps
        the count once older entries are dropped)."""
        seen = [o["id"] for o in self._ops() if o.get("op") in ("add", "next") and isinstance(o.get("id"), int)]
        return 1 + max(seen, default=0)

    def add(self, incident: str | None, note: str, marks: list[Mark], added: str,
            context: dict | None = None, prompt: str | None = None,
            scenario: str | None = None, kind: Kind = "handoff", returned: int | None = None,
            replaces: int | None = None, follows: int | None = None) -> int:
        """A new item. A returned item is written with the fields of a free handoff too, so an
        older release reads it as one."""
        id = self.next_id()
        op = {"op": "add", "id": id, "incident": incident, "note": note,
              "marks": [{**asdict(m), "box": list(m.box)} for m in marks], "added": added,
              "context": context, "prompt": prompt, "scenario": scenario}
        if kind != "handoff":
            op.update(kind=kind, returned=returned)
        if replaces is not None:
            op["replaces"] = replaces
        if follows is not None:
            op["follows"] = follows
        self._append(op)
        return id

    @staticmethod
    def _replace(rows: dict[int, dict], old: int, new: int) -> bool:
        """Item `new` replaces `old` if `old` still waits (or already is replaced by it)."""
        r = rows.get(old)
        if r is None:
            return False
        if r["replaced_by"] == new:
            return True
        if r["state"] not in WAITING:
            return False
        r.update(before=r["state"], state="withdrawn", replaced_by=new)
        if new in rows:
            rows[new].update(replaces=old, follows=None)
        return True

    def _fold(self) -> dict[int, dict]:
        rows: dict[int, dict] = {}
        for o in self._ops():
            op, ids = o.get("op"), o.get("ids", [o.get("id")])
            if op == "add":
                r = rows[o["id"]] = {**o, "kind": o.get("kind", "handoff"), "state": "new", "reply": None,
                                     "draft": None, "replaces": None, "follows": o.get("follows"),
                                     "replaced_by": None, "before": None, "made_in": None}
                old = o.get("replaces")
                if old is not None:   # the replace is in the add line alone: a crash before the
                    if self._replace(rows, old, o["id"]):   # courtesy withdraw changes nothing
                        r.update(replaces=old, follows=None)
                    else:
                        r["follows"] = old
                continue
            for i in ids:
                r = rows.get(i)
                if r is None:
                    continue
                st = r["state"]
                if op == "seen":
                    if st == "new":
                        r["state"] = "read"
                elif op == "answer":
                    if st in WAITING:
                        r["state"] = "drafted" if o.get("draft") is not None else "ended"
                        r["draft"] = o.get("draft")
                        r["made_in"] = (o.get("scenario") or r.get("scenario")) if o.get("draft") else None
                        if o.get("text") is not None:
                            r["reply"] = o["text"]
                    elif st == "drafted" and o.get("draft") is not None:
                        r["draft"] = o["draft"]
                        r["made_in"] = o.get("scenario") or r["made_in"]
                elif op == "withdraw":
                    if o.get("by") is not None:
                        self._replace(rows, i, o["by"])
                    elif st in WAITING:
                        r.update(before=st, state="withdrawn")
                elif op == "unwithdraw":
                    if st == "withdrawn" and r["replaced_by"] is None and r["before"] is not None:
                        r.update(state=r["before"], before=None)
                elif op == "unreplace":
                    old = r["replaces"]
                    if st in WAITING:
                        r.update(before=st, state="withdrawn")
                    if old is not None:
                        r.update(replaces=None, follows=old)
                        orig = rows.get(old)
                        if orig is not None and orig["replaced_by"] == i:
                            orig.update(state=orig["before"], before=None, replaced_by=None)
        return rows

    def _item(self, r: dict) -> Handoff:
        return Handoff(r["id"], r["incident"], r["note"],
                       [Mark(m["frame"], tuple(m["box"]), m["label"], m["template"]) for m in r["marks"]],
                       r["state"], r["added"], r["reply"], r["draft"], r.get("context"), r.get("prompt"),
                       r.get("scenario"), self._shot(r["id"]), self._pics(r["id"]),
                       r["kind"], r.get("returned"), r["replaces"], r["follows"], r["replaced_by"], r["before"],
                       r["made_in"])

    def items(self) -> list[Handoff]:
        """Every item kept, newest first."""
        return [self._item(r) for r in sorted(self._fold().values(), key=lambda r: -r["id"])]

    def item(self, id: int) -> Handoff | None:
        r = self._fold().get(id)
        return self._item(r) if r is not None else None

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

    def frames_dir(self, id: int) -> Path:
        return self.path.parent / "frames" / str(id)

    def frame_copy(self, id: int, ref: str) -> Path:
        """Where handoff `id` keeps its copy of the frame `ref` names (run/<run>/<frame id>)."""
        return self.frames_dir(id) / (ref.replace("/", "__") + ".png")

    def find_frame(self, ref: str) -> Path | None:
        """Any handoff's copy of the frame `ref` names."""
        name = ref.replace("/", "__") + ".png"
        root = self.path.parent / "frames"
        return next((p for p in root.glob(f"*/{name}") if p.is_file()), None) if root.is_dir() else None

    def drop_files(self, id: int) -> None:
        """Delete handoff `id`'s own files (pictures, screenshot, frame copies)."""
        shutil.rmtree(self.frames_dir(id), ignore_errors=True)
        shutil.rmtree(self.pic_dir(id), ignore_errors=True)
        self.shot_path(id).unlink(missing_ok=True)

    def drop_strays(self) -> list[Path]:
        """Delete the files (frame copies, pictures, screenshots) of handoffs the queue does not
        have: a crash between writing them and adding the handoff left them. Only at start,
        when no handoff is being made. Returns what went."""
        ids = {str(o["id"]) for o in self._ops() if o.get("op") == "add"}
        root, gone = self.path.parent, []
        for kind in ("frames", "pics", "shots"):
            d = root / kind
            if not d.is_dir():
                continue
            for p in d.iterdir():
                hid = p.stem if kind == "shots" else p.name
                if hid in ids:
                    continue
                if p.is_dir():
                    shutil.rmtree(p, ignore_errors=True)
                else:
                    p.unlink(missing_ok=True)
                if not p.exists():
                    gone.append(p)
        return gone

    def keep_newest(self, keep: int = HANDOFFS_KEEP) -> list[int]:
        """Every waiting item stays; the rest are kept newest first while there are fewer than
        `keep` items in all. A dropped item loses its files and its lines (the queue is
        rewritten whole, with a "next" line so ids keep counting up). Returns the ids dropped."""
        ops = self._ops()
        items = self.items()
        room = keep - sum(1 for h in items if h.waiting)
        rest = [h.id for h in items if not h.waiting]   # newest first
        old = set(rest[max(0, room):])
        if not old:
            return []
        top = self.next_id() - 1
        kept = [{"op": "next", "id": top}]
        for o in ops:
            if o.get("op") == "next":
                continue
            if "ids" in o:
                rest_ids = [i for i in o["ids"] if i not in old]
                if rest_ids:
                    kept.append({**o, "ids": rest_ids})
            elif o.get("id") not in old:
                kept.append(o)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text("".join(json.dumps(o, ensure_ascii=False) + "\n" for o in kept), encoding="utf-8")
        tmp.replace(self.path)
        for i in old:
            self.drop_files(i)
        return sorted(old)

    def mark_read(self, ids: list[int]) -> None:
        """Written as the old `seen` op: it moves only a `new` item to `read`."""
        if ids:
            self._append({"op": "seen", "ids": list(ids)})

    mark_seen = mark_read

    def withdraw(self, id: int, by: int | None = None) -> None:
        """Withdraw a waiting item; with `by`, item `by` replaced it."""
        self._append({"op": "withdraw", "id": id} if by is None else {"op": "withdraw", "id": id, "by": by})

    def unwithdraw(self, id: int) -> None:
        """A withdrawn item back to the state it had (not a replaced one: see unreplace)."""
        self._append({"op": "unwithdraw", "id": id})

    def unreplace(self, id: int) -> None:
        """Item `id` withdrawn, and the item it replaced back to the state it had."""
        self._append({"op": "unreplace", "id": id})

    def answer(self, id: int, text: str | None, draft: str | None, by: str | None = None,
               scenario: str | None = None) -> None:
        """A waiting item dealt with: `drafted` with `draft` (of `scenario`), else `ended`. On a
        drafted item a newer draft moves it (the draft it made was replaced)."""
        op = {"op": "answer", "id": id, "text": text, "draft": draft}
        if by is not None:
            op["by"] = by
        if scenario is not None:
            op["scenario"] = scenario
        self._append(op)
