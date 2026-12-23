# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The wire format: the only place a view or record becomes JSON. A version's
commit is never written; nor is a local file path."""
from dataclasses import fields, is_dataclass
from enum import Enum

from playlikeme.store.repo import Version
from playlikeme.store.marks import KeptMark


def _version(v: Version) -> dict:
    return {"n": v.n, "author": {"kind": v.author_kind, "name": v.author_name},
            "reason": v.reason, "draft": v.draft, "at": v.at, "same_as": v.same_as}


def _sample(s: KeptMark) -> dict:
    # The crop and frame files stay on disk; `origin` is the frame's ref.
    return {"id": s.id, "label": s.label, "box": list(s.box), "source": s.source,
            "added": s.added, "origin": s.origin}


def mark_entry(scenario: str, template: str, view) -> dict:
    """One mark of a template as the panel lists it (docs/ui-data-contract.md, A template's marks):
    `frame` is the mark's own kept frame, `origin` the frame it was marked on."""
    s = view.sample
    return {"id": s.id, "label": s.label, "frame": f"mark/{scenario}/{template}/{s.frame_id}",
            "origin": s.origin, "box": list(s.box), "source": s.source, "from": dict(s.via),
            "at": s.added, "score": view.score, "bar": view.bar, "archived": s.archived,
            "archived_at": s.archived_at, "relabelled_at": s.relabelled_at}


def item_json(h, made_kept: bool = False) -> dict:
    """One inbox item as the panel shows it (docs/ui-data-contract.md, The agent's inbox). No
    agent's words: an old `answer` line's text is shown to nobody."""
    return {"id": h.id, "kind": h.kind, "state": h.state, "added": h.added, "scenario": h.scenario,
            "incident": h.incident, "returned": h.returned, "note": h.note,
            "marks": [{"frame": m.frame, "box": list(m.box), "label": m.label, "template": m.template}
                      for m in h.marks],
            "context": h.context, "pics": list(h.pics), "made": h.draft, "made_in": h.made_in,
            "made_kept": made_kept, "replaces": h.replaces, "follows": h.follows,
            "replaced_by": h.replaced_by}


def handoff_json(h) -> dict:
    """A handoff as `GET /api/handoffs` gave it before the inbox: its state in the old words."""
    return {**to_json(h), "state": h.legacy_state}


def to_json(obj):
    """A view, record or list of them as plain JSON values."""
    if obj is None or isinstance(obj, (bool, int, float, str)):
        return obj
    if isinstance(obj, Version):
        return _version(obj)
    if isinstance(obj, KeptMark):
        return _sample(obj)
    if isinstance(obj, Enum):
        return to_json(obj.value)
    if is_dataclass(obj) and not isinstance(obj, type):
        return {f.name: to_json(getattr(obj, f.name)) for f in fields(obj) if f.name != "commit"}
    if isinstance(obj, (list, tuple)):
        return [to_json(x) for x in obj]
    if isinstance(obj, dict):
        return {str(k): to_json(v) for k, v in obj.items()}
    raise TypeError(f"no wire form for {type(obj).__name__}")
