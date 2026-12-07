# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Frames and crops served by reference."""
import cv2
import numpy as np
import pytest
from starlette.testclient import TestClient

from fixtures.toy import render
from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon import frames as frames_mod
from playlikeme.daemon.app import create_app
from playlikeme.frame import Frame
from playlikeme.imageio import write_image

PORT = 47615
TOKEN = "t0ken-for-tests"
BASE = f"http://127.0.0.1:{PORT}"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
IMG = render("list")
H, W = IMG.shape[:2]


@pytest.fixture
def env(tmp_path):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    run = auth.ws.new_run("toy")
    fid = run.frames.put(Frame(IMG, 0, 0))
    d = auth.ws.incidents_dir / "b1" / "frames"
    write_image(d / "000003.png", IMG)
    client = TestClient(create_app(auth, TOKEN, PORT), base_url=BASE)
    return client, f"run/{run.id}/{fid}"


def _png(r):
    return cv2.imdecode(np.frombuffer(r.content, np.uint8), cv2.IMREAD_COLOR)


def test_run_frame_png(env):
    client, ref = env
    r = client.get("/frames/" + ref, headers=AUTH)
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    assert r.headers["cache-control"] == "private, max-age=31536000, immutable"
    assert r.headers["etag"]
    assert np.array_equal(_png(r), IMG)


def test_incident_frame_png(env):
    client, _ = env
    r = client.get("/frames/incident/b1/3", headers=AUTH)
    assert r.status_code == 200 and np.array_equal(_png(r), IMG)


def test_etag_follows_content(env):
    client, ref = env
    a = client.get("/frames/" + ref, headers=AUTH).headers["etag"]
    assert client.get("/frames/" + ref, headers=AUTH).headers["etag"] == a
    assert client.get("/frames/" + ref + "?max=100", headers=AUTH).headers["etag"] != a


def test_box_crop_size(env):
    client, ref = env
    r = client.get("/frames/" + ref + "?box=10,20,30,40", headers=AUTH)
    assert _png(r).shape[:2] == (40, 30)
    r = client.get("/frames/" + ref + f"?box={W - 5},{H - 5},50,50", headers=AUTH)
    assert _png(r).shape[:2] == (5, 5)


def test_max_downscale(env):
    client, ref = env
    img = _png(client.get("/frames/" + ref + "?max=100", headers=AUTH))
    assert max(img.shape[:2]) == 100
    img = _png(client.get("/frames/" + ref + "?max=99999", headers=AUTH))
    assert img.shape[:2] == (H, W)


def test_gone_frame_404(env):
    client, _ = env
    for ref in ("run/toy-0001/0123456789abcdef", "incident/b1/9"):
        r = client.get("/frames/" + ref, headers=AUTH)
        assert r.status_code == 404 and r.json() == {"error": "that frame is no longer kept"}


def test_malformed_ref_400(env):
    client, ref = env
    for bad in ("nonsense", "run/toy-0001", "incident/b1/x"):
        r = client.get("/frames/" + bad, headers=AUTH)
        assert r.status_code == 400 and set(r.json()) == {"error"}, bad
    for q in ("box=1,2,3", "box=a,b,c,d", "box=1,2,0,5", "max=0", "max=x"):
        r = client.get("/frames/" + ref + "?" + q, headers=AUTH)
        assert r.status_code == 400 and set(r.json()) == {"error"}, q
    r = client.get("/frames/" + ref + f"?box={W + 10},0,5,5", headers=AUTH)
    assert r.status_code == 400


def test_traversal_refused(env):
    client, _ = env
    for path in ("/frames/run/../../x", "/frames/run/%2e%2e/%2e%2e/x", "/frames/run/..%2F..%2Fx",
                 "/frames/incident/..%2Fb1/3"):
        r = client.get(path, headers=AUTH)
        assert r.status_code in (400, 404) and set(r.json()) == {"error"}, path


def test_query_token_serves_frames(env):
    client, _ = env
    assert client.get("/frames/incident/b1/3?token=" + TOKEN).status_code == 200


def test_encode_helper():
    out = frames_mod.encode(IMG, box=(0, 0, 10, 10), pad=5)
    assert cv2.imdecode(np.frombuffer(out, np.uint8), cv2.IMREAD_COLOR).shape[:2] == (15, 15)
    out = frames_mod.encode(IMG, box=(10, 10, 10, 10), pad=5)
    assert cv2.imdecode(np.frombuffer(out, np.uint8), cv2.IMREAD_COLOR).shape[:2] == (20, 20)
    out = frames_mod.encode(IMG, max_side=50)
    assert max(cv2.imdecode(np.frombuffer(out, np.uint8), cv2.IMREAD_COLOR).shape[:2]) == 50
