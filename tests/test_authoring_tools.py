# PlayLikeMe - authoring tools
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The deterministic tools the panel and the agent share: score a frame against
every state, test one node on a frame, cut a template from a frame."""
import base64

import cv2
import numpy as np
import pytest

from fixtures.toy import render
from test_daemon_api import Api, BOX


@pytest.fixture
def api(tmp_path):
    a = Api(tmp_path)
    yield a
    a.host.shutdown()


def png(b64: str) -> np.ndarray:
    return cv2.imdecode(np.frombuffer(base64.b64decode(b64), np.uint8), cv2.IMREAD_UNCHANGED)


def test_identify_scores_every_state_on_a_frame(api):
    frame = api.bundle()                      # a "list" screen
    r = api.post("/api/scenarios/toy/identify", {"frame": frame})
    assert r.status_code == 200, r.text
    got = {s["state"]: s for s in r.json()}
    assert set(got) == {"menu", "list", "result"}
    assert got["list"]["check"] == "true" and got["menu"]["check"] != "true"
    [c] = got["list"]["conditions"]
    assert c["score"] > c["bar"] and c["where"] == "states.list.identify[0]"
    assert got["menu"]["conditions"][0]["score"] < got["menu"]["conditions"][0]["bar"]


def test_test_node_scores_as_the_run_does_and_takes_params(api):
    frame = api.bundle()
    r = api.post("/api/scenarios/toy/test", {"frame": frame, "where": "states.list.identify[0]"})
    assert r.status_code == 200, r.text
    [res] = r.json()
    assert res["where"] == "states.list.identify[0]" and res["check"] == "true"
    strict = api.post("/api/scenarios/toy/test", {"frame": frame, "where": "states.list.identify[0]",
                                                  "params": {"expect": "absent"}}).json()[-1]
    assert strict["check"] != "true" and strict["score"] == res["score"]
    # The override was for this call only.
    again = api.post("/api/scenarios/toy/test", {"frame": frame, "where": "states.list.identify[0]"}).json()[-1]
    assert again["bar"] == res["bar"]


def test_test_node_runs_the_conditions_before_it(api):
    frame = api.bundle()
    r = api.post("/api/scenarios/toy/test", {"frame": frame, "where": "states.list.events.pick_row_0.conditions[1]"})
    assert r.status_code == 200, r.text
    assert [x["where"] for x in r.json()] == ["states.list.events.pick_row_0.conditions[0]",
                                             "states.list.events.pick_row_0.conditions[1]"]


def test_tools_refuse_with_a_sentence(api):
    frame = api.bundle()
    cases = [("/api/scenarios/toy/test", {"frame": frame, "where": "states.nope.identify[0]"}, 400),
             ("/api/scenarios/toy/test", {"frame": frame, "where": "states.list.identify[7]"}, 400),
             ("/api/scenarios/toy/test", {"frame": frame, "where": "rm -rf"}, 400),
             ("/api/scenarios/toy/identify", {"frame": "incident/nope/1"}, 404),
             ("/api/scenarios/nope/identify", {"frame": frame}, 404),
             ("/api/scenarios/toy/cut", {"frame": frame, "box": [-5, 0, 10, 10], "template": "go"}, 400),
             ("/api/scenarios/toy/cut", {"frame": frame, "box": BOX, "template": "../x"}, 400)]
    for path, body, code in cases:
        r = api.post(path, body)
        assert r.status_code == code and set(r.json()) == {"error"}, (path, body, r.text)


def test_cut_gives_the_exact_crop_as_the_next_variant(api):
    frame = api.bundle()
    r = api.post("/api/scenarios/toy/cut", {"frame": frame, "box": BOX, "template": "go"})
    assert r.status_code == 200, r.text
    cut = r.json()
    x, y, w, h = BOX
    assert cut["file"] == "templates/go.v2.png"           # go.png exists: the cut sits beside it
    assert (png(cut["png"]) == render("list")[y:y + h, x:x + w]).all()
    assert cut["box"] == BOX and cut["region"] == [x - 8, y - 8, w + 16, h + 16]
    fresh = api.post("/api/scenarios/toy/cut", {"frame": frame, "box": BOX, "template": "brand_new"}).json()
    assert fresh["file"] == "templates/brand_new.png"
    # The cut goes live only through a draft, like every other edit.
    d = api.post("/api/scenarios/toy/drafts", {"patch": {cut["file"]: {"base64": cut["png"]}}, "reason": "re-cut go"})
    assert d.status_code == 200, d.text
