# PlayLikeMe - authoring tools
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Deterministic tools the panel and the agent share ("Tools, not AI" in the
design): score a frame against every state, test one node on a frame, and cut
a template from a frame. They run the same node code a run does, so a score
they report is the score the run would get."""
import base64
import random
import re
from dataclasses import asdict

import cv2
import numpy as np

from playlikeme.clock import FakeClock
from playlikeme.engine.decisions import condition_record
from playlikeme.engine.processor import EventProcessor
from playlikeme.engine.trace import Trace
from playlikeme.engine.values import Values
from playlikeme.frame import Frame
from playlikeme.nodes.protocol import Verdict
from playlikeme.store.git import StoreError

CUT_MARGIN = 8   # px the search region extends around a cut, as Cut in the design

_WHERE = re.compile(
    r"states\.(?P<s>[\w-]+)\.(?P<list>identify|perceive)\[(?P<i>\d+)\]"
    r"|states\.(?P<es>[\w-]+)\.events\.(?P<ev>[\w-]+)\.conditions\[(?P<ei>\d+)\]"
    r"|(?P<g>global_events|on_unknown)\.(?P<gev>[\w-]+)\.conditions\[(?P<gi>\d+)\]")
_VARIANT = re.compile(r"\.v(\d+)\.png$")


class FrameGone(StoreError):
    """The frame a ref names is no longer kept."""


def _image(auth, ref: str) -> np.ndarray:
    try:
        img = auth.ws.frame(ref)
    except ValueError:
        raise StoreError(f"{ref} is not a frame reference") from None
    if img is None:
        raise FrameGone(f"the frame {ref} is no longer kept")
    return img


def _processor(loaded) -> EventProcessor:
    s = loaded.scenario
    values = Values(s.counters, [c.name for c in s.collections], s.flags)
    return EventProcessor(loaded, values, FakeClock(), random.Random(0), Trace())


_CHECK = {Verdict.TRUE: "true", Verdict.FALSE: "false", Verdict.UNKNOWN: "unknown"}


def _plain(where: str, rec) -> dict:
    """A condition record as the run log writes it, with where it sits."""
    d = asdict(rec)
    d["check"] = rec.check.value
    d["region"] = list(rec.region) if rec.region is not None else None
    return {"where": where, **d}


def _record(where: str, i: int, ref, result) -> dict:
    return _plain(where, condition_record(i, ref.node, ref.as_, result))


def _resolve(scenario, where: str):
    """(the refs to run first, the list holding the target, its index, its path prefix)."""
    m = _WHERE.fullmatch(where or "")
    if m is None:
        raise StoreError(f"{where!r} does not name a condition: use states.<s>.identify[i], "
                         "states.<s>.perceive[i], states.<s>.events.<e>.conditions[i], "
                         "global_events.<e>.conditions[i] or on_unknown.<e>.conditions[i]")
    if m["s"] is not None:
        st = scenario.states.get(m["s"])
        if st is None:
            raise StoreError(f"there is no state {m['s']}")
        items, i, before = getattr(st, m["list"]), int(m["i"]), []
        prefix = f"states.{m['s']}.{m['list']}"
    elif m["es"] is not None:
        st = scenario.states.get(m["es"])
        if st is None:
            raise StoreError(f"there is no state {m['es']}")
        ev = next((e for e in st.events if e.id == m["ev"]), None)
        if ev is None:
            raise StoreError(f"state {m['es']} has no event {m['ev']}")
        items, i, before = ev.conditions, int(m["ei"]), list(st.perceive)
        prefix = f"states.{m['es']}.events.{m['ev']}.conditions"
    else:
        ev = next((e for e in getattr(scenario, m["g"]) if e.id == m["gev"]), None)
        if ev is None:
            raise StoreError(f"{m['g']} has no event {m['gev']}")
        items, i, before = ev.conditions, int(m["gi"]), []
        prefix = f"{m['g']}.{m['gev']}.conditions"
    if i >= len(items):
        raise StoreError(f"{prefix} has {len(items)} entries, not {i + 1}")
    return before, items, i, prefix


def identify(auth, scenario: str, frame_ref: str) -> list[dict]:
    """Every state's identify conditions on the frame, as the run evaluates them."""
    auth.need_trust(scenario)
    loaded = auth.load_live(scenario)
    frame = Frame(_image(auth, frame_ref), 0, 0)
    proc = _processor(loaded)
    out = []
    for name, st in loaded.scenario.states.items():
        record: list = []
        verdict, _ = proc.evaluate_refs(st.identify, frame, record=record)
        out.append({"state": name, "check": _CHECK[verdict],
                    "conditions": [_plain(f"states.{name}.identify[{r.index}]", r) for r in record]})
    return out


def test_node(auth, scenario: str, frame_ref: str, where: str, params: dict | None = None) -> list[dict]:
    """Run the condition at `where` on the frame, after the conditions it may read
    (the state's perceive list and the conditions before it). `params` override
    the target's parameters for this call only."""
    auth.need_trust(scenario)
    loaded = auth.load_live(scenario)
    frame = Frame(_image(auth, frame_ref), 0, 0)
    before, items, target, prefix = _resolve(loaded.scenario, where)
    ref = items[target]
    saved = loaded.params[id(ref)]
    if params:
        if not isinstance(params, dict):
            raise StoreError("params must be a map of parameter names to values")
        try:
            loaded.params[id(ref)] = type(saved).model_validate({**saved.model_dump(by_alias=True), **params})
        except ValueError as e:
            raise StoreError(f"those params do not fit {ref.node}: {str(e).splitlines()[0]}") from None
    try:
        proc = _processor(loaded)
        results: dict = {}
        for i, r in enumerate(before):
            results[r.as_ or f"_p{i}"] = proc.run_node(r, frame, results)
        out = []
        for i, r in enumerate(items[:target + 1]):
            res = proc.run_node(r, frame, results)
            results[r.as_ or f"_{i}"] = res
            out.append(_record(f"{prefix}[{i}]", i, r, res))
        return out
    finally:
        loaded.params[id(ref)] = saved


def cut(auth, scenario: str, frame_ref: str, box, template: str, margin: int = CUT_MARGIN) -> dict:
    """The exact crop of `box` from the frame, as the next file of `template`
    (`<name>.png`, or `<name>.vN.png` beside the ones it has), with its search
    region. Nothing is written: the caller proposes it as a draft."""
    loaded = auth.look(scenario)
    img = _image(auth, frame_ref)
    if (not isinstance(box, (list, tuple)) or len(box) != 4
            or not all(isinstance(v, int) and not isinstance(v, bool) for v in box)):
        raise StoreError("box must be [x, y, w, h] in whole frame pixels")
    x, y, w, h = box
    ih, iw = img.shape[:2]
    if w <= 0 or h <= 0 or x < 0 or y < 0 or x + w > iw or y + h > ih:
        raise StoreError(f"the box {list(box)} is not inside the {iw}x{ih} frame")
    if not isinstance(template, str) or not template.strip():
        raise StoreError("template must be a name")
    try:
        files = loaded.templates.files(template)
    except ValueError as e:
        raise StoreError(str(e)) from None
    name = template.rsplit("/", 1)[-1]
    if not files:
        file_name = f"{name}.png"
    else:
        used = [int(m.group(1)) for p in files if (m := _VARIANT.search(p.name))]
        file_name = f"{name}.v{max(used, default=1) + 1}.png"
    folder = "/".join(p for p in [str(loaded.scenario.templates).replace("\\", "/").strip("/"),
                                   template.rsplit("/", 1)[0] if "/" in template else ""] if p)
    ok, buf = cv2.imencode(".png", img[y:y + h, x:x + w])
    if not ok:
        raise StoreError("the crop could not be encoded")
    x0, y0 = max(0, x - margin), max(0, y - margin)
    x1, y1 = min(iw, x + w + margin), min(ih, y + h + margin)
    return {"template": template, "file": f"{folder}/{file_name}", "box": list(box),
            "region": [x0, y0, x1 - x0, y1 - y0], "png": base64.b64encode(buf.tobytes()).decode()}
