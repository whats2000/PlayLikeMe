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


NOTE = "這個 [[mark 1]] 就是 list 的標誌，所以\n[[mark 2]] 不該是過場"


def test_a_mention_in_the_note_reads_in_place_as_what_it_points_at(auth):
    shot = render("list")
    auth.handoff(None, NOTE, [], _context(), None, "toy", screenshot=_png(shot))
    text = "\n".join(i["text"] for i in tools.get_handoffs(auth) if i["type"] == "text")
    b = BUTTONS["list"]["go0"]
    said = text.split("## What the author said")[1].split("\n## ")[0]
    # Each mention becomes @imageN (what it points at; how to see it), the author's words stay around it.
    assert (f'這個 @image1 (box on frame run/{RID}/{FID}, frame px {[b.x, b.y, b.w, b.h]}; '
            f'get_handoff_image(1, "mark 1")) 就是 list 的標誌') in said
    assert '@image2 (step #1) 不該是過場' in said
    assert "[[mark" not in text
    assert "## Marks" not in text                                # every mark was mentioned, none is listed twice


def test_a_mark_the_note_does_not_mention_is_still_listed(auth):
    auth.handoff(None, "only [[mark 1]] here", [], _context(), None, "toy", screenshot=_png(render("list")))
    text = tools.get_handoffs(auth)[0]["text"]
    rest = text.split("## Marks not mentioned")[1].split("\n## ")[0]
    assert "@image2 (step #1)" in rest and "@image1" not in rest


def test_a_mention_of_a_mark_that_does_not_exist_is_left_as_typed(auth):
    auth.handoff(None, "what is [[mark 9]]", [], _context(), None, "toy")
    assert "what is [[mark 9]]" in tools.get_handoffs(auth)[0]["text"]


def test_a_point_on_a_frame_says_where(auth):
    ctx = {**_context(), "pins": [{"n": 1, "target": {"kind": "frame", "frame": f"run/{RID}/{FID}", "at": [12, 34]}}]}
    auth.handoff(None, "see [[mark 1]]", [], ctx, None, "toy")
    text = tools.get_handoffs(auth)[0]["text"]
    assert f"@image1 (point on frame run/{RID}/{FID} at [12, 34])" in text


def _review(**over):
    r = {"draft": 2, "ref": "draft/2", "live_version": 3, "title": "Tune the go button", "why": "it misses at night",
         "verify": {"checked": 40, "changed": 2}, "progress": {"at": 2, "of": 3, "seen": 2},
         "change": {"n": 2, "place": "state \"list\" · event \"pick\"", "label": "Match bar", "before": "0.9",
                    "after": "0.85", "path": "states.list.events.pick.conditions[2]",
                    "raw": [[" ", "params:"], ["-", "  threshold: 0.9"], ["+", "  threshold: 0.85"]]},
         "all": ["1. scenario setting wait 8 -> 60", "2. Match bar 0.9 -> 0.85", "3. new event again"]}
    return r | over


def _handed(auth, review):
    ctx = _context() | ({"review": review} if review is not None else {})
    auth.handoff(None, "look", [], ctx, None, "toy")
    return tools.get_handoffs(auth)[0]["text"]


def test_render_names_the_draft_under_review(auth):
    text = _handed(auth, _review())
    assert "## Reviewing draft 2 (against live v3)" in text
    assert text.index("## Where the author was") < text.index("## Reviewing draft 2") < text.index("## The step")
    for part in ("Tune the go button", "it misses at night", "40 kept frames", "2 decisions differ", "change 2 of 3",
                 "2 of 3 seen", "states.list.events.pick.conditions[2]", "0.9 -> 0.85", "-  threshold: 0.9",
                 "+  threshold: 0.85"):
        assert part in text, part


def test_render_without_review_context_is_unchanged(auth):
    assert "Reviewing" not in _handed(auth, None)


def test_render_lists_all_changes_when_none_is_current(auth):
    text = _handed(auth, _review(change=None, progress={"at": None, "of": 3, "seen": 0}))
    assert "No change is selected" in text and "1. scenario setting wait 8 -> 60" in text and "3. new event again" in text
    assert "states.list.events.pick" not in text


def test_review_context_is_optional_and_malformed_is_ignored(auth):
    for bad in ("nope", {"draft": "x"}, {"draft": 2, "change": 5, "all": "x", "verify": []}):
        assert "## Rules" in _handed(auth, bad)


def test_the_panels_marks_list_their_images_and_each_crops(auth):
    """A handoff from the panel's composer: its marks ride in context["marks"] (beside the run as
    the panel shows it); each one on a frame crops that frame, each one on screen crops the
    screenshot, and get_handoffs lists every image it can read."""
    b = BUTTONS["list"]["go0"]
    ctx = {"run": {"id": RID, "mode": "observe"}, "step": {"seq": 1},
           "marks": [{"n": 1, "text": "this one",
                      "target": {"kind": "frame", "frame": f"run/{RID}/{FID}", "box": [b.x, b.y, b.w, b.h]}},
                     {"n": 2, "text": "", "screen_box": [40, 30, 100, 50],
                      "target": {"kind": "node", "ref": {"kind": "state", "id": "menu"}, "name": "menu"}},
                     {"n": 3, "text": "", "target": {"kind": "dom", "ref": "timeline", "name": "Timeline"}}]}
    auth.handoff(None, "look\n@image1 this one", [], ctx, "[PlayLikeMe → Agent] ...", "toy", screenshot=_png(render("list")))
    text = "\n".join(i["text"] for i in tools.get_handoffs(auth) if i["type"] == "text")
    for name in ("screenshot", "mark 1", "mark 2"):
        assert f'get_handoff_image(1, "{name}")' in text
    assert '"mark 3"' not in text                             # not on screen when sent: nothing to crop
    [crop] = _imgs(tools.get_handoff_image(auth, 1, "mark 1"))
    assert crop.shape[0] >= b.h and crop.shape[1] >= b.w      # cut from the frame, with room around it
    [crop] = _imgs(tools.get_handoff_image(auth, 1, "mark 2"))
    assert crop.shape[:2] == (50 + 32, 100 + 32)              # cut from the screenshot


def test_a_handoff_with_both_pins_and_marks_lists_one_set_never_mixed():
    """An older pointed handoff ("pins") and the panel's ("marks") number from 1 each: when a
    context carries both, the pins are the handoff's own and no mark overwrites "mark 1"."""
    from types import SimpleNamespace
    from playlikeme.mcp.handoff_text import images
    pin = {"n": 1, "target": {"kind": "frame", "frame": "run/a/000001.png", "box": [1, 2, 3, 4]}}
    mark = {"n": 1, "target": {"kind": "frame", "frame": "run/b/000009.png", "box": [5, 6, 7, 8]}}
    h = SimpleNamespace(shot=None, context={"pins": [pin], "marks": [mark]})
    assert images(h)["mark 1"][1] == ("crop", "run/a/000001.png", [1, 2, 3, 4])
    h = SimpleNamespace(shot=None, context={"marks": [mark]})
    assert images(h)["mark 1"][1] == ("crop", "run/b/000009.png", [5, 6, 7, 8])


def test_an_area_on_the_canvas_reads_as_its_level_and_graph_box():
    """A box drawn on the canvas is kept in graph units at its level: the agent reads where it is,
    and its picture is the screenshot cut at where it was on screen."""
    from types import SimpleNamespace
    from playlikeme.mcp.handoff_text import _pin_line, images
    m = {"n": 2, "screen_box": [40, 30, 100, 50], "target": {"kind": "area", "level": "state:list", "box": [10, 20, 300, 100]}}
    assert _pin_line(m)[0].endswith("area on the canvas (state:list), graph [10, 20, 300, 100]")
    h = SimpleNamespace(shot=b"x", context={"marks": [m]})
    assert images(h)["mark 2"][1] == ("shotcrop", [40, 30, 100, 50], 1.0)


def test_a_screenshot_at_device_px_is_cut_where_the_mark_was():
    """The panel draws its screenshot at its display's pixel ratio (up to 2) and says so as
    context.shot_scale; a mark's screen_box stays in css px, so its crop (and its +16 px of room)
    is scaled into the screenshot's px. An older handoff without a scale is one px per css px."""
    from types import SimpleNamespace
    import cv2
    import numpy as np
    from playlikeme.mcp.handoff_text import CROP_PAD, CROP_SIDE, image_bytes, images
    m = {"n": 1, "screen_box": [40, 30, 100, 50], "target": {"kind": "area", "level": "state:list", "box": [1, 2, 3, 4]}}
    shot = np.zeros((600, 1000, 3), np.uint8)
    ok, png = cv2.imencode(".png", shot)
    assert ok
    calls = []

    def encode(img, box, side, pad):
        calls.append((img.shape[:2], box, side, pad))
        return b"png"

    for scale, box, pad in ((2, (80, 60, 200, 100), 2 * CROP_PAD), (None, (40, 30, 100, 50), CROP_PAD)):
        ctx = {"marks": [m]} | ({"shot_scale": scale} if scale else {})
        h = SimpleNamespace(id=7, shot=True, context=ctx)
        spec = images(h)["mark 1"][1]
        calls.clear()
        assert image_bytes(h, spec, None, encode, lambda _id: png.tobytes()) == b"png"
        assert calls == [((600, 1000), box, CROP_SIDE, pad)]
    # a scale that is no number, or out of range, is ignored
    for bad in ("2", True, 0, -1, 9):
        h = SimpleNamespace(id=7, shot=True, context={"marks": [m], "shot_scale": bad})
        calls.clear()
        image_bytes(h, images(h)["mark 1"][1], None, encode, lambda _id: png.tobytes())
        assert calls[0][1] == (40, 30, 100, 50)

