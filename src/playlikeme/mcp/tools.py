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
from datetime import datetime

from mcp.server.fastmcp.exceptions import ToolError

from playlikeme.authoring import tools as authoring_tools
from playlikeme.mcp import handoff_text, span
from playlikeme.authoring.core import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.daemon.errors import error_sentence, one_line as _one_line
from playlikeme.daemon.frames import encode
from playlikeme.daemon.wire import to_json
from playlikeme.imageio import read_image
from playlikeme.scenario.launch import resolve, view_for, with_choice
from playlikeme.scenario.run_settings import differing, own, usable
from playlikeme.store.git import StoreError
from playlikeme.store.handoffs import subject
from playlikeme.store.marks import Mark

log = logging.getLogger(__name__)

MAX_SIDE = 1280        # the long side of a crop handed to an agent
WHOLE_SIDE = 960       # the long side of a whole frame (no crop): smaller, as it is mostly context
MAX_IMAGES = 3         # images in one incident result; the other frames are listed by ref
MARK_PAD = 32          # context kept around a marked or evidence box
THUMB_SIDE = 256       # the long side of a mark's thumbnail
TRACE_LINES = 10       # trace entries shown before an incident's pause
MAX_HANDOFFS = 20      # handoffs shown at once, newest first
MAX_MARKS = 16         # mark crops in one get_marks result
DEPRECATED_REPLY = ("Deprecated: the author does not see this text in the panel. Tell them in the chat; "
                    "end items with close_item or propose_change(item=).")
CONTEXT_TEXT = 4096    # bytes of a handoff's context shown; the rest is cut


def _errors(fn):
    """Every failure as one plain sentence; never a traceback or a store internal."""
    @functools.wraps(fn)
    def wrapper(*args, **kw):
        try:
            return fn(*args, **kw)
        except ToolError:
            raise
        except Exception as e:
            raise ToolError(error_sentence(e, log)[1]) from None
    return wrapper


# a scenario from somewhere else, until the person trusts it; no tool here does that for them
NOT_TRUSTED = "not trusted yet (only the author can trust it, in the panel; until then it cannot run or be tested)"


def _text(text: str) -> dict:
    return {"type": "text", "text": text}


def _image(png: bytes) -> dict:
    return {"type": "image", "png": png}


def _cut(text: str, max_bytes: int) -> str:
    """`text` cut to at most `max_bytes` UTF-8 bytes, marked when it was cut."""
    raw = text.encode("utf-8")
    if len(raw) <= max_bytes:
        return text
    return raw[:max_bytes].decode("utf-8", errors="ignore") + " (truncated)"


def _dump(value) -> str:
    return json.dumps(to_json(value), ensure_ascii=False)


def _whole(value, what: str) -> int:
    """A whole number from an int or its decimal text; anything else is one sentence."""
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    if isinstance(value, str) and value.strip().lstrip("-").isdigit():
        return int(value)
    raise ToolError(f"{what} must be a whole number")


def _box(box) -> tuple[int, int, int, int]:
    if not (isinstance(box, (list, tuple)) and len(box) == 4):
        raise ToolError("box must be four whole numbers")
    try:
        box = tuple(_whole(v, "box") for v in box)
    except ToolError:
        raise ToolError("box must be four whole numbers") from None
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


def _encode(img, box=None, max_side=None, pad=0) -> bytes:
    if max_side is None:
        max_side = WHOLE_SIDE if box is None else MAX_SIDE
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
        lines.append(f"{st.id}: live version {st.live.live}, {running}, {pending.get(st.id, 0)} pending"
                     + ("" if st.trusted else f", {NOT_TRUSTED}"))
    return [_text("\n".join(lines + _inbox_line(auth)) or "no scenarios")]


def _inbox_line(auth: Authoring) -> list[str]:
    """`inbox: N waiting (M not read)` when anything waits, so an agent that looks at the engine
    learns of a pile."""
    waiting, unread = auth.inbox_counts()
    return [f"inbox: {waiting} waiting ({unread} not read)"] if waiting else []


def _set_here(auth: Authoring, scenario: str) -> list[str]:
    """What the author set in the start box on this computer: runtime values, above the scenario's own
    and not in its file, so an agent that reads only the file would not know of them."""
    choice, run = auth.ws.launch_choice(scenario), auth.ws.run_choice(scenario)
    if not choice and not run:
        return []
    try:
        s = auth.look(scenario).scenario
    except StoreError:
        return []
    own, now, out = resolve(s), with_choice(resolve(s), choice), []
    if now.window != own.window:
        (w, h), scale = view_for(s, choice)
        frames = f"frames of {w}x{h} at scale {scale:g}" if scale else "frames of that size times the display's scaling"
        out.append(f"window {now.window[0]}x{now.window[1]} CSS px, so a run started now has {frames} "
                   f"(the scenario's: {own.window[0]}x{own.window[1]})")
    if now.url != own.url:
        out.append(f"page {now.url} (the scenario's: {own.url or 'none'})")
    out += [f"{_run_words(k, here)} (the scenario's: {theirs})" for k, (here, theirs) in differing(s, run).items()]
    return [f"set on this computer, above the scenario's own: {'; '.join(out)}"] if out else []


def _run_words(name: str, ms: int) -> str:
    return f"{name} {ms}" + (", so a run never gives way to the person at the computer" if ms == 0 else "")


def _not_used_here(auth: Authoring, scenario: str, ref: str) -> str:
    """A line for each run setting the draft changes while this computer has its own: the agent would
    otherwise wait for a change that does nothing here."""
    here = usable(auth.ws.run_choice(scenario))
    if not here:
        return ""
    was, now = own(auth.look(scenario).scenario), own(auth.look(scenario, ref).scenario)
    return "".join(f"\n{k} {now[k]} of this draft is not used on this computer: the author set {v} here, above the "
                   "scenario's own. Tell them." for k, v in here.items() if now[k] != was[k] and now[k] != v)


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
        if not st.trusted:
            lines.append(f"  {NOT_TRUSTED}, from {st.source}")
        lines += [f"  {line}" for line in _set_here(auth, st.id)]
        for d in st.last_decisions:
            lines.append(f"  last decision: {d.get('event_id')} {d.get('outcome')}")
        out.append("\n".join(lines))
    return [_text("\n".join(out + _inbox_line(auth)) or "no scenarios")]


@_errors
def get_scenario(auth: Authoring, id: str) -> list[dict]:
    view = auth.scenario(id)
    edges = "\n".join(f"  {a} --{e}--> {b}" for a, e, b in view.edges) or "  none"
    here = "".join(f"{line}\n" for line in _set_here(auth, id))
    return [_text(f"scenario {view.id} ({view.ref})\n{here}"
                  f"graph:\n{json.dumps(view.graph, ensure_ascii=False, indent=2)}\n"
                  f"transitions:\n{edges}\n"
                  f"yaml:\n{view.yaml}")]


@_errors
def get_step(auth: Authoring, run: str, seq: int | str) -> list[dict]:
    seq = _whole(seq, "seq")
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


def _joined(*parts) -> str:
    """The parts that hold a value, joined; empty ones are left out, not shown as None."""
    return ", ".join(p for p in parts if p)


def _trace_line(e: dict) -> str:
    detail = e.get("detail") or {}
    return ("  " + _joined(f"step {e.get('seq')}", f"{e.get('t_ms')} ms",
                           e.get("state") and f"state {e['state']}", e.get("kind"))
            + (" " + json.dumps(detail, ensure_ascii=False, default=str) if detail else ""))


def _num(v) -> str:
    return f"{v:.3f}" if isinstance(v, float) else str(v)


def _evidence_line(row: dict, frame: str | None) -> str:
    region = _region(row)
    score = row.get("score")
    return "  " + _joined(
        row.get("node"),
        score is not None and (f"score {_num(score)}"
                               + (f" vs bar {_num(row['bar'])}" if row.get("bar") is not None else "")),
        region and f"region {list(region)}" + (f" on {frame}" if frame else ""),
        row.get("note"))


@_errors
def get_incident(auth: Authoring, id: str) -> list[dict]:
    """The text, then at most three images: each mark's region, then each evidence
    region on the pause frame, then whole frames, newest first. Crops are at most
    1280 px on the long side, whole frames 960 px. Then the span from the last
    recognised step to the pause (mcp/span.py): its start, each frame that changed and
    its end, each after a line, the click drawn on the copy sent."""
    view = auth.incident(id)
    last = view.frames[-1] if view.frames else None
    lines = [f"incident {view.id}" + (f" ({view.kind})" if view.kind else "") + f": {view.reason}"]
    lines += [x for x in (
        _joined(view.mode and f"mode {view.mode}", view.state and f"state {view.state}",
                view.expected and f"expected {view.expected}"),
        _joined(view.version is not None and f"scenario version {view.version}",
                view.scenario_version and f"load {view.scenario_version}"),
        view.nodes and "nodes: " + ", ".join(f"{k} {v}" for k, v in sorted(view.nodes.items())),
    ) if x]
    if view.evidence:
        lines.append("evidence:")
        lines += [_evidence_line(row, last) for row in view.evidence]
    if view.trace:
        lines.append(f"trace: (last {min(len(view.trace), TRACE_LINES)} of {len(view.trace)})")
        lines += [_trace_line(e) for e in view.trace[-TRACE_LINES:]]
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
    if view.frames:
        lines.append("frames: " + ", ".join(view.frames))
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
            png = None if img is None else encode(img, box, MAX_SIDE if box else WHOLE_SIDE,
                                                  MARK_PAD if box else 0)
        except ValueError:
            png = None  # a frame gone or a box outside it costs only its own image
        if png is not None:
            images.append(_image(png))
            shown.append((ref, box))
    if shown:
        lines.append("images: " + ", ".join(f"{r} box {list(b)}" if b else f"{r} whole" for r, b in shown))
    story = _span(auth, view.story)
    if view.story:
        lines.append("span (from the last recognised step to the pause):")
        lines += ["  " + x for x in span.story_lines(view.story)]
        lines.append("span images follow, each after its line")
    return [_text("\n".join(lines)), *images, *story]


def _run_of(steps: list[dict]) -> str | None:
    ref = next((s["frame"] for s in steps if (s.get("frame") or "").startswith("run/")), None)
    return ref.split("/")[1] if ref else None


def _span(auth: Authoring, steps: list[dict]) -> list[dict]:
    """An incident span's pictures, each after its line (mcp/span.py)."""
    def frame_of(ref):
        try:
            return auth.ws.frame(ref)
        except ValueError:
            return None
    return span.span_items(steps, frame_of, _encode, _run_of(steps))


@_errors
def get_frame(auth: Authoring, ref: str, box=None) -> list[dict]:
    """A crop is at most 1280 px on its long side; a whole frame 960 px."""
    box = None if box is None else _box(box)
    return [_image(_encode(_frame(auth, ref), box))]


@_errors
def get_marks(auth: Authoring, scenario: str, template: str, limit: int | str = 8,
              include_archived: bool = True) -> list[dict]:
    limit = min(_whole(limit, "limit"), MAX_MARKS)
    views = [v for v in auth.marks(scenario, template) if include_archived or not v.sample.archived]
    lines, images = [], []
    for v in views:
        s = v.sample
        came = s.via["kind"] + (f" {s.via['handoff']}" if s.via.get("handoff") is not None else "") + \
            (f" draft {s.via['draft']}" if s.via.get("draft") is not None else "")
        lines.append(f"{s.id}: {s.label} by {s.source}, score {v.score} (bar {v.bar}), box {list(s.box)} on {s.origin}, "
                     f"from {came}, at {s.added}, frame mark/{scenario}/{template}/{s.frame_id}"
                     + (f", archived (left out of verify) at {s.archived_at}" if s.archived else ""))
        if len(images) < max(0, limit):
            crop = read_image(s.crop_file) if s.crop_file.is_file() else None
            if crop is not None:
                images.append(_image(_encode(crop, max_side=THUMB_SIDE)))
    return [_text("\n".join(lines) or f"no marks for {template}"), *images]


get_samples = get_marks   # its old name: agents that still call it keep working


def _on_mark(fn, scenario: str, template: str, mark: str, *args):
    try:
        return fn(scenario, template, mark, *args)
    except KeyError:
        raise ToolError(f"no mark {mark} on {template}") from None


@_errors
def add_mark(auth: Authoring, scenario: str, template: str, frame: str, box, label: str, item=None) -> list[dict]:
    """Keep a box of a recorded frame as a mark; answers its score, whether live gets it right, and
    the crop, so a wrong box shows at once."""
    ref = str(frame)
    _frame(auth, ref)   # a bad ref or a frame that is gone, said as get_frame says it
    mark = Mark(ref, _box(box), label, template)
    item = None if item is None else _whole(item, "item")
    try:
        v = auth.agent_mark(scenario, mark, item)
    except ValueError as e:   # a wrong label, box or template name, which the agent can put right
        raise ToolError(_one_line(e)) from None
    s = v.sample
    if v.score is None:
        how = "it has no score on the live version (the box is smaller than the template, or live has no such template)"
    elif v.bar is None:
        how = f"score {v.score:.3f}, no bar on the live version"
    else:
        right = v.score >= v.bar if s.label == "should_match" else v.score < v.bar
        how = f"score {v.score:.3f}, bar {v.bar}: the live version gets it {'right' if right else 'wrong'}"
    crop = read_image(s.crop_file)
    return [_text(f"kept {s.id} on {template} as {s.label}; {how}. Every draft is checked against it now. "
                  "Tell the author in the chat what you kept and as what: they can change it in the panel."),
            *([_image(_encode(crop, max_side=THUMB_SIDE))] if crop is not None else [])]


@_errors
def relabel_mark(auth: Authoring, scenario: str, template: str, mark: str, label: str) -> list[dict]:
    """As the panel's label menu: should_match or look_alike."""
    _on_mark(auth.relabel_mark, scenario, template, mark, label)
    return [_text(f"{mark} on {template} is now {label}")]


@_errors
def archive_mark(auth: Authoring, scenario: str, template: str, mark: str) -> list[dict]:
    _on_mark(auth.archive_mark, scenario, template, mark, True)
    return [_text(f"{mark} on {template} is archived: verify leaves it out until it is taken back")]


@_errors
def restore_mark(auth: Authoring, scenario: str, template: str, mark: str) -> list[dict]:
    _on_mark(auth.archive_mark, scenario, template, mark, False)
    return [_text(f"{mark} on {template} is taken back: every draft is checked against it again")]


@_errors
def delete_mark(auth: Authoring, scenario: str, template: str, mark: str) -> list[dict]:
    _on_mark(auth.delete_mark, scenario, template, mark)
    return [_text(f"deleted {mark} on {template} for good, with its frame when no other mark is on it")]


@_errors
def get_handoffs(auth: Authoring, include_answered: bool = False) -> list[dict]:
    """Deprecated (get_inbox). The newest 20 handoffs still waiting, or dealt with ones too, in
    the older state words. Marks the ones shown read; the others keep their state."""
    items = [h for h in auth.handoffs(mark_seen=False)
             if h.kind == "handoff" and h.state != "withdrawn" and (include_answered or h.waiting)]
    items = sorted(items, key=lambda h: h.id, reverse=True)[:MAX_HANDOFFS]
    auth.mark_handoffs_seen([h.id for h in items])
    blocks = []
    for h in items:
        try:
            blocks.append(_handoff_block(auth, h))
        except Exception as e:   # one malformed handoff never hides the others
            log.exception("handoff %s could not be written out", h.id)
            blocks.append(f"handoff {h.id} ({h.legacy_state}, {h.added}) could not be written out "
                          f"({type(e).__name__}); its words:\n{h.prompt or h.note}")
    return [_text("\n\n".join(blocks) or "no open handoffs")]


def _handoff_block(auth: Authoring, h, legacy: bool = True) -> str:
    """One handoff as get_handoffs lists it; get_inbox(id) gives it without the older lines
    (state words, a reply, "answered by")."""
    if handoff_text.is_pointed(h.context):
        return handoff_text.render(auth, h)
    about = f"incident {h.incident}" if h.incident else "a free message"
    lines = [f"handoff {h.id} ({h.legacy_state if legacy else h.state}, {h.added}) about {about}"
             + (f" in {h.scenario}" if h.scenario else "")]
    # The panel's prompt is the handoff's text, as 預覽 showed it; the daemon only writes in the
    # id the handoff got, and lists after it the images the prompt does not name.
    prompt = handoff_text.with_id(h, h.prompt) if h.prompt else None
    if prompt:
        lines.append(f"prompt: {prompt}")
    if not handoff_text.repeats(h.note, h.prompt):   # the panel's prompt carries the words
        lines.append(f"note: {h.note}")
    for m in h.marks:
        lines.append(f"  mark {m.label} {m.template}: box {list(m.box)} on {m.frame}")
    if h.context is not None:
        lines.append("context: " + _cut(json.dumps(h.context, ensure_ascii=False), CONTEXT_TEXT))
    lines += [f'image: get_handoff_image({h.id}, "{name}") - {what}'
              for name, (what, _) in handoff_text.images(h).items()
              if f'get_handoff_image({h.id}, "{name}")' not in (prompt or "")]
    if legacy and h.reply:
        lines.append(f"reply: {h.reply}")
    if legacy and h.draft:
        lines.append(f"answered by {h.draft}")
    return "\n".join(lines)


# -- the agent's inbox -----------------------------------------------------------

def _age(auth: Authoring, added: str) -> str:
    try:
        then = datetime.fromisoformat(added)
        now = auth.clock.local_now()
        if (then.tzinfo is None) != (now.tzinfo is None):
            then, now = then.replace(tzinfo=None), now.replace(tzinfo=None)
        m = int((now - then).total_seconds() // 60)
    except (TypeError, ValueError):
        return added
    if m < 1:
        return "just now"
    if m < 60:
        return f"{m} min ago"
    if m < 48 * 60:
        return f"{m // 60} h ago"
    return f"{m // (24 * 60)} d ago"


def _subject(h) -> str:
    if h.kind == "returned":
        why = " ".join(h.note.split())
        head = f"draft {h.returned} of {h.scenario} sent back"
        return f'{head}: "{why}"' if why else f"{head}, no reason given: ask the author in the chat"
    return subject(h)


def _inbox_row(auth: Authoring, h) -> str:
    state = h.state + (f" ({h.draft} of {h.made_in or h.scenario})" if h.state == "drafted" else "")
    tail = (f" in place of item {h.replaces}" if h.replaces is not None else
            f" follows item {h.follows}" if h.follows is not None else "")
    if h.replaced_by is not None:
        tail += f", replaced by item {h.replaced_by}"
    return f"#{h.id} {h.kind} {state} {_age(auth, h.added)} {_subject(h)}{tail}"


def _how_to_end(id) -> str:
    return (f"End it with propose_change(..., item={id}) or close_item({id}), and tell the author in "
            "the chat what you did; where it is unclear, ask them in the chat first.")


def _returned_block(auth: Authoring, h) -> str:
    ref = f"draft/{h.returned}"
    why = " ".join(h.note.split())
    lines = [f"item {h.id} ({h.state}, {h.added}): the author sent {ref} of {h.scenario} back",
             f'reason: "{why}"' if why else
             "reason: none given: ask the author in the chat why, before changing it again"]
    try:
        doc = auth.draft_changes(h.scenario, ref, "en")
        lines.append(f"title: {doc['title']}")
        lines.append(f"{len(doc['changes'])} changes in: {', '.join(doc['places']) or 'nothing'} "
                     f"(get_draft_changes(\"{h.scenario}\", \"{ref}\") shows them)")
    except Exception:   # the draft is gone: the item says what it was about
        lines.append(f"{ref} is no longer kept")
    if h.prompt:   # sent from the panel's composer: its text, with the marks and where the author was
        lines.append(f"prompt: {handoff_text.with_id(h, h.prompt)}")
    lines.append(f"edit it and propose again (propose_change(..., item={h.id})), restore_draft(..., item={h.id}) "
                 f"or delete_draft(..., item={h.id})")
    return "\n".join(lines)


@_errors
def get_inbox(auth: Authoring, id=None, include_all: bool = False) -> list[dict]:
    """Without `id`: one line per waiting item, oldest first (`include_all`: every item kept).
    With `id`: the item whole; a new one becomes read. Text only: images by get_handoff_image."""
    if id is None:
        items = auth.inbox(include_all=bool(include_all))
        if not items:
            return [_text("nothing waits" if not include_all else "the inbox is empty")]
        rows = [_inbox_row(auth, h) for h in items]
        return [_text("\n".join(rows + ["Read one whole with get_inbox(id); end each with "
                                        "propose_change(..., item=id) or close_item(id)."]))]
    iid = _whole(id, "id")
    h = auth.item(iid)
    if h is None:
        raise ToolError(f"no item {iid}")
    if h.state == "withdrawn" and h.replaced_by is not None:
        return [_text(f"item {iid} was replaced by item {h.replaced_by}: work on item {h.replaced_by}")]
    if h.state == "withdrawn":
        return [_text(f"item {iid} was withdrawn by the author: do not act on it")]
    h = auth.read_item(iid)
    body = _returned_block(auth, h) if h.kind == "returned" else \
        f"item {h.id}, " + _handoff_block(auth, h, legacy=False)
    # what the original was (a rewritten draft sent back is a plain handoff; the original only
    # points back at this one)
    was = h.replaces if h.replaces is not None else h.follows
    if was is not None:
        orig = auth.item(was)
        body += (f"\nit {'replaces' if h.replaces is not None else 'follows'} item {was}, which the author rewrote"
                 + (f": {subject(orig)}" if orig is not None else ""))
    if h.state == "drafted":
        return [_text(body + f"\nalready drafted: {h.draft} of {h.made_in or h.scenario}")]
    if h.state == "ended":
        return [_text(body + "\nalready ended")]
    return [_text(body + "\n" + _how_to_end(h.id))]


@_errors
def close_item(auth: Authoring, id) -> list[dict]:
    """End a waiting item with no draft."""
    iid = _whole(id, "id")
    auth.close_item(iid)
    return [_text(f"item {iid} ended. Tell the author in the chat what you did.")]


@_errors
def get_handoff_image(auth: Authoring, id: int | str, which: str) -> list[dict]:
    """One image a handoff lists: "mark <n>" (or an older handoff's "screenshot"). A mark that
    stands for an incident's span is several images, each after a line saying what it is."""
    hid = _whole(id, "id")
    h = auth.item(hid)
    if h is None:
        raise ToolError(f"no item {hid}")
    found = handoff_text.images(h).get(str(which).strip())
    if found is None:
        raise ToolError(f'no image "{which}" in item {hid}')
    if found[1][0] == "span":
        _, incident, frame, n = found[1]
        try:
            steps = auth.incident(incident).story
        except Exception:
            steps = []
        if steps:
            head = f"incident {incident}: " + " / ".join(span.story_lines(steps)[:1])
            return [_text(head), *_span(auth, steps)]
        # the incident (or its run's log) is gone: the frame the mark was made on, as a whole mark
        found = (found[0], ("whole", frame, n))
        if not isinstance(frame, str):
            raise ToolError(f"incident {incident} is no longer kept")
        return [_text(f"incident {incident} is no longer kept; this is its last frame"),
                _image(handoff_text.image_bytes(h, found[1], lambda r: _frame(auth, r), _encode,
                                                auth.handoff_shot, auth.handoff_pic))]
    return [_image(handoff_text.image_bytes(h, found[1], lambda r: _frame(auth, r), _encode,
                                            auth.handoff_shot, auth.handoff_pic))]


# -- authoring -----------------------------------------------------------------

def _patch(raw) -> dict:
    # Deliberately simpler than the API's {"text": ...} form: an agent writes text, so a
    # path maps to its new text, {"base64": ...} for binary content, or null to delete it.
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


def _draft_ref(draft) -> str:
    """A draft as `draft/<n>`, from n, "n" or "draft/<n>"."""
    text = str(draft).strip()
    n = text.removeprefix("draft/")
    if isinstance(draft, bool) or not n.isdigit():
        raise ToolError(f"draft must be a number or draft/<n>, not {draft!r}")
    return f"draft/{int(n)}"


@_errors
def propose_change(auth: Authoring, scenario: str, patch: dict, reason: str,
                   incident: str | None = None, agent_name: str = "agent", replaces=None,
                   item=None) -> list[dict]:
    old = None if replaces is None else int(_draft_ref(replaces).split("/")[1])
    iid = None if item is None else _whole(item, "item")
    ref = auth.propose(scenario, _patch(patch), reason, Author("agent", agent_name or "agent"), incident, old, iid)
    try:
        summary = verify(auth, scenario, ref)[0]["text"]
    except ToolError as e:  # the draft is made: say so, and why it is unverified
        summary = f"verify failed: {e}"
    moved = "" if old is None else f"; draft/{old} is in the archive, replaced by it"
    dealt = "" if iid is None else f"; item {iid} drafted (tell the author in the chat)"
    return [_text(f"proposed {ref}{moved}{dealt}; the author decides whether it goes live"
                  f"{_not_used_here(auth, scenario, ref)}\n{summary}")]


@_errors
def restore_draft(auth: Authoring, scenario: str, draft, item=None) -> list[dict]:
    """Take an archived draft back to waiting for the author, as the panel's Take back."""
    ref = _draft_ref(draft)
    iid = None if item is None else _whole(item, "item")
    auth.restore(scenario, ref, iid, by="agent")
    dealt = "" if iid is None else f"; item {iid} drafted (tell the author in the chat)"
    return [_text(f"{ref} is waiting for the author again{dealt}")]


@_errors
def delete_draft(auth: Authoring, scenario: str, draft, item=None) -> list[dict]:
    """Delete an archived draft for good, as the panel's Delete for good."""
    ref = _draft_ref(draft)
    iid = None if item is None else _whole(item, "item")
    auth.delete_draft(scenario, ref, iid, by="agent")
    dealt = "" if iid is None else f"; item {iid} ended (tell the author in the chat)"
    return [_text(f"deleted {ref} for good: its branch and trial results are gone{dealt}")]


def _archive_line(d) -> str | None:
    """Where an archived draft is, and why, for the agent."""
    if not d.archived:
        return None
    if d.replaced_by is not None:
        return f"in the archive: replaced by draft/{d.replaced_by} (restore_draft takes it back, delete_draft deletes it)"
    note = str((d.reject or {}).get("note") or "").strip()
    said = f'"{note}"' if note else "no reason given (ask the author why before changing it again)"
    return f"in the archive: sent back by the author: {said} (restore_draft takes it back, delete_draft deletes it)"


@_errors
def verify(auth: Authoring, scenario: str, draft: str) -> list[dict]:
    return [_text(_verify_text(auth.verify(scenario, draft)))]


@_errors
def get_draft_changes(auth: Authoring, scenario: str, draft: str) -> list[dict]:
    """The list the author sees when reviewing a draft: what it changes against the live version."""
    doc = auth.draft_changes(scenario, draft, "en")
    v = doc["against"]["version"]
    out = [f"{doc['ref']} against " + (f"v{v}, the version it was made from" if doc["conflict"] else
                                       f"live v{v}" + (" (made from an older version; shown on top of the live one, as it goes live)"
                                                       if doc["stale"] else "")),
           *([f"it cannot go live: {doc['conflict']['text']}"] if doc["conflict"] else []),
           f"title: {doc['title']}"]
    if line := _archive_line(auth.draft(scenario, doc["ref"])):
        out.insert(1, line)
    if doc["why"]:
        out.append(f"why: {doc['why']}")
    v = doc["verify"]
    out.append(f"verification: {v['checked']} kept frames checked, {v['changed']} decisions differ" if v
               else "verification: not verified yet (verify runs it)")
    out.append(f"{len(doc['changes'])} changes in: {', '.join(doc['places']) or 'nothing'}")
    for c in doc["changes"]:
        out.append(f"{c['n']}. {c['summary']['text']}  [{c['path']}]")
        for kind, text in c["raw"].get("lines", ()):   # a picture has none
            out.append(f"     {kind}{text}")
        if c["hits"]:
            out.append("     decides differently on " + ", ".join(h["frame"] for h in c["hits"]))
    if doc["unattributed"]:
        out.append("frames that decide differently with no change to explain them: "
                   + ", ".join(h["frame"] for h in doc["unattributed"]))
    return [_text("\n".join(out))]


@_errors
def reply_handoff(auth: Authoring, id: int | str, text: str) -> list[dict]:
    """Deprecated: ends the item; its text is kept for older readers and shown to nobody."""
    auth.reply_handoff(_whole(id, "id"), text)
    return [_text(DEPRECATED_REPLY)]


def _rec_line(r: dict) -> str:
    score = f" {_num(r['score'])}/{_num(r['bar'])}" if r.get("score") is not None else ""
    value = f" value {r['value']}" if r.get("value") is not None and r.get("score") is None else ""
    box = f" at {r['region']}" if r.get("region") else ""
    return f"  {r['where']} {r['node']}: {r['check']}{score}{value}{box}"


@_errors
def identify_frame(auth: Authoring, scenario: str, frame: str) -> list[dict]:
    lines = []
    for s in authoring_tools.identify(auth, scenario, frame):
        lines.append(f"{s['state']}: {s['check']}")
        lines += [_rec_line(r) for r in s["conditions"]]
    return [_text("\n".join(lines))]


@_errors
def test_node(auth: Authoring, scenario: str, frame: str, where: str, params: dict | None = None) -> list[dict]:
    rows = authoring_tools.test_node(auth, scenario, frame, where, params)
    return [_text("\n".join(_rec_line(r) for r in rows))]


@_errors
def cut_template(auth: Authoring, scenario: str, frame: str, box, template: str) -> list[dict]:
    c = authoring_tools.cut(auth, scenario, frame, list(_box(box)), template)
    patch = json.dumps({c["file"]: {"base64": c["png"]}})
    return [_image(base64.b64decode(c["png"])),
            _text(f"cut {c['template']} as {c['file']} from {frame} box {c['box']}; "
                  f"search region {c['region']}\npatch: {patch}\n"
                  "Pass that patch to propose_change (with any region change) to make it a draft.")]
