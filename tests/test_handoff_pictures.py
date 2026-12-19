# PlayLikeMe - handoffs carry each mark's own picture, no panel screenshot
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The panel cuts a picture of each mark (a canvas item from the canvas, a part of the panel
from that element, a frame mark from the frame) and sends them with the handoff. The daemon
keeps them, get_handoff_image(id, "mark N") serves them, and the text the agent reads names
the handoff by its id. Older handoffs with a whole-panel screenshot still read as before."""
import base64

import cv2
import numpy as np
import pytest
from mcp.server.fastmcp.exceptions import ToolError

from fixtures.toy import BUTTONS, render
from playlikeme.mcp import tools
from playlikeme.store.git import StoreError

from test_daemon_api import Api
from test_handoff_format import FID, RID, _imgs, _png, _run, auth  # noqa: F401 (auth: a fixture)


def _pic(w: int, h: int, colour: int = 200) -> bytes:
    return _png(np.full((h, w, 3), colour, np.uint8))


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


PROMPT = ('<handoff scenario="toy" at="2026-12-15T08:30:00">\n<context>\n<images note="read the ones you need">\n'
          '@image1: get_handoff_image(<id>, "mark 1") - the marked part of the panel as the author saw it\n'
          '@image2: get_handoff_image(<id>, "mark 2") - crop of frame run/toy-0001/x (+16 px)\n'
          '</images>\n</context>\n\n<author_request>\nlook get_handoff_image(<id>, "mark 1")\n</author_request>\n</handoff>')


def _marks():
    b = BUTTONS["list"]["go0"]
    return {"run": {"id": RID, "mode": "observe"}, "step": {"seq": 1},
            "marks": [{"n": 1, "text": "", "address": "states.menu",
                       "target": {"kind": "node", "ref": {"kind": "state", "id": "menu"}, "name": "menu"}},
                      {"n": 2, "text": "", "target": {"kind": "frame", "frame": f"run/{RID}/{FID}", "box": [b.x, b.y, b.w, b.h]}},
                      {"n": 3, "text": "", "target": {"kind": "frame", "frame": f"run/{RID}/{FID}", "box": [92, 42, 16, 16], "at": [100, 50]}},
                      {"n": 4, "text": "", "target": {"kind": "dom", "ref": "breadcrumb", "name": "toy"}}]}


def test_a_marks_own_picture_is_kept_and_served_by_its_number(auth):
    auth.handoff(None, "look", [], _marks(), PROMPT, "toy", pictures={1: _pic(120, 40), 4: _pic(30, 20, 90)})
    [h] = auth.handoffs()
    assert h.shot is False and h.pics == (1, 4)
    [one] = _imgs(tools.get_handoff_image(auth, h.id, "mark 1"))
    assert one.shape[:2] == (40, 120)                            # the panel's own picture, as it was cut
    [four] = _imgs(tools.get_handoff_image(auth, h.id, "mark 4"))
    assert four.shape[:2] == (20, 30) and int(four[0, 0, 0]) == 90


def test_a_frame_mark_is_cut_from_the_frame_itself(auth):
    b = BUTTONS["list"]["go0"]
    auth.handoff(None, "look", [], _marks(), PROMPT, "toy", pictures={2: _pic(5, 5)})
    [box] = _imgs(tools.get_handoff_image(auth, 1, "mark 2"))
    assert box.shape[0] >= b.h and box.shape[1] >= b.w          # the frame's pixels with room, not the 5 px picture
    [point] = _imgs(tools.get_handoff_image(auth, 1, "mark 3"))
    assert point.shape[:2] == (16 + 32, 16 + 32)                 # a point: its 16 px square with room around it


def test_a_frame_mark_whose_frame_is_gone_falls_back_to_the_panels_picture(auth):
    # gone before it was sent, so the handoff has no copy of it either
    (auth.ws.runs_dir / RID / "frames" / f"{FID}.png").unlink()
    auth.handoff(None, "look", [], _marks(), PROMPT, "toy", pictures={2: _pic(7, 9)})
    [img] = _imgs(tools.get_handoff_image(auth, 1, "mark 2"))
    assert img.shape[:2] == (9, 7)


def test_a_mark_with_no_picture_has_no_image(auth):
    auth.handoff(None, "look", [], _marks(), PROMPT, "toy", pictures={1: _pic(4, 4)})
    with pytest.raises(ToolError, match="no image"):
        tools.get_handoff_image(auth, 1, "mark 4")
    with pytest.raises(ToolError, match="no image"):
        tools.get_handoff_image(auth, 1, "screenshot")


def test_get_handoffs_names_the_handoff_in_its_own_text_and_lists_each_image_once(auth):
    auth.handoff(None, "look", [], _marks(), PROMPT, "toy", pictures={1: _pic(4, 4), 4: _pic(4, 4)})
    text = "\n".join(i["text"] for i in tools.get_handoffs(auth) if i["type"] == "text")
    images = text[text.index("<images"):text.index("</images>")]
    assert 'get_handoff_image(1, "mark 1")' in images and 'get_handoff_image(1, "mark 2")' in images
    assert "<id>" not in images
    # the author's own words are theirs: only the images section is filled in
    assert 'look get_handoff_image(<id>, "mark 1")' in text
    # an image the prompt names is not listed again after it; one it does not name is
    assert 'image: get_handoff_image(1, "mark 1")' not in text
    assert 'image: get_handoff_image(1, "mark 4")' in text
    assert "screenshot" not in text


def test_api_takes_each_marks_picture_and_refuses_a_bad_one_whole(tmp_path):
    a = Api(tmp_path)
    try:
        _run(a.auth)
        r = a.post("/api/handoffs", {"note": "ok", "scenario": "toy", "context": _marks(), "prompt": PROMPT,
                                     "pictures": [{"n": 1, "png": _b64(_pic(8, 8))}, {"n": 4, "png": _b64(_pic(3, 3))}]})
        assert r.status_code == 200, r.text
        got = {h["note"]: h for h in a.get("/api/handoffs").json()}
        assert got["ok"]["pics"] == [1, 4] and got["ok"]["shot"] is False
        for bad in ([{"n": 1, "png": "not base64!"}], [{"n": 1, "png": _b64(b"GIF89a....")}],
                    [{"n": 0, "png": _b64(_pic(2, 2))}], [{"n": "1", "png": _b64(_pic(2, 2))}],
                    [{"n": 1}], {"n": 1}):
            r = a.post("/api/handoffs", {"note": "bad", "scenario": "toy", "pictures": bad})
            assert r.status_code == 400 and set(r.json()) == {"error"}, bad
        assert "bad" not in {h["note"] for h in a.get("/api/handoffs").json()}
    finally:
        a.host.shutdown()


def test_each_picture_has_the_8_mb_guard_and_a_refused_one_writes_nothing(auth, monkeypatch):
    import playlikeme.authoring.core as core
    monkeypatch.setattr(core, "_SHOT_MAX", 100)
    with pytest.raises(StoreError, match="mark 2.*8 MB"):
        auth.handoff(None, "look", [], _marks(), PROMPT, "toy", pictures={1: _pic(2, 2), 2: _pic(200, 200, 7) + b"x" * 200})
    assert auth.handoffs() == []
    assert not (auth.ws.queue_file.parent / "pics").exists() or not any((auth.ws.queue_file.parent / "pics").rglob("*.png"))


def test_an_older_handoff_with_a_screenshot_still_reads_and_serves_it(auth):
    shot = render("list")
    ctx = {"run": {"id": RID}, "marks": [{"n": 1, "screen_box": [40, 30, 100, 50],
                                          "target": {"kind": "node", "ref": {"kind": "state", "id": "menu"}, "name": "menu"}}]}
    auth.handoff(None, "old", [], ctx, "an older prompt", "toy", screenshot=_png(shot))
    text = "\n".join(i["text"] for i in tools.get_handoffs(auth) if i["type"] == "text")
    assert 'get_handoff_image(1, "screenshot")' in text and 'get_handoff_image(1, "mark 1")' in text
    [whole] = _imgs(tools.get_handoff_image(auth, 1, "screenshot"))
    assert whole.shape == shot.shape
    [crop] = _imgs(tools.get_handoff_image(auth, 1, "mark 1"))
    assert crop.shape[:2] == (50 + 32, 100 + 32)


def test_handoff_pic_reads_one_picture_by_its_number(auth):
    """A stored picture is read back by its mark number; a number with none is None."""
    hid = auth.handoff(None, "look", [], _marks(), PROMPT, "toy", pictures={1: _pic(4, 4)})
    img = cv2.imdecode(np.frombuffer(auth.handoff_pic(hid, 1), np.uint8), cv2.IMREAD_COLOR)
    assert img.shape[:2] == (4, 4)
    assert auth.handoff_pic(hid, 9) is None


# handoff v4: a point on the frame viewer off the frame's pixels marks the whole frame
def _whole():
    return {"run": {"id": RID, "mode": "observe"}, "step": {"seq": 1},
            "marks": [{"n": 1, "text": "", "address": f'get_frame("run/{RID}/{FID}") · get_step("{RID}", 1)',
                       "target": {"kind": "frame", "frame": f"run/{RID}/{FID}", "box": [0, 0, 640, 360],
                                  "whole": True, "step": 1}}]}


def test_a_whole_frame_mark_is_the_whole_frame(auth):
    auth.handoff(None, "look", [], _whole(), PROMPT, "toy", pictures={1: _pic(5, 5)})
    [h] = auth.handoffs()
    from playlikeme.mcp import handoff_text
    assert handoff_text.images(h)["mark 1"][0] == f"the whole frame run/{RID}/{FID}"
    [img] = _imgs(tools.get_handoff_image(auth, h.id, "mark 1"))
    whole = render("list")
    k = min(1.0, tools.WHOLE_SIDE / max(whole.shape[:2]))
    assert img.shape[:2] == (round(whole.shape[0] * k), round(whole.shape[1] * k))   # all of it, no crop, no pad


def test_a_whole_frame_mark_whose_frame_is_gone_falls_back_to_the_panels_picture(auth):
    # gone before it was sent, so the handoff has no copy of it either
    (auth.ws.runs_dir / RID / "frames" / f"{FID}.png").unlink()
    auth.handoff(None, "look", [], _whole(), PROMPT, "toy", pictures={1: _pic(7, 9)})
    [img] = _imgs(tools.get_handoff_image(auth, 1, "mark 1"))
    assert img.shape[:2] == (9, 7)


@pytest.mark.parametrize("opened, closed", [("（", "）"), (" (", ")")])
def test_a_mark_named_in_the_request_is_fetched_by_the_handoffs_id(auth, opened, closed):
    # the panel writes a named mark's call where it is mentioned, before the handoff has an id
    named = f'@image1{opened}state "menu" · get_handoff_image(<id>, "mark 1") · states.menu{closed}'
    prompt = PROMPT.replace("<author_request>\nlook", f"<author_request>\n{named} look")
    auth.handoff(None, "look", [], _marks(), prompt, "toy", pictures={1: _pic(4, 4)})
    text = "\n".join(i["text"] for i in tools.get_handoffs(auth) if i["type"] == "text")
    assert '· get_handoff_image(1, "mark 1") · states.menu' in text
    # what the author typed stays as typed
    assert 'look get_handoff_image(<id>, "mark 1")' in text
