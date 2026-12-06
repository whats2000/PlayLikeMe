# PlayLikeMe - cut glyph exemplars from a frame the scenario already reads
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Glyph exemplars cut from the output of the scenario's own steps.

The author names what an item says ("+160%"); the glyphs are the runs of ink
between empty columns of the steps' output. Anything that does not split into
exactly one run per character is refused: touching glyphs are never split by
guesswork. With '|' the author labels each run instead ("+|1|5|0%|"): a run
named by several characters (touching glyphs) or none (a speck) is not cut. The cuts are already prepared, so a reader that uses them sets
``prepared: true``."""
import random

import numpy as np

from playlikeme.clock import FakeClock
from playlikeme.engine.processor import EventProcessor
from playlikeme.engine.values import Values
from playlikeme.frame import Frame
from playlikeme.nodes.templates import TemplateStore


class GlyphCutError(ValueError):
    pass


def cut_glyphs(mask: np.ndarray, text: str) -> list[tuple[str, np.ndarray]]:
    """[(character, crop of its ink)] left to right, one per character of text."""
    ink = (mask.max(axis=2) if mask.ndim == 3 else mask) >= 128
    cols = ink.any(axis=0)
    runs, start = [], None
    for x, on in enumerate(list(cols) + [False]):
        if on and start is None:
            start = x
        elif not on and start is not None:
            runs.append((start, x))
            start = None
    if "|" in text:
        labels = text.split("|")
        if len(runs) != len(labels):
            raise GlyphCutError(f"{len(runs)} glyphs in the image, {len(labels)} runs labelled in {text!r}")
    else:
        labels = list(text)
        if len(runs) != len(labels):
            raise GlyphCutError(f"{len(runs)} glyphs in the image, {len(text)} characters in {text!r}")
    out = []
    for ch, (x0, x1) in zip(labels, runs):
        if len(ch) != 1:                     # touching glyphs, or a speck: named, never split
            continue
        ys = np.nonzero(ink[:, x0:x1].any(axis=1))[0]
        out.append((ch, mask[ys.min():ys.max() + 1, x0:x1].copy()))
    return out


def read_items(loaded, image: np.ndarray, state: str, items: str) -> list:
    """The items a state's perception and event conditions produce as result.<items>."""
    s = loaded.scenario
    proc = EventProcessor(loaded, Values(s.counters, [c.name for c in s.collections], s.flags),
                          FakeClock(), random.Random(0))
    frame = Frame(image, 0, 0)
    st = s.states[state]
    results = proc.perceive(st.perceive, frame)
    for event in st.events:
        if items in results:
            break
        _, found = proc.evaluate_refs(event.conditions, frame, event.operator, results)
        results = {**found, **results}
    if items not in results or not isinstance(results[items].value, (list, tuple)):
        raise GlyphCutError(f"state {state} produces no items named {items}")
    return list(results[items].value)


def source_image(loaded, item, state: str, items: str, field: str) -> np.ndarray:
    """The image the field's reader reads: the item's result.<name> it takes as source."""
    source = _field_params(loaded, state, items, field).get("source")
    if not source:
        raise GlyphCutError(f"field {field} reads the frame, not a prepared source")
    found = item.fields.get(source[len("result."):])
    if found is None or not hasattr(found.value, "pixels"):
        raise GlyphCutError(f"{source} is not an image on this item")
    return found.value.pixels


def _field_params(loaded, state: str, items: str, field: str) -> dict:
    st = loaded.scenario.states[state]
    for ref in list(st.perceive) + [r for e in st.events for r in e.conditions]:
        fields = ref.params.get("fields", {}) if ref.as_ == items else {}
        if field in fields:
            f = fields[field]
            return dict(f.get("params", {}) if isinstance(f, dict) else f.params)
    raise GlyphCutError(f"no field {field} on {items} in state {state}")


def read_back(loaded, image: np.ndarray, state: str, items: str, field: str, glyphs: str) -> list:
    """What every item's field reads with the exemplars in glyphs, used as prepared."""
    from playlikeme.scenario.schema import NodeRef
    s = loaded.scenario
    st = s.states[state]
    field_ref = None
    for ref in list(st.perceive) + [r for e in st.events for r in e.conditions]:
        f = ref.params.get("fields", {}).get(field) if ref.as_ == items else None
        if f is not None:
            field_ref = f if isinstance(f, NodeRef) else NodeRef.model_validate(f)
    if field_ref is None:
        raise GlyphCutError(f"no field {field} on {items} in state {state}")
    reader = field_ref.model_copy(update={"params": {**field_ref.params, "glyphs": glyphs, "prepared": True}})
    from dataclasses import replace

    from playlikeme.nodes.registry import resolve
    spec = resolve(reader.node, reader.major).spec
    # A fresh store: the folder may have been read, and cached, before this cut.
    checked = replace(loaded, templates=TemplateStore(loaded.templates.root),
                      params={**loaded.params, id(reader): spec.params(**reader.params)})
    proc = EventProcessor(checked, Values(s.counters, [c.name for c in s.collections], s.flags),
                          FakeClock(), random.Random(0))
    frame = Frame(image, 0, 0)
    out = []
    for item in read_items(loaded, image, state, items):
        out.append(proc.run_node(reader, frame, dict(item.fields), item=item))
    return out
