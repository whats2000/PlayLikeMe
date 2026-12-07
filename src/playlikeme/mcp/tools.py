# PlayLikeMe - MCP server
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""What a coding agent may do: read, propose and verify, answer a handoff.
Nothing here makes a version live, pins one, runs a scenario or sends input.

Each tool is a plain function taking the authoring core first and returning a
list of content items, `{"type": "text", "text": ...}` or
`{"type": "image", "png": ...}`. Errors are one sentence, raised as ToolError."""
import base64
import binascii
import functools
import json
import logging

from mcp.server.fastmcp.exceptions import ToolError

from playlikeme.authoring.core import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.daemon.api import _NO_GIT
from playlikeme.daemon.frames import encode
from playlikeme.daemon.wire import to_json
from playlikeme.imageio import read_image
from playlikeme.scenario.load import ScenarioError
from playlikeme.store.git import DirtyRepo, GitMissing, StoreBroken, StoreError

log = logging.getLogger(__name__)

MAX_SIDE = 1280        # the long side of any image handed to an agent
MAX_IMAGES = 3         # images in one incident result; the other frames are listed by ref
MARK_PAD = 32          # context kept around a marked or evidence box
THUMB_SIDE = 256       # the long side of a sample thumbnail


def _one_line(text) -> str:
    lines = str(text).strip().splitlines()
    return lines[0] if lines else ""


def _errors(fn):
    """Every failure as one plain sentence; never a traceback or a store internal."""
    @functools.wraps(fn)
    def wrapper(*args, **kw):
        try:
            return fn(*args, **kw)
        except ToolError:
            raise
        except DirtyRepo as e:
            raise ToolError("the scenario folder has unsaved edits in: " + ", ".join(e.paths)) from None
        except GitMissing:
            raise ToolError(_NO_GIT) from None
        except StoreBroken as e:
            log.error("the scenario store failed", exc_info=e)
            raise ToolError("the scenario store failed") from None
        except (StoreError, ScenarioError) as e:
            raise ToolError(_one_line(e) or "the scenario store refused that") from None
        except Exception as e:
            log.error("internal error", exc_info=e)
            raise ToolError("internal error") from None
    return wrapper


def _text(text: str) -> dict:
    return {"type": "text", "text": text}


def _image(png: bytes) -> dict:
    return {"type": "image", "png": png}


def _dump(value) -> str:
    return json.dumps(to_json(value), ensure_ascii=False)


def _box(box) -> tuple[int, int, int, int]:
    if not (isinstance(box, (list, tuple)) and len(box) == 4
            and all(isinstance(v, int) and not isinstance(v, bool) for v in box)):
        raise ToolError("box must be four whole numbers")
    if box[2] <= 0 or box[3] <= 0:
        raise ToolError("box must have a positive width and height")
    return tuple(box)


def _frame(auth: Authoring, ref: str):
    try:
        img = auth.ws.frame(ref)
    except ValueError as e:
        if str(e).startswith("not a frame ref"):
            raise ToolError("that is not a frame reference") from None
        log.error("a kept frame could not be decoded: %s", ref, exc_info=e)
        raise ToolError("that frame could not be read") from None
    if img is None:
        raise ToolError("that frame is no longer kept")
    return img


def _encode(img, box=None, max_side=MAX_SIDE, pad=0) -> bytes:
    try:
        return encode(img, box, max_side, pad)
    except ValueError as e:
        raise ToolError(_one_line(e)) from None


def _mark_line(m: dict) -> str:
    return f"{m.get('label')} {m.get('template')}: box {list(m.get('box') or [])} on {m.get('frame')}"


# -- reading -------------------------------------------------------------------

@_errors
def list_scenarios(auth: Authoring) -> list[dict]:
    pending: dict[str, int] = {}
    for item in auth.pending():
        pending[item.scenario] = pending.get(item.scenario, 0) + 1
    lines = []
    for st in auth.status():
        running = st.run_status or "not running"
        lines.append(f"{st.id}: live version {st.live.live}, {running}, {pending.get(st.id, 0)} pending")
    return [_text("\n".join(lines) or "no scenarios")]


@_errors
def get_status(auth: Authoring) -> list[dict]:
    out = []
    for st in auth.status():
        live = st.live
        lines = [f"{st.id}: live version {live.live}"
                 + (f", version {live.going_live} going live" if live.going_live else "")
                 + (f", pinned at {live.pinned}" if live.pinned else "")]
        if st.run:
            lines.append(f"  run {st.run}: {st.run_status or 'no steps yet'}, state {st.state}")
        else:
            lines.append("  no run")
        if st.summary:
            lines.append(f"  {st.summary.time_ms} ms, {st.summary.stops} stops, "
                         f"time per state {_dump(st.summary.dwell_ms)}")
        for d in st.last_decisions:
            lines.append(f"  last decision: {d.get('event_id')} {d.get('outcome')}")
        out.append("\n".join(lines))
    return [_text("\n".join(out) or "no scenarios")]


@_errors
def get_scenario(auth: Authoring, id: str) -> list[dict]:
    view = auth.scenario(id)
    edges = "\n".join(f"  {a} --{e}--> {b}" for a, e, b in view.edges) or "  none"
    return [_text(f"scenario {view.id} ({view.ref})\n"
                  f"graph:\n{json.dumps(view.graph, ensure_ascii=False, indent=2)}\n"
                  f"transitions:\n{edges}\n"
                  f"yaml:\n{view.yaml}")]


@_errors
def get_step(auth: Authoring, run: str, seq: int) -> list[dict]:
    view = auth.step(run, seq)
    if view is None:
        raise ToolError(f"no step {seq} in run {run}")
    lines = [f"run {view.run} step {view.seq}: state {view.state}, version {view.version}"]
    if view.frame:
        lines.append(f"frame {view.frame}")
    for rule in view.rules:
        lines.append(f"rule {rule.get('event_id')} ({rule.get('kind')}): {rule.get('outcome')}")
        blocker = rule.get("blocker")
        for c in rule.get("conditions") or []:
            first = "  <- first blocker" if c.get("index") == blocker else ""
            lines.append(f"  {c.get('index')}. {c.get('node')}"
                         + (f" as {c['as']}" if c.get("as") else "")
                         + f": {c.get('check')}, value {c.get('value')}, "
                           f"score {c.get('score')} vs bar {c.get('bar')}, region {c.get('region')}{first}")
    lines.append("fired: " + (", ".join(view.fired) or "nothing"))
    lines.append("memory: " + _dump(view.values or {}))
    return [_text("\n".join(lines))]


def _region(row: dict):
    r = row.get("region")
    if isinstance(r, dict) and all(isinstance(r.get(k), (int, float)) for k in "xywh"):
        return tuple(int(r[k]) for k in "xywh")
    return None


@_errors
def get_incident(auth: Authoring, id: str) -> list[dict]:
    """The text, then at most three images: each mark's region, then each evidence
    region on the pause frame, then whole frames, newest first; all capped in size."""
    view = auth.incident(id)
    last = view.frames[-1] if view.frames else None
    lines = [f"incident {view.id} ({view.kind}): {view.reason}",
             f"state {view.state}, expected {view.expected}",
             f"scenario version {view.version} (load {view.scenario_version})"]
    lines.append("evidence:" if view.evidence else "evidence: none")
    for row in view.evidence:
        lines.append(f"  {row.get('node')}: score {row.get('score')} vs bar {row.get('bar')}, "
                     f"region {list(_region(row)) if _region(row) else None}"
                     + (f", {row['note']}" if row.get("note") else ""))
    crops: list[tuple[str, tuple | None]] = []
    for fb in view.feedback:
        lines.append(f"feedback by {fb.get('by')}: {fb.get('note')}")
        for m in fb.get("marks") or []:
            lines.append("  mark " + _mark_line(m))
            if m.get("frame") and m.get("box"):
                crops.append((m["frame"], tuple(m["box"])))
    if last is not None:
        crops += [(last, r) for r in map(_region, view.evidence) if r is not None]
    crops += [(ref, None) for ref in reversed(view.frames)]  # then whole frames, newest first
    lines.append("frames: " + (", ".join(view.frames) or "none"))
    if view.frames_after:
        lines.append("frames after: " + ", ".join(view.frames_after))
    images, shown = [], []
    for ref, box in crops:
        if len(images) == MAX_IMAGES:
            break
        if (ref, box) in shown:
            continue
        try:
            img = auth.ws.frame(ref)
            png = None if img is None else encode(img, box, MAX_SIDE, MARK_PAD if box else 0)
        except ValueError:
            png = None  # a frame gone or a box outside it costs only its own image
        if png is not None:
            images.append(_image(png))
            shown.append((ref, box))
    lines.append("images: " + (", ".join(f"{r} box {list(b)}" if b else f"{r} whole" for r, b in shown)
                               or "none"))
    return [_text("\n".join(lines)), *images]


@_errors
def get_frame(auth: Authoring, ref: str, box=None) -> list[dict]:
    box = None if box is None else _box(box)
    return [_image(_encode(_frame(auth, ref), box))]


@_errors
def get_samples(auth: Authoring, scenario: str, template: str, limit: int = 8) -> list[dict]:
    views = auth.samples(scenario, template)
    lines, images = [], []
    for v in views:
        s = v.sample
        lines.append(f"{s.id}: {s.label} by {s.source}, score {v.score}, box {list(s.box)} on {s.origin}")
        if len(images) < max(0, limit):
            crop = read_image(s.crop_file) if s.crop_file.is_file() else None
            if crop is not None:
                images.append(_image(_encode(crop, max_side=THUMB_SIDE)))
    return [_text("\n".join(lines) or f"no samples for {template}"), *images]


@_errors
def get_handoffs(auth: Authoring) -> list[dict]:
    items = sorted(auth.handoffs(mark_seen=True), key=lambda h: h.id, reverse=True)
    blocks = []
    for h in items:
        about = f"incident {h.incident}" if h.incident else "a free message"
        lines = [f"handoff {h.id} ({h.state}, {h.added}) about {about}"
                 + (f" in {h.scenario}" if h.scenario else "")]
        if h.prompt:
            lines.append(f"prompt: {h.prompt}")
        lines.append(f"note: {h.note}")
        for m in h.marks:
            lines.append(f"  mark {m.label} {m.template}: box {list(m.box)} on {m.frame}")
        if h.context is not None:
            lines.append("context: " + json.dumps(h.context, ensure_ascii=False))
        if h.reply:
            lines.append(f"reply: {h.reply}")
        if h.draft:
            lines.append(f"answered by {h.draft}")
        blocks.append("\n".join(lines))
    return [_text("\n\n".join(blocks) or "no handoffs")]


# -- authoring -----------------------------------------------------------------

def _patch(raw) -> dict:
    if not isinstance(raw, dict):
        raise ToolError("patch must be an object of paths")
    out = {}
    for path, content in raw.items():
        if content is None or isinstance(content, str):
            out[path] = content
        elif isinstance(content, dict) and set(content) == {"base64"} and isinstance(content["base64"], str):
            try:
                out[path] = base64.b64decode(content["base64"], validate=True)
            except (binascii.Error, ValueError):
                raise ToolError(f"{path} is not valid base64") from None
        else:
            raise ToolError(f"{path} must be text, {{\"base64\": ...}} or null")
    return out


def _verify_text(result) -> str:
    r = result
    lines = [f"verify {r.draft} since version {r.since}: "
             + ("proven" if r.proven else f"not proven ({r.why_not})"),
             f"samples {r.samples_passed}/{r.samples_checked} passed, "
             f"frames {r.frames_identified}/{r.frames_checked} identified"]
    for label, items in (("missed", r.missed), ("look-alike hits", r.look_alike_hits),
                         ("changed", r.changed), ("thresholds", r.thresholds)):
        if items:
            lines.append(f"{label}: {_dump(items)}")
    if r.min_margin:
        lines.append(f"min margin: {_dump(r.min_margin)}")
    if r.skipped:
        lines.append("skipped: " + ", ".join(r.skipped))
    return "\n".join(lines)


@_errors
def propose_change(auth: Authoring, scenario: str, patch: dict, reason: str,
                   incident: str | None = None, agent_name: str = "agent") -> list[dict]:
    ref = auth.propose(scenario, _patch(patch), reason, Author("agent", agent_name or "agent"), incident)
    try:
        summary = verify(auth, scenario, ref)[0]["text"]
    except ToolError as e:  # the draft is made: say so, and why it is unverified
        summary = f"verify failed: {e}"
    return [_text(f"proposed {ref}; the author decides whether it goes live\n{summary}")]


@_errors
def verify(auth: Authoring, scenario: str, draft: str) -> list[dict]:
    return [_text(_verify_text(auth.verify(scenario, draft)))]


@_errors
def reply_handoff(auth: Authoring, id: int, text: str) -> list[dict]:
    auth.reply_handoff(id, text)
    return [_text("ok")]
