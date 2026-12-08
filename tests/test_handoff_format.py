# PlayLikeMe - handoffs the agent can act on
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A handoff made by pointing at things in the panel: the author's words, numbered
marks with exact refs, an automatic screenshot, and the step around it - written
for the agent in one fixed format with the calls that check it."""
import base64
import json

import cv2
import numpy as np
import pytest

from fixtures.toy import BUTTONS, render
from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.imageio import write_image
from mcp.server.fastmcp.exceptions import ToolError

from playlikeme.mcp import tools

from test_daemon_api import Api

RID = "toy-0001"
FID = "aaaaaaaaaaaaaaa2"


def _imgs(items):
    return [cv2.imdecode(np.frombuffer(i["png"], np.uint8), cv2.IMREAD_COLOR) for i in items if i["type"] == "image"]


def _png(img) -> bytes:
    return cv2.imencode(".png", img)[1].tobytes()


def _run(auth):
    d = auth.ws.runs_dir / RID
    (d / "frames").mkdir(parents=True)
    write_image(d / "frames" / "aaaaaaaaaaaaaaa1.png", render("menu"))
    write_image(d / "frames" / f"{FID}.png", render("list"))
    lines = [
        {"seq": 0, "state": "menu", "fired": ["start"], "status": "expecting", "frame": "aaaaaaaaaaaaaaa1",
         "decisions": [{"event_id": "start", "kind": "screen", "outcome": "fired", "blocker": None,
                        "conditions": [{"index": 0, "node": "core.match", "as": "b", "check": "true",
                                        "value": None, "score": 0.97, "bar": 0.8, "region": [1, 2, 3, 4]}]}]},
        {"seq": 1, "state": None, "fired": [], "status": "expecting", "frame": FID, "decisions": []},
        {"seq": 2, "state": "list", "fired": [], "status": "running", "frame": None, "decisions": []},
    ]
    with (d / "log.jsonl").open("w", encoding="utf-8") as f:
        for i, ln in enumerate(lines):
            f.write(json.dumps({"t_ms": 1000 + 700 * i, "refused": [], "pause": None, "swapped": False,
                                "values": {}, "version": None, "stop": None, **ln}) + "\n")


@pytest.fixture
def auth(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    _run(a)
    return a


def _context():
    b = BUTTONS["list"]["go0"]
    return {"run": RID, "seq": 1,
            "view": {"level": "states", "selected": "step #1", "dock": "right", "zoom": 0.78},
            "pins": [{"n": 1, "text": "這個就是 list 的標誌",
                      "target": {"kind": "frame", "frame": f"run/{RID}/{FID}", "box": [b.x, b.y, b.w, b.h]}},
                     {"n": 2, "text": "這裡不該是過場", "target": {"kind": "step", "ref": "#1"}}]}


def test_handoff_reads_as_one_fixed_format_with_checks_and_images(auth):
    shot = render("list")
    auth.handoff(None, "第 1 步應該已經是 list 了", [], _context(), None, "toy", screenshot=_png(shot))
    out = tools.get_handoffs(auth)
    text = "\n".join(i["text"] for i in out if i["type"] == "text")
    heads = ["## What the author said", "## Marks", "## Where the author was", "## The step",
             "## Images (read the ones you need)", "## To check it yourself", "## Rules"]
    assert [text.index(h) for h in heads] == sorted(text.index(h) for h in heads)
    assert "第 1 步應該已經是 list 了" in text
    assert f"① box on frame run/{RID}/{FID}" in text and "這個就是 list 的標誌" in text
    assert "② step #1" in text and "這裡不該是過場" in text
    assert "expecting list after start (fired #0), 0.7s of 2.0s" in text
    assert "## The step" in text
    assert f'identify_frame("toy", "run/{RID}/{FID}")' in text
    # Images are listed, not pushed: the agent reads the ones it needs.
    assert not [i for i in out if i["type"] == "image"]
    assert 'get_handoff_image(1, "screenshot")' in text and 'get_handoff_image(1, "mark 1")' in text
    [shot_img] = _imgs(tools.get_handoff_image(auth, 1, "screenshot"))
    assert shot_img.shape == shot.shape
    [crop] = _imgs(tools.get_handoff_image(auth, 1, "mark 1"))
    b = BUTTONS["list"]["go0"]
    assert crop.shape[:2] == (b.h + 32, b.w + 32)


def test_old_handoffs_still_read(auth):
    auth.handoff(None, "just a note", [], {"anything": 1}, None, "toy")
    text = tools.get_handoffs(auth)[0]["text"]
    assert "note: just a note" in text


def test_api_takes_a_png_screenshot_and_refuses_anything_else(tmp_path):
    a = Api(tmp_path)
    try:
        _run(a.auth)
        good = base64.b64encode(_png(render("list"))).decode()
        r = a.post("/api/handoffs", {"note": "n", "scenario": "toy", "context": _context(), "screenshot": good})
        assert r.status_code == 200, r.text
        for bad in ("not base64!", base64.b64encode(b"GIF89a....").decode()):
            r = a.post("/api/handoffs", {"note": "n", "scenario": "toy", "screenshot": bad})
            assert r.status_code == 400 and set(r.json()) == {"error"}, bad
    finally:
        a.host.shutdown()


def test_handoff_list_says_whether_a_screenshot_came_with_it(tmp_path):
    a = Api(tmp_path)
    try:
        _run(a.auth)
        good = base64.b64encode(_png(render("list"))).decode()
        a.post("/api/handoffs", {"note": "with", "scenario": "toy", "context": _context(), "screenshot": good})
        a.post("/api/handoffs", {"note": "without", "scenario": "toy"})
        r = a.get("/api/handoffs")
        assert r.status_code == 200, r.text
        got = {h["note"]: h["shot"] for h in r.json()}
        assert got == {"with": True, "without": False}
    finally:
        a.host.shutdown()


def test_rules_checked_carry_the_human_condition_number(auth):
    ctx = {**_context(), "seq": 0, "pins": []}
    auth.handoff(None, "why did it fire", [], ctx, None, "toy")
    text = tools.get_handoffs(auth)[0]["text"]
    assert "states.menu.events.start.conditions[0] (condition 1) 0.97/0.8 true" in text


def test_every_mark_has_an_image_the_agent_can_read(auth):
    shot = render("list")
    pins = _context()["pins"][:1] + [
        {"n": n, "text": f"thing {n}", "target": {"kind": "node", "ref": f"states.s{n}", "screen_box": [10 * n, 20, 100, 50]}}
        for n in range(2, 8)]
    auth.handoff(None, "look", [], {**_context(), "pins": pins}, None, "toy", screenshot=_png(shot))
    text = "\n".join(i["text"] for i in tools.get_handoffs(auth) if i["type"] == "text")
    for n in range(1, 8):                                     # no cap: every mark is listed
        assert f'get_handoff_image(1, "mark {n}")' in text
    [crop] = _imgs(tools.get_handoff_image(auth, 1, "mark 2"))
    assert crop.shape[:2] == (50 + 32, 100 + 32)              # cut from the screenshot
    with pytest.raises(ToolError, match="no image"):
        tools.get_handoff_image(auth, 1, "mark 9")
