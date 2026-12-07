# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest
from starlette.responses import JSONResponse
from starlette.routing import Route, WebSocketRoute
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon.app import create_app

PORT = 47615
TOKEN = "t0ken-for-tests"
BASE = f"http://127.0.0.1:{PORT}"
AUTH = {"Authorization": f"Bearer {TOKEN}"}

# Later tasks append their routes here.
GUARDED_PATHS = ["/api/ping"]


@pytest.fixture
def app(tmp_path):
    return create_app(Authoring(toy_workspace(tmp_path), FakeClock()), TOKEN, PORT)


@pytest.fixture
def client(app):
    return TestClient(app, base_url=BASE)


@pytest.mark.parametrize("path", GUARDED_PATHS)
def test_foreign_host_origin_token_refused_everywhere(client, path):
    r = client.get(path, headers={**AUTH, "Host": f"evil.test:{PORT}"})
    assert r.status_code == 421 and r.json() == {"error": "wrong host"}
    r = client.get(path, headers={**AUTH, "Origin": "http://evil.test"})
    assert r.status_code == 403 and r.json() == {"error": "wrong origin"}
    r = client.get(path)
    assert r.status_code == 401 and r.json() == {"error": "token required"}
    r = client.get(path, headers={"Authorization": "Bearer wrong"})
    assert r.status_code == 401
    assert client.get(path, headers=AUTH).status_code == 200
    r = client.get(path, headers={**AUTH, "Origin": f"http://localhost:{PORT}"})
    assert r.status_code == 200


def test_ping_body(client):
    assert client.get("/api/ping", headers=AUTH).json() == {"ok": True}


def test_localhost_host_is_accepted(app):
    c = TestClient(app, base_url=f"http://localhost:{PORT}")
    assert c.get("/api/ping", headers=AUTH).status_code == 200


def test_wrong_port_host_refused(client):
    r = client.get("/api/ping", headers={**AUTH, "Host": "127.0.0.1:1"})
    assert r.status_code == 421


def test_query_token_only_where_allowed(app):
    async def ws_ok(ws):
        await ws.accept()
        await ws.send_text("hi")
        await ws.close()

    app.router.routes.append(WebSocketRoute("/ws", ws_ok))
    app.router.routes.append(Route("/frames/x", _ok))
    c = TestClient(app, base_url=BASE)
    assert c.get("/frames/x?token=" + TOKEN).status_code == 200
    assert c.get("/frames/x?token=bad").status_code == 401
    assert c.get("/api/ping?token=" + TOKEN).status_code == 401


async def _ok(request):
    return JSONResponse({"ok": True})


def test_websocket_refused_with_1008(app):
    async def ws_ok(ws):
        await ws.accept()
        await ws.send_text("hi")
        await ws.close()

    app.router.routes.append(WebSocketRoute("/ws", ws_ok))
    c = TestClient(app, base_url=BASE)
    for url, headers in [
        ("/ws", {"Host": f"127.0.0.1:{PORT}"}),
        ("/ws?token=bad", {"Host": f"127.0.0.1:{PORT}"}),
        (f"/ws?token={TOKEN}", {"Host": f"127.0.0.1:{PORT}", "Origin": "http://evil.test"}),
        (f"/ws?token={TOKEN}", {"Host": f"evil.test:{PORT}"}),
    ]:
        with pytest.raises(WebSocketDisconnect) as e:
            with c.websocket_connect(url, headers=headers):
                pass
        assert e.value.code == 1008
    with c.websocket_connect(f"/ws?token={TOKEN}",
                             headers={"Host": f"127.0.0.1:{PORT}"}) as ws:
        assert ws.receive_text() == "hi"
