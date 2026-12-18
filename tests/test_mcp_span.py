# PlayLikeMe - an incident's span as the agent gets it: lines, then separate pictures
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import cv2
import numpy as np
import pytest

from fixtures.toy import ToyBackend, toy_doc
from fixtures.workspace import toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon.frames import encode
from playlikeme.engine.runner import Mode, Runner
from playlikeme.mcp import span, tools


def _imgs(items):
    return [cv2.imdecode(np.frombuffer(i["png"], np.uint8), cv2.IMREAD_COLOR) for i in items if i["type"] == "image"]


def _step(seq, state=None, changed=True, action=None, click=None, closest=None):
    return {"seq": seq, "state": state, "closest": closest, "action": action, "click": click,
            "changed": changed, "frame": f"f{seq}"}


def _frames(n):
    return {f"f{i}": np.full((1080, 1920, 3), i * 10 % 250, np.uint8) for i in range(n + 1)}


def test_story_lines_merge_identical_steps_and_name_the_range():
    c = {"state": "menu", "score": 0.41, "bar": 0.8}
    steps = [_step(3, "menu", closest={"state": "menu", "score": 0.95, "bar": 0.8}),
             _step(4, action="dismiss_unknown", click=[40, 30], closest=c),
             _step(8, changed=False, closest=c), _step(9, changed=False, closest=c),
             _step(10, changed=False, closest=c)]
    lines = span.story_lines(steps)
    assert lines[0] == "range: #3 last recognised menu → #4–#9 unrecognised, retried → #10 gave up"
    assert lines[1] == "#3 recognised as menu (0.95/0.80) · no action · frame changed"
    assert lines[2] == "#4 unrecognised (closest menu 0.41/0.80) · dismiss_unknown at [40, 30] · frame changed"
    assert lines[3] == "#8–#10 unrecognised (closest menu 0.41/0.80) · no action ×3 · frame unchanged"


def test_an_old_log_says_only_what_it_recorded():
    old = [{"seq": 1, "state": "menu", "closest": None, "action": None, "click": None, "changed": None, "frame": None},
           {"seq": 2, "state": None, "closest": None, "action": "dismiss_unknown", "click": None, "changed": None,
            "frame": None}]
    assert span.story_lines(old) == ["range: #1 last recognised menu → #2 gave up",
                                     "#1 recognised as menu · no action", "#2 unrecognised · dismiss_unknown"]


def test_the_span_is_separate_pictures_each_after_its_line():
    steps = [_step(1, "menu"), _step(2, action="dismiss_unknown", click=[960, 540]),
             _step(3, changed=False), _step(4)]
    frames = _frames(4)
    before = {k: v.copy() for k, v in frames.items()}
    items = span.span_items(steps, frames.get, encode, "toy-0001")
    kinds = [i["type"] for i in items]
    assert kinds == ["text", "image"] * 3                     # start, #2 (changed), end; #3 did not change
    texts = [i["text"] for i in items if i["type"] == "text"]
    assert texts[0].startswith("start: #1 · recognised as menu")
    assert texts[1].startswith("changed: #2 · unrecognised · dismiss_unknown at [960, 540] · frame changed")
    assert texts[2].startswith("end: #4")
    sizes = [max(im.shape[:2]) for im in _imgs(items)]
    assert sizes == [960, 640, 960]
    mid = _imgs(items)[1]
    assert (mid[160:200, 300:340] != 20).any() and (mid[:100] == 20).all()   # the marker, at the click
    assert all(np.array_equal(frames[k], before[k]) for k in frames)  # never on the kept frame


def test_a_start_shown_with_an_earlier_frame_says_whose():
    steps = [dict(_step(1, "menu"), frame_from=0), _step(2)]
    items = span.span_items(steps, _frames(2).get, encode)
    assert items[0]["text"].endswith("· f1 (frame from #0)")


def test_past_sixteen_frames_the_rest_are_listed_by_seq():
    steps = [_step(i, "menu" if i == 0 else None) for i in range(30)]
    items = span.span_items(steps, _frames(30).get, encode, "toy-0001")
    assert len(_imgs(items)) == 16
    note = items[-1]["text"]
    assert note.startswith("not shown (more than 16 frames): #1, #2,") and "get_step(" in note


def test_a_frame_no_longer_kept_is_said_not_an_error():
    steps = [_step(1, "menu"), _step(2)]
    items = span.span_items(steps, lambda ref: None, encode)
    assert [i["type"] for i in items] == ["text", "text"] and "no frame kept" in items[0]["text"]


def _doc():
    d = toy_doc()
    d["states"]["menu"]["events"] = []
    d["global_events"] = []
    d["on_unknown"] = [{"id": "dismiss_unknown",
                        "conditions": [{"node": "core.compare", "params": {"left": 1, "op": ">=", "right": 0}}],
                        "actions": [{"node": "core.click", "params": {"point": {"x": 40, "y": 30}, "jitter_px": 0}}]}]
    d["limits"] = {"unknown_grace_ms": 1000, "stuck_repeats": 50}
    d["settings"] = {"max_recovery_attempts": 2}
    return d


@pytest.fixture
def incident(tmp_path):
    clock = FakeClock()
    a = Authoring(toy_workspace(tmp_path, _doc()), clock)
    run = a.ws.new_run("toy")
    backend = ToyBackend(clock, start="menu")
    runner = Runner(a.load_live("toy"), backend, clock, mode=Mode.LIVE, seed=1, run_log=run.log,
                    frame_store=run.frames, incidents_dir=a.ws.incidents_dir)
    runner.step(), runner.step()
    backend.screen = "blank"
    for i in range(60):
        backend.popup = i >= 4
        if runner.step().pause:
            break
    run.log.close()
    return a, next(a.ws.incidents_dir.iterdir()).name


def test_get_incident_keeps_what_it_said_and_adds_the_span(incident):
    a, iid = incident
    items = tools.get_incident(a, iid)
    text = items[0]["text"]
    assert text.startswith(f"incident {iid} (unknown_state)") and "mode live" in text and "trace:" in text
    assert "span (from the last recognised step to the pause):" in text
    assert "  range: #1 last recognised menu → " in text and "gave up" in text
    assert "dismiss_unknown at [40, 30]" in text
    span_texts = [i["text"] for i in items[1:] if i["type"] == "text"]
    assert span_texts[0].startswith("start: #1 · recognised as menu") and span_texts[-1].startswith("end: #")
    assert any(t.startswith("changed: ") for t in span_texts)


def test_get_handoff_image_serves_a_span_mark_as_separate_images(incident):
    a, iid = incident
    v = a.incident(iid)
    first, last = v.story[0], v.story[-1]
    ctx = {"run": {"id": "toy-0001"}, "marks": [{"n": 1, "text": "", "target": {
        "kind": "frame", "frame": last["frame"] or v.frames[-1], "box": [0, 0, 640, 360], "whole": True,
        "step": last["seq"], "span": {"incident": iid, "from": first["seq"], "to": last["seq"],
                                      "state": "menu", "head": first["frame"], "gap": 1}}}]}
    a.handoff(iid, "look", [], ctx, "@圖片1 look", "toy")
    [h] = a.handoffs()
    items = tools.get_handoff_image(a, h.id, "mark 1")
    assert items[0]["type"] == "text" and items[0]["text"].startswith(f"incident {iid}: range: #")
    assert len(_imgs(items)) >= 3
    assert [i["type"] for i in items[1:3]] == ["text", "image"]
