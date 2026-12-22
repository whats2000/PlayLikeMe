# PlayLikeMe - authoring
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Verify a draft: the author's samples and recorded frames, draft against live."""
import json
import os
import random
import re
from collections import Counter
from dataclasses import asdict, dataclass, field
from pathlib import Path

from playlikeme.clock import FakeClock
from playlikeme.backends.replay import ReplayBackend
from playlikeme.engine.processor import EventProcessor
from playlikeme.engine.runner import Mode, Runner
from playlikeme.engine.trace import Trace
from playlikeme.engine.values import Values
from playlikeme.frame import Frame
from playlikeme.geometry import Rect
from playlikeme.imageio import read_image
from playlikeme.nodes.protocol import Verdict
from playlikeme.scenario.schema import NodeRef
from playlikeme.store.marks import MarkSet


@dataclass(frozen=True)
class SampleCheck:
    template: str
    sample: str
    label: str
    where: str
    score: float | None
    bar: float
    margin: float | None
    passed: bool


@dataclass(frozen=True)
class FrameCheck:
    frame: str
    live: tuple[str | None, list[str]]
    draft: tuple[str | None, list[str]]


@dataclass(frozen=True)
class ThresholdChange:
    where: str
    template: str | None
    field: str
    before: float | None
    after: float | None


@dataclass(frozen=True)
class VerifyResult:
    draft: str
    since: int
    samples_checked: int = 0
    samples_passed: int = 0
    missed: list[SampleCheck] = field(default_factory=list)
    look_alike_hits: list[SampleCheck] = field(default_factory=list)
    min_margin: dict[str, float] = field(default_factory=dict)
    frames_checked: int = 0
    frames_identified: int = 0
    changed: list[FrameCheck] = field(default_factory=list)
    thresholds: list[ThresholdChange] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)
    proven: bool = False
    why_not: str = ""


def to_json(r: VerifyResult) -> dict:
    return asdict(r)


# -- the check ---------------------------------------------------------------

_PAD = 8
_FIELDS = ("threshold", "min_margin", "absent_below")


def _walk(loaded):
    """(where, ref) for every node ref of a scenario, child refs included. Events are
    named by id, so a location survives events being moved or added."""
    from playlikeme.nodes.registry import resolve

    def children(where, ref):
        model = loaded.params.get(id(ref))
        if model is None:
            return
        for name in resolve(ref.node, ref.major).child_fields:
            value = getattr(model, name)
            pairs = value.items() if isinstance(value, dict) else enumerate(value)
            for key, child in pairs:
                at = f"{where}.{name}.{key}" if isinstance(key, str) else f"{where}.{name}[{key}]"
                yield at, child
                yield from children(at, child)

    def refs(where, items):
        for i, ref in enumerate(items):
            yield f"{where}[{i}]", ref
            yield from children(f"{where}[{i}]", ref)

    def event(where, ev):
        yield from refs(f"{where}.conditions", ev.conditions)
        yield from refs(f"{where}.actions", ev.actions)

    s = loaded.scenario
    for name, st in s.states.items():
        yield from refs(f"states.{name}.identify", st.identify)
        yield from refs(f"states.{name}.perceive", st.perceive)
        for ev in st.events:
            yield from event(f"states.{name}.events.{ev.id}", ev)
    for ev in s.global_events:
        yield from event(f"global_events.{ev.id}", ev)
    for ev in s.on_unknown:
        yield from event(f"on_unknown.{ev.id}", ev)


def _matches(loaded):
    for where, ref in _walk(loaded):
        if ref.node == "core.match":
            yield where, ref, loaded.params_for(ref)


def _run_sample(loaded, params, image, box):
    x, y, w, h = box
    ih, iw = image.shape[:2]
    x0, y0 = max(0, x - _PAD), max(0, y - _PAD)
    x1, y1 = min(iw, x + w + _PAD), min(ih, y + h + _PAD)
    # A sample asks "is the template visible here": presence, whatever the rule's own expect.
    model = params.model_copy(update={"region": Rect(x0, y0, x1 - x0, y1 - y0), "near_last": None,
                                      "expect": "present"})
    temp = NodeRef(node="core.match")
    loaded.params[id(temp)] = model
    try:
        clock = FakeClock()
        proc = EventProcessor(loaded, Values(loaded.scenario.counters, [c.name for c in loaded.scenario.collections],
                                             loaded.scenario.flags), clock, random.Random(0), Trace())
        return proc.run_node(temp, Frame(image, 0, 0), {})
    finally:
        del loaded.params[id(temp)]


def _check_samples(auth, scenario, loaded):
    checks, skipped = [], []
    cache: dict[str, list] = {}
    for where, ref, params in _matches(loaded):
        if params.source is not None:
            skipped.append(where)  # needs its preprocess result; cannot run alone
            continue
        if params.template not in cache:
            # an archived mark is left out: the author set it aside
            cache[params.template] = [s for s in MarkSet(auth.ws.marks_dir(scenario) / params.template).list()
                                      if not s.archived]
        for s in cache[params.template]:
            image = read_image(s.frame_file)
            res = _run_sample(loaded, params, image, s.box)
            val = res.value if isinstance(res.value, dict) else {}
            hit = res.verdict is Verdict.TRUE
            checks.append(SampleCheck(params.template, s.id, s.label, where, val.get("score"),
                                      params.threshold, val.get("margin"),
                                      hit if s.label == "should_match" else not hit))
    return checks, skipped


def _incident_scenario(bundle) -> str | None:
    """The scenario an incident bundle names; its folder name is not proof (`toy-2-…` starts with `toy-`)."""
    try:
        info = json.loads((bundle / "incident.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return info.get("scenario_id") if isinstance(info, dict) else None


def _frame_refs(auth, scenario, limit):
    """The newest `limit` frames: this scenario's incident frames and the run-log frames still kept."""
    found: dict[str, float] = {}
    for name in auth.ws.incidents(scenario):
        b = auth.ws.incident_dir(name)
        if b is not None and _incident_scenario(b) == scenario and (b / "frames").is_dir():
            for p in (b / "frames").glob("*.png"):
                if p.stem.isdigit():
                    found[f"incident/{b.name}/{int(p.stem)}"] = p.stat().st_mtime
    for run in auth.ws.runs(scenario):
        db = auth.ws.read_run(run)
        if db is None:
            continue
        with db:
            kept = {x["frame"] for x in db.frames()}
        for fid in kept:
            p = auth.ws.run_dir(run) / "frames" / f"{fid}.png"
            if p.is_file():
                found[f"run/{run}/{fid}"] = p.stat().st_mtime
    return [r for r, _ in sorted(found.items(), key=lambda kv: (kv[1], kv[0]), reverse=True)[:limit]]


def _observe(loaded, image) -> tuple[str | None, list[str]]:
    clock = FakeClock()
    runner = Runner(loaded, ReplayBackend([image], FakeClock()), clock, mode=Mode.OBSERVE)
    try:
        rep = runner.step()
    except Exception as e:  # a crash is a finding, not an unknown screen
        return f"<error: {type(e).__name__}>", []
    # OBSERVE sends nothing, so an event that would act is recorded as would_fire, not fired.
    return rep.state, [e.detail["event"] for e in runner.trace.entries() if e.kind == "would_fire"]


def _thresholds(before, after):
    old = {w: p for w, _, p in _matches(before)}
    new = {w: p for w, _, p in _matches(after)}
    out = []
    for where, p in new.items():
        q = old.get(where)  # a ref the older version lacks (added or renamed) changes from nothing
        for f in _FIELDS:
            was = None if q is None else getattr(q, f)
            if was != getattr(p, f):
                out.append(ThresholdChange(where, p.template, f, was, getattr(p, f)))
    for where, q in old.items():
        if where not in new:
            out.extend(ThresholdChange(where, q.template, f, getattr(q, f), None)
                       for f in _FIELDS if getattr(q, f) is not None)
    return out


def _images(loaded, params) -> list[tuple[str, bytes]]:
    """The template files a match resolves to (its own and its look-alikes'): name and bytes.
    Only match templates are covered; glyph folders belong to nodes verify does not replay."""
    out = []
    for name in [params.template, *params.lookalikes]:
        out.extend((p.relative_to(loaded.templates.root).as_posix(), p.read_bytes())
                   for p in loaded.templates.files(name))
    return out


def _changed_refs(before, after) -> list[tuple[str, str]]:
    """(where, template) of every match ref that is new, whose validated params differ, or
    whose template files were added, removed or re-cut."""
    old = {w: (p.model_dump(), _images(before, p)) for w, _, p in _matches(before)}
    return [(w, p.template) for w, _, p in _matches(after)
            if old.get(w) != (p.model_dump(), _images(after, p))]


def _masked(node):
    """The scenario dump with every core.match ref's params blanked."""
    if isinstance(node, dict):
        return {k: _masked(v) for k, v in node.items()
                if not (k == "params" and node.get("node") == "core.match")}
    if isinstance(node, list):
        return [_masked(v) for v in node]
    return node


def _plain(dump):
    """`dump` without the core.match refs of its plain AND lists (identify, perceive and each
    event's conditions), so adding or moving one shifts nothing. Child lists keep theirs: a
    count of checks is a node's output. What is left is what sample replay cannot vouch for."""
    def drop(refs):
        return [r for r in refs if not (isinstance(r, dict) and r.get("node") == "core.match")]

    def events(evs):
        return [{**ev, "conditions": drop(ev["conditions"])} if "conditions" in ev else ev for ev in evs]
    out = dict(dump)
    states = {}
    for name, st in dump.get("states", {}).items():
        st = dict(st)
        for k in ("identify", "perceive"):
            if k in st:
                st[k] = drop(st[k])
        if "events" in st:
            st["events"] = events(st["events"])
        states[name] = st
    if "states" in dump:
        out["states"] = states
    for k in ("global_events", "on_unknown"):
        if k in dump:
            out[k] = events(dump[k])
    return _masked(out)


def _removed(before, after) -> list[str]:
    """Match refs of `before` that `after` lacks, by (list they sit in, name). The top-level
    list's index is dropped from the path, so a ref - or the parent holding it - that only
    moved within its list is not removed; a template swapped in place is a changed ref."""
    def key(where, ref, _params):
        path = re.sub(r"\[\d+\]", "", where, count=1)
        return re.sub(r"\[\d+\]$", "", path), ref.as_
    left = Counter(key(*m) for m in _matches(after))
    out = []
    for m in _matches(before):
        k = key(*m)
        if left[k]:
            left[k] -= 1
        else:
            out.append(f"removed {m[0]}")
    return out


def _diff(a, b, where=""):
    """Where two dumps differ, named like the refs (`states.list.events.<id>.conditions[1]`)."""
    def at(key):
        return f"{where}.{key}" if where else str(key)
    if isinstance(a, dict) and isinstance(b, dict):
        for k in list(a) + [k for k in b if k not in a]:
            if k not in a or k not in b:
                yield at(k)
            else:
                yield from _diff(a[k], b[k], at(k))
    elif isinstance(a, list) and isinstance(b, list):
        keyed = all(isinstance(x, dict) and "id" in x for x in a + b)
        if keyed:
            yield from _diff({x["id"]: x for x in a}, {x["id"]: x for x in b}, where)
        elif len(a) != len(b):
            yield where
        else:
            for i, (x, y) in enumerate(zip(a, b)):
                yield from _diff(x, y, f"{where}[{i}]")
    elif a != b:
        yield where


def _files(root) -> dict[str, bytes]:
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in sorted(root.rglob("*")) if p.is_file()}


def _unchecked(before, after) -> list[str]:
    """What differs between two versions that sample replay cannot check: anything in the
    scenario besides core.match params, removed match refs, and every file that is neither
    the scenario file nor a match template (glyph folders included)."""
    def dump(loaded):
        return _plain(loaded.scenario.model_dump(by_alias=True, exclude_defaults=True))
    out = list(_diff(dump(before), dump(after))) + _removed(before, after)
    covered = {Path(os.path.relpath(f, loaded.root)).as_posix()
               for loaded in (before, after) for _, _, p in _matches(loaded)
               for name in [p.template, *p.lookalikes] for f in loaded.templates.files(name)}
    old, new = _files(before.root), _files(after.root)
    for path in sorted(set(old) | set(new)):
        if old.get(path) == new.get(path) or ("/" not in path and path.endswith(".yaml")):
            continue
        if path not in covered:
            out.append(path)
    return out


def verify(auth, scenario: str, ref: str, since: int, max_frames: int) -> VerifyResult:
    draft = auth.load(scenario, ref)
    live = auth.load(scenario, "live")
    checks, skipped = _check_samples(auth, scenario, draft)
    missed = [c for c in checks if c.label == "should_match" and not c.passed]
    hits = [c for c in checks if c.label == "look_alike" and not c.passed]
    margins: dict[str, float] = {}
    for c in checks:
        if c.label == "should_match" and c.passed and c.margin is not None:
            margins[c.template] = min(margins.get(c.template, c.margin), c.margin)
    changed, identified, frames = [], 0, _frame_refs(auth, scenario, max_frames)
    for fref in frames:
        image = auth.ws.frame(fref)
        if image is None:
            continue
        a, b = _observe(live, image), _observe(draft, image)
        identified += b[0] is not None and not b[0].startswith("<error")
        if a != b:
            changed.append(FrameCheck(fref, a, b))
    since_loaded = auth.load(scenario, f"v{since}")
    why = []
    if not checks:
        bare = sorted({p.template for _, _, p in _matches(draft) if p.source is None})
        why.append("no samples for the templates this draft uses" + (f": {', '.join(bare)}" if bare else ""))
    for where, template in _changed_refs(since_loaded, draft):
        if where in skipped:
            why.append(f"changed ref cannot be checked alone: {where}")
            continue
        labels = {c.label for c in checks if c.where == where}
        if not labels and checks:
            why.append(f"no samples for {template} ({where})")
        elif labels and "should_match" not in labels:
            why.append(f"no should-match samples for {template} ({where})")
        elif labels and "look_alike" not in labels:
            why.append(f"no look-alikes for {template} ({where})")
    # A changed frame is informational: a fix is expected to change what the incident frame does.
    if unchecked := _unchecked(live, draft):
        more = f" and {len(unchecked) - 10} more" if len(unchecked) > 10 else ""
        why.append("changes verify cannot check: " + ", ".join(unchecked[:10]) + more)
    if missed:
        why.append(f"{len(missed)} should-match samples missed")
    if hits:
        why.append(f"{len(hits)} look-alikes matched")
    return VerifyResult(
        ref, since, len(checks), sum(c.passed for c in checks), missed, hits, margins,
        len(frames), identified, changed, _thresholds(since_loaded, draft), skipped,
        not why, "; ".join(why))
