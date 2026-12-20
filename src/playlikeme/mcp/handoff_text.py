# PlayLikeMe - MCP server
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A handoff made by pointing at things in the panel, written for the agent in one
fixed format of XML sections: the context (where the author was, the review, the step
around it, the images it may read, the calls that check it), then the author's request
with the marks it does not mention, then the rules the agent works under.

The author's words may carry mentions: `[[mark N]]` stands where the panel showed the
@圖片N chip. Each is written in place as `@imageN (what it points at; how to see it)`,
so the line the author wrote ("@圖片2 this one is wrong") reads the same for the agent."""
import math
import re

import cv2
import numpy as np


CROP_SIDE = 640    # the long side of a mark's crop
CROP_PAD = 16
_CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩"
_RULES = ("Fix only through propose_change (a draft); the author decides go-live.\n"
          "Sample labels only as a proposal for the author to confirm.\n"
          "Never drive the game; work from frames and replays.\n"
          "If it is unclear which thing the author means or what change they want, ask them in this chat "
          "before proposing.")


def is_pointed(context) -> bool:
    """A handoff made with the panel's marks, not an older free-form one."""
    return isinstance(context, dict) and isinstance(context.get("run"), str) and "seq" in context


def _n(i: int) -> str:
    return _CIRCLED[i - 1] if 1 <= i <= len(_CIRCLED) else f"({i})"


def _s(ms) -> str:
    return f"{ms / 1000:.1f}s"


def _mark_n(p: dict) -> int:
    """A mark's number; anything but a whole number (a word, NaN, infinity) is 0, so one
    malformed mark never stops the handoff being written out."""
    n = p.get("n")
    if isinstance(n, bool) or not isinstance(n, (int, float)) or not math.isfinite(n) or n != int(n):
        return 0
    return int(n)


def _nums(box) -> bool:
    """Four finite numbers (a box the panel measured; null or NaN is not one)."""
    return (isinstance(box, list) and len(box) == 4
            and all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in box))


def _whole_number(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _frame_says(t: dict, run: str | None, seq) -> str:
    """What a frame mark says besides its pixels, as the panel says it: the step its frame is
    of (`step`; null: a frame of another run), the step shown when that was another, and the
    part of the frame shown when the viewer was zoomed in (`view`)."""
    out = []
    if "step" in t and t["step"] is None:
        out.append("frame from another run")
    elif _whole_number(t.get("step")):
        if run:
            out.append(f'get_step("{run}", {t["step"]})')
        if _whole_number(seq) and seq != t["step"]:
            out.append(f"shown at #{seq}, frame from #{t['step']}")
    if _nums(t.get("view")):
        out.append(f"zoomed in to {[round(v) for v in t['view']]}")
    return "".join(f" · {x}" for x in out)


def span_of(t: dict) -> dict | None:
    """The incident span a frame mark stands for (the panel's 除錯 on an incident), or None."""
    sp = t.get("span") if t.get("kind") == "frame" else None
    return sp if isinstance(sp, dict) and isinstance(sp.get("incident"), str) else None


def _is_whole(t: dict) -> bool:
    return t.get("kind") == "frame" and isinstance(t.get("frame"), str) and t.get("whole") is True


def _pin_line(pin: dict, run: str | None = None, seq=None) -> tuple[str, dict | None]:
    t = pin.get("target") if isinstance(pin.get("target"), dict) else {}
    n = _n(_mark_n(pin))
    if _is_whole(t):
        step = t.get("step") if _whole_number(t.get("step")) else "?"
        return f'{n} whole frame #{step} · get_frame("{t["frame"]}"){_frame_says(t, run, seq)}', None
    if t.get("kind") == "frame" and isinstance(t.get("frame"), str):
        box, at = t.get("box"), t.get("at")
        ok = _nums(box)
        where = (f"box on frame {t['frame']}, frame px {list(box)}" if ok
                 else f"point on frame {t['frame']} at {list(at)}" if isinstance(at, list) and len(at) == 2
                 else f"frame {t['frame']}")
        return f"{n} {where}{_frame_says(t, run, seq)}", (t if ok else None)
    if t.get("kind") == "area":
        box = t.get("box")
        graph = f", graph {[round(v) for v in box]}" if _nums(box) else ""
        return f"{n} area on the canvas ({t.get('level', '')}){graph}", None
    return f"{n} {t.get('kind', 'place')} {t.get('ref', '')}".rstrip(), None


_MENTION = re.compile(r"\[\[mark (\d+)\]\]")


def _mention(h, p: dict, imgs: dict) -> str:
    """What a mention of mark `p` reads as: what it points at, and how to see it."""
    n = _mark_n(p)
    ctx = h.context if isinstance(h.context, dict) else {}
    where = _pin_line(p, ctx.get("run") if isinstance(ctx.get("run"), str) else None, ctx.get("seq"))[0].split(" ", 1)[1]
    see = f'; get_handoff_image({h.id}, "mark {n}")' if f"mark {n}" in imgs else ""
    return f"@image{n} ({where}{see})"


def _mentions(h, note: str, pins: list[dict], imgs: dict) -> tuple[str, list[str]]:
    """The author's words with each [[mark N]] replaced in place, and the marks the
    words do not mention (each still listed, so none is lost). A number with no mark
    is left as typed."""
    by_n = {_mark_n(p): p for p in pins}
    used: set[int] = set()

    def sub(m):
        n = int(m.group(1))
        if n not in by_n:
            return m.group(0)
        used.add(n)
        return _mention(h, by_n[n], imgs)
    said = _MENTION.sub(sub, note)
    return said, [_mention(h, p, imgs) for n, p in by_n.items() if n not in used]


def repeats(note: str, prompt: str | None) -> bool:
    """The prompt already carries the note's words: each piece of it between mark tokens (which
    the prompt says in place, as what they point at) is in the prompt."""
    if not prompt or not note.strip():
        return False
    words = [line.strip() for piece in _MENTION.split(note)[::2] for line in piece.splitlines() if line.strip()]
    return bool(words) and all(w in prompt for w in words)


def _review_lines(r) -> list[str]:
    """What the author is reviewing: a draft against live, where in it, what changed. [] when
    the context holds no (usable) review."""
    if not isinstance(r, dict) or not isinstance(r.get("draft"), int) or isinstance(r.get("draft"), bool):
        return []
    out = ["", f"## Reviewing draft {r['draft']} (against live v{r.get('live_version', '?')})"]
    if r.get("title"):
        out.append(f"title: {r['title']}")
    if r.get("why"):
        out.append(f"why: {r['why']}")
    v = r.get("verify") if isinstance(r.get("verify"), dict) else None
    out.append(f"verification: {v.get('checked', 0)} kept frames checked, {v.get('changed', 0)} decisions differ"
               if v else "verification: not run yet")
    p = r.get("progress") if isinstance(r.get("progress"), dict) else {}
    if p.get("of"):
        at = f"change {p['at']} of {p['of']}" if p.get("at") else f"{p['of']} changes"
        out.append(f"progress: {at} · {p.get('seen', 0)} of {p['of']} seen")
    c = r.get("change") if isinstance(r.get("change"), dict) else None
    if c:
        out.append(f"current change {c.get('n', '?')}: {c.get('place', '')} · {c.get('label', '')}: "
                   f"{c.get('before')} -> {c.get('after')}")
        if c.get("path"):
            out.append(f"path: {c['path']}")
        for row in c.get("raw") or []:
            if isinstance(row, list) and len(row) == 2:
                out.append(f"   {row[0]}{row[1]}")
    else:
        out.append("No change is selected; all changes:")
        out += [str(x) for x in r.get("all") or [] if isinstance(x, str)] if isinstance(r.get("all"), list) else []
    return out


_BACK = 500   # steps before the one handed off in which the event it waits on is looked for


def _around(auth, run: str, seq: int) -> tuple[str | None, dict | None, list[dict], list[dict], dict | None, int]:
    """What the context says of a step: why the run stopped, the step, the steps before it
    (newest first), the frames kept before it (newest first), the next one, and the run's start."""
    db = auth.ws.read_run(run)
    if db is None:
        return None, None, [], [], None, 0
    with db:
        last = next(iter(db.newest(1)), {})
        stop = last.get("stop") if last.get("status") == "stopped" else None
        ln = db.find(seq)
        if ln is None:
            return stop, None, [], [], None, 0
        at = ln["idx"]
        before = list(db.lines(max(0, at - _BACK), at - 1))[::-1]
        end = db.around(at, frames_after=1)[1]
        after = next(iter(db.lines(end, end)), None) if end > at else None
        return stop, ln, before, db.frames(last=at - 1, limit=_BACK), after, db.totals()["start_ms"]


def _event_where(scenario, state: str | None, event_id: str) -> tuple[str, object] | None:
    if state in scenario.states:
        for e in scenario.states[state].events:
            if e.id == event_id:
                return f"states.{state}.events.{e.id}", e
    for group in ("global_events", "on_unknown"):
        for e in getattr(scenario, group):
            if e.id == event_id:
                return f"{group}.{e.id}", e
    for name, st in scenario.states.items():
        for e in st.events:
            if e.id == event_id:
                return f"states.{name}.events.{e.id}", e
    return None


def _kept(run: str, ln: dict | None) -> str | None:
    return f"run/{run}/{ln['frame']}" if ln and ln.get("frame") else None


PANEL_PIC = "the marked part of the panel as the author saw it"


def images(h) -> dict[str, tuple[str, tuple]]:
    """Every image the agent may read for handoff `h`, by name ("mark <n>", and "screenshot"
    for an older handoff): (what it shows, how to get its bytes). None is sent unasked; the
    agent reads the ones it needs with get_handoff_image.

    A mark on a frame is cut from the frame itself (the panel's own picture of it stands in
    when the frame is gone); any other mark is the picture the panel cut of it. An older
    handoff came with a whole-panel screenshot instead, and its marks are cut from that."""
    out: dict[str, tuple[str, tuple]] = {}
    pics = set(getattr(h, "pics", ()) or ())
    if h.shot:
        out["screenshot"] = ("the panel screenshot with the marks drawn", ("shot",))
    ctx = h.context if isinstance(h.context, dict) else {}
    # "pins": an older pointed handoff; "marks": the panel composer's. Each numbers from 1, so a
    # handoff's images come from one of them, never both.
    for p in ctx.get("pins") or ctx.get("marks") or []:
        if not isinstance(p, dict):
            continue
        n = _mark_n(p)
        _, box_target = _pin_line(p)
        t = p.get("target") if isinstance(p.get("target"), dict) else {}
        screen = t.get("screen_box", p.get("screen_box"))
        sp = span_of(t)
        if sp is not None:
            # an incident's span: its start, the frames that changed, its end, each with its line
            out[f"mark {n}"] = (f"incident {sp['incident']} #{sp.get('from', '?')}–#{sp.get('to', '?')}: the start, "
                                "each frame that changed and the end, as separate images with a line each",
                                ("span", sp["incident"], t.get("frame"), n))
        elif _is_whole(t):
            # the whole frame: all of it, read from the frame (the panel's picture stands in)
            out[f"mark {n}"] = (f"the whole frame {t['frame']}", ("whole", t["frame"], n))
        elif box_target is not None:
            out[f"mark {n}"] = (f"crop of frame {box_target['frame']} (+{CROP_PAD} px)",
                                ("crop", box_target["frame"], box_target["box"], n))
        elif n in pics:
            out[f"mark {n}"] = (PANEL_PIC, ("pic", n))
        elif h.shot and _is_box(screen):
            # A mark on a panel element: the element as the author saw it.
            out[f"mark {n}"] = (f"crop of the screenshot at mark {_n(n)} (+{CROP_PAD} px)",
                                ("shotcrop", list(screen), _shot_scale(ctx)))
    return out


_ID_CALL = re.compile(r'get_handoff_image\(<id>, ')


# A named mark's call where the author's words mention it: the panel puts " · " before it, which is
# how it is told from a call the author typed.
_NAMED_CALL = re.compile(r'(?<= · )get_handoff_image\(<id>, (?="mark \d+"\))')


def with_id(h, prompt: str) -> str:
    """The panel's prompt with the handoff's id written into the calls the panel wrote, in its
    <images> section and at each named mark: it builds the text before the daemon gives the
    handoff its id. The author's words are left as typed."""
    call = f"get_handoff_image({h.id}, "
    prompt = _NAMED_CALL.sub(call, prompt)
    m = re.search(r"\n<images(?: [^>]*)?>\n(.*?)\n</images>", prompt, re.S)
    if not m:
        return prompt
    return prompt[:m.start(1)] + _ID_CALL.sub(call, m.group(1)) + prompt[m.end(1):]


# The sections, as XML tags (Anthropic's prompt format): the context first, the author's request
# after it, the rules last. A tag of these typed in the author's words is escaped, so their words
# can never end the request or start a section of their own.
_TAGS = ("handoff", "context", "where", "review", "step", "images", "verify", "author_request",
         "marks_not_mentioned", "marks", "judgements", "rules")
_OPEN_TAG = re.compile(r"<(/?)(" + "|".join(_TAGS) + r")\b", re.I)


def escape_tags(text: str) -> str:
    """`text` (the author's) with every tag of the handoff's own made harmless."""
    return _OPEN_TAG.sub(r"&lt;\1\2", text)


def _attr(v) -> str:
    return str(v).replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;")


def _section(name: str, lines: list[str], **attrs) -> list[str]:
    head = "".join(f' {k}="{_attr(v)}"' for k, v in attrs.items())
    return [f"<{name}{head}>", *lines, f"</{name}>"]


def render(auth, h) -> str:
    """The handoff written for the agent, in XML sections."""
    ctx = h.context
    run, seq, sid = ctx["run"], ctx.get("seq"), h.scenario
    loaded = auth.load_live(sid) if sid else None
    scen = loaded.scenario if loaded else None
    pins = [p for p in ctx.get("pins") or [] if isinstance(p, dict)]
    imgs = images(h)
    note = (h.note or h.prompt or "").strip()
    mentioned = any(int(m.group(1)) in {_mark_n(p) for p in pins} for m in _MENTION.finditer(note))
    request: list[str] = []
    if mentioned:
        said, unmentioned = _mentions(h, note, pins, imgs)
        request += _section("author_request", [escape_tags(said)])
        if unmentioned:
            request += _section("marks_not_mentioned", unmentioned)
    else:
        request += _section("author_request", [escape_tags(note) if note else "(nothing typed)"])
        if pins:                                  # an older handoff: the marks listed after the words
            listed = []
            for p in pins:
                line, _ = _pin_line(p, run, seq)
                listed.append(line)
                if p.get("text"):
                    listed.append(f'   "{escape_tags(str(p["text"]))}"')
            request += _section("marks", listed, note="on the attached screenshot")

    view = ctx.get("view") if isinstance(ctx.get("view"), dict) else {}
    where = " · ".join(f"{k} {v}" for k, v in view.items())
    stop, ln, earlier, shown, later, t0 = _around(auth, run, seq)
    run_line = f"run {run}" + (f" (stopped: {stop})" if stop else "")
    if sid:
        live = auth.live_state(sid)
        pending = sum(1 for p in auth.pending() if p.scenario == sid)
        run_line += f" · scenario {sid} v{live.live}" + (f" · {pending} pending draft(s)" if pending else "")
    out = [f'<handoff id="{_attr(h.id)}" scenario="{_attr(sid or "-")}" at="{_attr(h.added)}">', "<context>"]
    out += _section("where", [where or "(not recorded)", run_line])
    review = _review_lines(ctx.get("review"))
    if review:
        out += _section("review", [x.removeprefix("## ") for x in review if x])

    current = None
    if ln is not None:
        status = ln.get("status")
        if status == "expecting" and scen is not None:
            for prev in [ln, *earlier]:
                hit = next((w for e in prev.get("fired") or []
                            if (w := _event_where(scen, prev.get("state"), e)) and w[1].expect), None)
                if hit:
                    exp = hit[1].expect
                    status = (f"expecting {exp.state} after {hit[1].id} (fired #{prev['seq']}), "
                              f"{_s(ln['t_ms'] - prev['t_ms'])} of {_s(exp.timeout_ms)}")
                    break
        current = _kept(run, ln) or next((_kept(run, x) for x in shown), None)
        before = next((k for x in shown if (k := _kept(run, x)) != current), None)
        after = _kept(run, later) if later else None
        step = [f"#{seq}  t={_s(ln['t_ms'] - t0)}  state: {ln.get('state') or 'none'}  status: {status}",
                "frames: " + " · ".join(f"{k} {v}" for k, v in
                                        (("current", current), ("before", before), ("after", after)) if v)]
        if scen is not None:
            ids = []
            for name, st in scen.states.items():
                tpl = [getattr(loaded.params_for(r), "template", None) for r in st.identify]
                tpl = [t for t in tpl if isinstance(t, str)]
                ids.append(f"{name} ← {', '.join(tpl) or st.identify[0].node if st.identify else '-'}")
            step.append("identify: " + " · ".join(ids))
            checked = []
            for d in ln.get("decisions") or []:
                w = _event_where(scen, ln.get("state"), d.get("event_id", ""))
                base = w[0] if w else d.get("event_id")
                for c in d.get("conditions") or []:
                    score = f" {c['score']:.2f}/{c['bar']}" if c.get("score") is not None and c.get("bar") is not None else ""
                    i = c.get("index")
                    human = f" (condition {i + 1})" if isinstance(i, int) else ""   # the panel counts from 1
                    checked.append(f"{base}.conditions[{i}]{human}{score} {c.get('check')}")
            if checked:
                step.append("rules checked: " + " · ".join(checked))
        out += _section("step", step, seq=seq)
    else:
        out += _section("step", [f"step {seq} is not in run {run}'s log"], seq=seq)

    out += _section("images", [f'get_handoff_image({h.id}, "{name}") - {what}' for name, (what, _) in imgs.items()]
                    or ["none"], note="read the ones you need")

    checks = []
    if current and sid:
        checks.append(f'identify_frame("{sid}", "{current}")')
    for p in pins:
        _, t = _pin_line(p)
        if t is not None:
            checks.append(f'get_frame("{t["frame"]}", box={list(t["box"])})')
    if checks:
        out += _section("verify", checks)
    out += ["</context>", "", *request, "", *_section("rules", _RULES.split("\n")), "</handoff>"]
    return "\n".join(out)


def _is_box(box) -> bool:
    return (isinstance(box, list) and len(box) == 4
            and all(isinstance(v, int) and not isinstance(v, bool) for v in box) and box[2] > 0 and box[3] > 0)


def _shot_scale(ctx: dict) -> float:
    """Screenshot px per css px: the panel draws it at its display's pixel ratio and says so as
    shot_scale; an older handoff, or a value that is no plausible ratio, is 1."""
    k = ctx.get("shot_scale")
    if isinstance(k, (int, float)) and not isinstance(k, bool) and 1 <= k <= 4:
        return float(k)
    return 1.0


def image_bytes(h, spec, frame_of, encode, shot_of, pic_of=None) -> bytes:
    if spec[0] == "pic":
        return pic_of(h.id, spec[1])
    if spec[0] == "shot":
        return shot_of(h.id)
    if spec[0] == "shotcrop":
        # screen_box and the room around it are css px; the screenshot is `k` px per css px
        img = cv2.imdecode(np.frombuffer(shot_of(h.id), np.uint8), cv2.IMREAD_COLOR)
        k = spec[2] if len(spec) > 2 else 1.0
        box = tuple(round(v * k) for v in spec[1])
        return encode(img, box, CROP_SIDE, round(CROP_PAD * k))
    if spec[0] == "whole":
        _, ref, *n = spec
        box = None
    else:
        _, ref, box, *n = spec
    try:
        frame = frame_of(ref)
    except Exception:
        # the frame is gone (cleared, or the run pruned): the panel's own picture of the mark
        pic = pic_of(h.id, n[0]) if n and pic_of is not None and n[0] in (getattr(h, "pics", ()) or ()) else None
        if pic is None:
            raise
        return pic
    if box is None:
        return encode(frame)                  # the whole frame, at the size a whole frame is served
    return encode(frame, tuple(box), CROP_SIDE, CROP_PAD)
