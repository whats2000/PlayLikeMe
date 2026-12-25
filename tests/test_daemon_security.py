# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest
from starlette.responses import JSONResponse
from starlette.routing import Route, WebSocketRoute
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from fixtures.toy import render
from fixtures.workspace import incident_folder, toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon.app import create_app
from playlikeme.imageio import write_image

PORT = 47615
TOKEN = "t0ken-for-tests"
BASE = f"http://127.0.0.1:{PORT}"
AUTH = {"Authorization": f"Bearer {TOKEN}"}

# Later tasks append their routes here.
GUARDED_PATHS = ["/api/ping", "/api/status", "/frames/incident/toy-000001-stuck/3", "/ws", "/mcp"]
# An MCP request the server answers 200: the client's first message.
MCP_INIT = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2025-06-18", "capabilities": {},
                       "clientInfo": {"name": "t", "version": "1"}}}
MCP_ACCEPT = {"Accept": "application/json, text/event-stream"}


@pytest.fixture
def app(tmp_path):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    write_image(incident_folder(auth.ws, "toy-000001-stuck") / "frames" / "000003.png", render("list"))
    return create_app(auth, TOKEN, PORT)


@pytest.fixture
def client(app):
    with TestClient(app, base_url=BASE) as c:  # runs the lifespan: the MCP session manager
        yield c


def _allowed(client, path, headers):
    if path == "/mcp":
        return client.post(path, headers={**headers, **MCP_ACCEPT}, json=MCP_INIT)
    return client.get(path, headers=headers)


@pytest.mark.parametrize("path", GUARDED_PATHS)
def test_foreign_host_origin_token_refused_everywhere(client, path):
    if path == "/ws":
        _ws_refused_everywhere(client)
        return
    r = client.get(path, headers={**AUTH, "Host": f"evil.test:{PORT}"})
    assert r.status_code == 421 and r.json() == {"error": "wrong host"}
    r = client.get(path, headers={**AUTH, "Origin": "http://evil.test"})
    assert r.status_code == 403 and r.json() == {"error": "wrong origin"}
    r = client.get(path)
    assert r.status_code == 401 and r.json() == {"error": "token required"}
    r = client.get(path, headers={"Authorization": "Bearer wrong"})
    assert r.status_code == 401
    assert _allowed(client, path, AUTH).status_code == 200
    r = _allowed(client, path, {**AUTH, "Origin": f"http://localhost:{PORT}"})
    assert r.status_code == 200


def _ws_refused_everywhere(client):
    """A websocket is refused before accept, by close code 1008, on each check."""
    host = {"Host": f"127.0.0.1:{PORT}"}
    for headers in ({**AUTH, "Host": f"evil.test:{PORT}"}, {**AUTH, **host, "Origin": "http://evil.test"},
                    host, {**host, "Authorization": "Bearer wrong"}):
        with pytest.raises(WebSocketDisconnect) as e:
            with client.websocket_connect("/ws", headers=headers):
                pass
        assert e.value.code == 1008
    for url, headers in (("/ws", AUTH), (f"/ws?token={TOKEN}", {}),
                         ("/ws", {**AUTH, "Origin": f"http://localhost:{PORT}"})):
        with client.websocket_connect(url, headers={**host, **headers}) as ws:
            assert ws.receive_json()["type"] == "snapshot"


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

    app.router.routes.insert(0, WebSocketRoute("/ws", ws_ok))
    app.router.routes.insert(0, Route("/frames/x", _ok))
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

    app.router.routes.insert(0, WebSocketRoute("/ws", ws_ok))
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


def _with_page(app):
    async def page(request):
        return JSONResponse({"page": True})

    async def frames(request):
        return JSONResponse({"ok": True})

    async def ws_ok(ws):
        await ws.accept()
        await ws.send_text("hi")
        await ws.close()

    app.router.routes.insert(0, Route("/", page))  # ahead of the real home page
    app.router.routes.insert(0, Route("/frames/x", frames, methods=["GET", "POST"]))
    app.router.routes.append(Route("/wsx", page))
    app.router.routes.insert(0, WebSocketRoute("/ws", ws_ok))
    return TestClient(app, base_url=BASE, follow_redirects=False)


def test_page_token_hands_off_to_cookie(app):
    c = _with_page(app)
    r = c.get(f"/?token={TOKEN}")
    assert r.status_code == 303 and r.headers["location"] == "/"
    cookie = r.headers["set-cookie"]
    assert f"plm_token_{PORT}={TOKEN}" in cookie
    for flag in ("HttpOnly", "SameSite=strict", "Path=/"):
        assert flag.lower() in cookie.lower()
    assert "domain" not in cookie.lower() and "secure" not in cookie.lower()
    assert c.head(f"/?token={TOKEN}").status_code == 303
    r = c.get("/")  # the client kept the cookie
    assert r.status_code == 200 and r.json() == {"page": True}
    assert c.get("/api/ping").status_code == 200


def test_page_bad_or_missing_token_is_401(app):
    c = _with_page(app)
    assert c.get("/?token=bad").status_code == 401
    assert c.get("/").status_code == 401
    assert c.post(f"/?token={TOKEN}").status_code == 401


def test_page_redirect_still_checks_host_and_origin(app):
    c = _with_page(app)
    r = c.get(f"/?token={TOKEN}", headers={"Origin": "http://evil.test"})
    assert r.status_code == 403
    r = c.get(f"/?token={TOKEN}", headers={"Host": f"evil.test:{PORT}"})
    assert r.status_code == 421


def test_cookie_alone_authorises_http_and_websocket(app):
    c = _with_page(app)
    cookies = {"Cookie": f"plm_token_{PORT}={TOKEN}"}
    assert c.get("/api/ping", headers=cookies).status_code == 200
    with c.websocket_connect("/ws", headers={
            "Host": f"127.0.0.1:{PORT}", **cookies}) as ws:
        assert ws.receive_text() == "hi"
    bad = {"Cookie": f"plm_token_{PORT}=bad"}
    assert c.get("/api/ping", headers=bad).status_code == 401


def test_cookie_for_another_port_is_ignored(app):
    c = _with_page(app)
    other = {"Cookie": f"plm_token_{PORT + 1}={TOKEN}"}
    assert c.get("/api/ping", headers=other).status_code == 401


def test_cookie_does_not_bypass_host_or_origin(app):
    c = _with_page(app)
    cookies = {"Cookie": f"plm_token_{PORT}={TOKEN}"}
    r = c.get("/api/ping", headers={**cookies, "Origin": "http://evil.test"})
    assert r.status_code == 403


def test_query_token_exact_paths_and_get_only(app):
    c = _with_page(app)
    assert c.get(f"/wsx?token={TOKEN}").status_code == 401
    assert c.get(f"/frames-evil?token={TOKEN}").status_code == 401
    assert c.get(f"/frames/x?token={TOKEN}").status_code == 200
    assert c.post(f"/frames/x?token={TOKEN}").status_code == 401


def test_missing_or_duplicate_host_is_421(app):
    from playlikeme.daemon.security import LocalOnly

    sent = []

    async def inner(scope, receive, send):
        raise AssertionError("must not reach the app")

    async def send(message):
        sent.append(message)

    import asyncio
    guard = LocalOnly(inner, TOKEN, PORT)
    base = [(b"authorization", f"Bearer {TOKEN}".encode())]
    good = (b"host", f"127.0.0.1:{PORT}".encode())
    for headers in (base, base + [good, good]):
        sent.clear()
        scope = {"type": "http", "method": "GET", "path": "/api/ping",
                 "query_string": b"", "headers": headers}
        asyncio.run(guard(scope, None, send))
        assert sent[0]["status"] == 421
