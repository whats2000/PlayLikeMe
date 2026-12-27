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
from fixtures.workspace import incident_folder, toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon import frames as frames_mod
from playlikeme.daemon.app import create_app
from playlikeme.frame import Frame
from playlikeme.imageio import write_image
from playlikeme.store.git import StoreError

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
    d = incident_folder(auth.ws, "toy-000001-stuck") / "frames"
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
    assert r.headers["etag"].startswith('"')
    assert np.array_equal(_png(r), IMG)


def test_incident_frame_png(env):
    client, _ = env
    r = client.get("/frames/incident/toy-000001-stuck/3", headers=AUTH)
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
    for ref in ("run/toy-0001/0123456789abcdef", "incident/toy-000001-stuck/9"):
        r = client.get("/frames/" + ref, headers=AUTH)
        assert r.status_code == 404 and r.json() == {"error": "that frame is no longer kept"}


def test_malformed_ref_400(env):
    client, ref = env
    for bad in ("nonsense", "run/toy-0001", "incident/toy-000001-stuck/x"):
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
    assert client.get("/frames/incident/toy-000001-stuck/3?token=" + TOKEN).status_code == 200


def test_encode_helper():
    out = frames_mod.encode(IMG, box=(0, 0, 10, 10), pad=5)
    assert cv2.imdecode(np.frombuffer(out, np.uint8), cv2.IMREAD_COLOR).shape[:2] == (15, 15)
    out = frames_mod.encode(IMG, box=(10, 10, 10, 10), pad=5)
    assert cv2.imdecode(np.frombuffer(out, np.uint8), cv2.IMREAD_COLOR).shape[:2] == (20, 20)
    out = frames_mod.encode(IMG, max_side=50)
    assert max(cv2.imdecode(np.frombuffer(out, np.uint8), cv2.IMREAD_COLOR).shape[:2]) == 50


def test_incident_ref_is_not_immutable(env):
    client, ref = env
    r = client.get("/frames/incident/toy-000001-stuck/3", headers=AUTH)
    assert r.headers["cache-control"] == "private, no-cache"
    assert client.get("/frames/" + ref, headers=AUTH).headers["cache-control"].endswith("immutable")


@pytest.mark.parametrize("path", ["incident/toy-000001-stuck/3", None])
def test_if_none_match_gives_304(env, path):
    client, ref = env
    url = "/frames/" + (path or ref)
    first = client.get(url, headers=AUTH)
    r = client.get(url, headers={**AUTH, "If-None-Match": first.headers["etag"]})
    assert r.status_code == 304 and r.content == b""
    assert r.headers["etag"] == first.headers["etag"]
    r = client.get(url, headers={**AUTH, "If-None-Match": '"other"'})
    assert r.status_code == 200 and r.content == first.content


def test_negative_box_origin_is_clipped(env):
    client, ref = env
    r = client.get("/frames/" + ref + "?box=-10,-10,30,40", headers=AUTH)
    assert r.status_code == 200 and _png(r).shape[:2] == (30, 20)
    assert client.get("/frames/" + ref + "?box=-50,0,30,40", headers=AUTH).status_code == 400
    assert client.get("/frames/" + ref + "?box=1,1,0,5", headers=AUTH).status_code == 400


def test_encode_rejects_bad_numbers():
    for kw in ({"max_side": 0}, {"max_side": -3}, {"pad": -1}):
        with pytest.raises(ValueError):
            frames_mod.encode(IMG, **kw)


def test_bad_token_on_real_frame_route(env):
    client, _ = env
    assert client.get("/frames/incident/toy-000001-stuck/3?token=bad").status_code == 401


def test_unreadable_frame_is_a_sentence(env):
    client, _ = env
    bad = incident_folder(client.app.state.auth.ws, "toy-000001-stuck") / "frames" / "000004.png"
    bad.write_bytes(b"not a png")
    r = client.get("/frames/incident/toy-000001-stuck/4", headers=AUTH)
    assert r.status_code == 500 and r.json() == {"error": "that frame could not be read"}


def test_live_frame_answers_and_refuses(env):
    client, _ = env

    class Host:
        def look(self, run, max_side=None):
            if run != "toy-0001":
                raise StoreError(f"no run {run}")
            return self.got and (7, frames_mod.encode(IMG, max_side=max_side))
    host = client.app.state.host_runner = Host()
    host.got = True
    r = client.get("/frames/live/toy-0001?max=64", headers=AUTH)
    assert r.status_code == 200 and r.headers["x-step"] == "7" and r.headers["cache-control"] == "no-store"
    assert max(_png(r).shape[:2]) == 64
    host.got = None
    assert client.get("/frames/live/toy-0001", headers=AUTH).status_code == 204
    assert client.get("/frames/live/other", headers=AUTH).status_code == 404
    assert client.get("/frames/live/toy-0001?max=0", headers=AUTH).status_code == 400
    assert client.get("/frames/live/toy-0001").status_code == 401
