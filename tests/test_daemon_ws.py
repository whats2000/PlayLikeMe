# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The WebSocket stream: a snapshot, then every bus item, never a poll."""
import socket
import threading
import time

import anyio
import httpx
import pytest
import uvicorn
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from fixtures.toy import render
from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.backends.replay import ReplayBackend
from playlikeme.clock import FakeClock
from playlikeme.daemon.app import create_app
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.host import RunnerHost

from test_authoring_drafts import yaml_with
from test_daemon_api import AUTH, BASE, PORT, TOKEN
from test_daemon_host import WAIT_S, endless_backend, frames

WS = f"/ws?token={TOKEN}"
HOST = {"Host": f"127.0.0.1:{PORT}"}


class Rig:
    def __init__(self, tmp_path, backend_factory=endless_backend, ping_s=20.0):
        self.auth = Authoring(toy_workspace(tmp_path), FakeClock())
        self.bus = Bus()
        self.host = RunnerHost(self.auth, self.bus, FakeClock, backend_factory)
        self.client = TestClient(create_app(self.auth, TOKEN, PORT, self.host, self.bus,
                                            ws_ping_s=ping_s), base_url=BASE)


@pytest.fixture
def rig(tmp_path):
    r = Rig(tmp_path)
    yield r
    r.host.shutdown()


def next_item(ws, skip=("ping",)):
    while (item := ws.receive_json())["type"] in skip:
        pass
    return item


def test_ws_snapshot_then_steps(tmp_path, rig):
    with rig.client.websocket_connect(WS, headers=HOST) as ws:
        snap = ws.receive_json()
        assert snap["type"] == "snapshot" and snap["pending"] == 0
        [s] = snap["status"]
        assert s["id"] == "toy" and s["run_status"] is None
        assert snap["live"] == {"toy": {"live": 1, "going_live": None, "pinned": None}}
        rid = rig.host.replay("toy", frames(tmp_path, 5))
        steps = [next_item(ws) for _ in range(5)]
        assert [(i["type"], i["run"], i["seq"]) for i in steps] == [("step", rid, n) for n in range(5)]


def test_ws_refused_without_token(rig):
    for url in ("/ws", "/ws?token=bad"):
        with pytest.raises(WebSocketDisconnect) as e:
            with rig.client.websocket_connect(url, headers=HOST):
                pass
        assert e.value.code == 1008


def test_ws_disconnect_releases_subscription(rig):
    assert rig.bus.subscriber_count() == 0
    with rig.client.websocket_connect(WS, headers=HOST) as ws:
        ws.receive_json()
        assert rig.bus.subscriber_count() == 1
    # The server side unwinds just after the client closes; wait on the bus, not the clock.
    deadline_hit = threading.Event()
    timer = threading.Timer(WAIT_S, deadline_hit.set)
    timer.start()
    try:
        while rig.bus.subscriber_count() and not deadline_hit.is_set():
            deadline_hit.wait(0.01)
    finally:
        timer.cancel()
    assert rig.bus.subscriber_count() == 0


def test_ws_pings_when_quiet(tmp_path):
    r = Rig(tmp_path, ping_s=0.05)
    try:
        with r.client.websocket_connect(WS, headers=HOST) as ws:
            assert ws.receive_json()["type"] == "snapshot"
            assert ws.receive_json() == {"type": "ping"}
            assert ws.receive_json() == {"type": "ping"}
    finally:
        r.host.shutdown()


def test_ws_forwards_gap_markers(rig):
    with rig.client.websocket_connect(WS, headers=HOST) as ws:
        ws.receive_json()
        rig.bus.publish({"type": "gap", "dropped": 7})
        assert next_item(ws) == {"type": "gap", "dropped": 7}


class Gated(ReplayBackend):
    """Captures one frame per permit, so a test moves the run a step at a time."""
    def __init__(self):
        super().__init__([render(("menu", "list", "result")[i % 3]) for i in range(30)], FakeClock())
        self.permits = threading.Semaphore(0)

    def capture(self):
        assert self.permits.acquire(timeout=WAIT_S)
        return super().capture()


def test_ws_go_live_at_safe_point_pushes_live_and_pending(tmp_path):
    backend = Gated()
    r = Rig(tmp_path, lambda target: backend)
    try:
        with r.client.websocket_connect(WS, headers=HOST) as ws:
            ws.receive_json()
            rid = r.host.start("toy", "tab", mode="observe")
            backend.permits.release()
            assert next_item(ws, skip=("ping", "run"))["type"] == "step"
            ref = r.client.post("/api/scenarios/toy/drafts", headers=AUTH, json={
                "patch": {"toy.yaml": {"text": yaml_with(go_threshold=0.85)}}, "reason": "tune"}).json()["ref"]
            resp = r.client.post("/api/scenarios/toy/go-live", headers=AUTH, json={"ref": ref}).json()
            assert resp["going_live"] == 2 and resp["live"] == 1  # waits for the runner
            seen = []
            for _ in range(6):
                backend.permits.release()
                while True:
                    item = next_item(ws)
                    seen.append(item)
                    if item["type"] == "step" and item["run"] == rid:
                        break
                if item["swapped"]:
                    break
            assert item["swapped"], seen
            after = [next_item(ws), next_item(ws)]
            assert after[0] == {"type": "live", "scenario": "toy", "live": 2,
                                "going_live": None, "pinned": None}
            assert after[1] == {"type": "pending", "count": 0}
            r.host.stop(rid)
            backend.permits.release()
    finally:
        r.host.shutdown()


def test_ws_snapshot_status_survives_a_swapped_step_without_scenario(rig):
    with rig.client.websocket_connect(WS, headers=HOST) as ws:
        ws.receive_json()
        rig.bus.publish({"type": "step", "run": "x", "seq": 1, "swapped": True})
        assert next_item(ws)["type"] == "step"
        rig.bus.publish({"type": "pending", "count": 5})
        assert next_item(ws) == {"type": "pending", "count": 5}


def test_ws_real_overflow_sends_a_gap_before_the_next_item(tmp_path, monkeypatch):
    r = Rig(tmp_path)
    try:
        real = r.bus.subscribe
        monkeypatch.setattr(r.bus, "subscribe", lambda maxsize=256: real(1))
        entered, release, pending = threading.Event(), threading.Event(), r.auth.pending

        def slow_pending():
            entered.set()
            assert release.wait(WAIT_S)
            return pending()

        monkeypatch.setattr(r.auth, "pending", slow_pending)
        with r.client.websocket_connect(WS, headers=HOST) as ws:
            assert entered.wait(WAIT_S)  # subscribed, snapshot not yet sent
            for seq in range(3):
                r.bus.publish({"type": "step", "scenario": "toy", "run": "x", "seq": seq,
                               "swapped": False})
            release.set()
            assert ws.receive_json()["type"] == "snapshot"
            assert ws.receive_json() == {"type": "gap", "dropped": 2}
            assert ws.receive_json()["seq"] == 2
    finally:
        r.host.shutdown()


def _scope(app, ping=True):
    return {"type": "websocket", "path": "/ws", "raw_path": b"/ws",
            "query_string": f"token={TOKEN}".encode(), "headers": [(b"host", f"127.0.0.1:{PORT}".encode())],
            "client": ("127.0.0.1", 1), "server": ("127.0.0.1", PORT), "scheme": "ws",
            "root_path": "", "subprotocols": [], "app": app}


def _silent_client(app, on_send=None):
    """An ASGI websocket client that never sends a disconnect."""
    async def run():
        first = [True]

        async def receive():
            if first[0]:
                first[0] = False
                return {"type": "websocket.connect"}
            await anyio.sleep(3600)

        async def send(msg):
            if on_send:
                on_send(msg)
        await app(_scope(app), receive, send)
    return run


def test_ws_client_vanishing_mid_send_raises_nothing(tmp_path):
    bus = Bus()
    app = create_app(Authoring(toy_workspace(tmp_path), FakeClock()), TOKEN, PORT, None, bus, ws_ping_s=0.02)
    sent = []

    def on_send(msg):
        sent.append(msg["type"])
        if len(sent) >= 3:  # accept, snapshot, then the connection resets
            raise OSError("connection reset")

    async def main():
        with anyio.fail_after(WAIT_S):
            await _silent_client(app, on_send)()

    anyio.run(main)  # an escaping exception (group) fails the test here
    assert bus.subscriber_count() == 0


def test_ws_readers_do_not_starve_api_calls(tmp_path):
    bus = Bus()
    app = create_app(Authoring(toy_workspace(tmp_path), FakeClock()), TOKEN, PORT, None, bus, ws_ping_s=5.0)
    n = 45  # past anyio's default pool of 40 threads

    async def main():
        ready = [anyio.Event() for _ in range(n)]
        async with anyio.create_task_group() as tg:
            for ev in ready:
                tg.start_soon(_silent_client(app, lambda m, ev=ev: ev.set()
                                             if m["type"] == "websocket.send" else None))
            with anyio.fail_after(WAIT_S):
                for ev in ready:
                    await ev.wait()
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url=BASE) as c:
                t0 = time.perf_counter()
                resp = await c.get("/api/status", headers=AUTH)
                took = time.perf_counter() - t0
            tg.cancel_scope.cancel()
        return resp.status_code, took

    code, took = anyio.run(main)
    assert code == 200 and took < 1.0, took  # it was ~ping_s behind the readers before
    assert bus.subscriber_count() == 0


def test_ws_over_a_real_socket(tmp_path):
    from websockets.sync.client import connect
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen()
    port = sock.getsockname()[1]
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    app = create_app(auth, TOKEN, port, None, Bus())
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning"))
    t = threading.Thread(target=server.run, kwargs={"sockets": [sock]})
    t.start()
    try:
        with connect(f"ws://127.0.0.1:{port}/ws?token={TOKEN}", open_timeout=WAIT_S) as ws:
            import json
            assert json.loads(ws.recv(timeout=WAIT_S))["type"] == "snapshot"
    finally:
        server.should_exit = True
        t.join(WAIT_S)
        sock.close()
    assert not t.is_alive()


# -- scenario lists: an older one never follows a newer one --------------------------------------------

def test_a_list_read_before_a_newer_one_is_not_published_after_it(monkeypatch):
    """Two changes read the list at once; the first read is slow. Sent in the order the reads
    end, the older list would follow the newer and undo a scenario just added on every panel."""
    from types import SimpleNamespace
    from playlikeme.daemon import api as api_mod
    bus = Bus()
    sub = bus.subscribe()
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(bus=bus)))
    second_done = anyio.Event()
    calls = []

    async def status(_request):
        n = len(calls)
        calls.append(n)
        if n == 0:
            await second_done.wait()
            return [{"id": "toy", "live": None}]
        return [{"id": "toy", "live": None}, {"id": "made", "live": None}]

    monkeypatch.setattr(api_mod, "status", status)

    async def main():
        async with anyio.create_task_group() as tg:
            tg.start_soon(api_mod._publish_scenarios, request)
            await anyio.sleep(0.01)
            await api_mod._publish_scenarios(request)
            second_done.set()
    anyio.run(main)
    got = []
    while (item := sub.get(0.05)) is not None:
        got.append([s["id"] for s in item["status"]])
    assert got == [["toy", "made"]]


def test_a_list_read_before_the_snapshot_does_not_follow_it(tmp_path, rig):
    """A list whose read began before the panel's snapshot is older than the snapshot: on the
    socket after it, it would undo what the snapshot already says."""
    from playlikeme.daemon import api as api_mod
    app = rig.client.app
    older = api_mod.lists(app).begin()   # a read under way when the panel connects
    with rig.client.websocket_connect(WS, headers=HOST) as ws:
        assert ws.receive_json()["type"] == "snapshot"
        rig.bus.publish(api_mod.scenarios_item(app, older, [{"id": "old", "live": None}]))
        newer = api_mod.lists(app).begin()
        rig.bus.publish(api_mod.scenarios_item(app, newer, [{"id": "toy", "live": None}]))
        item = next_item(ws)
        assert item["type"] == "scenarios" and [s["id"] for s in item["status"]] == ["toy"]
        assert set(item) == {"type", "status", "live"}   # the read's number stays in the daemon


def test_a_snapshot_a_newer_list_overtook_has_that_list(rig, monkeypatch):
    """A scenario is added while a panel's slow snapshot is being read: the panel already shows the
    new one, and a snapshot without it would read as deleted and take the panel elsewhere."""
    from playlikeme.daemon import api as api_mod
    app, real = rig.client.app, api_mod.status

    async def status(request):
        entries = await real(request)
        # read; before it is sent, the add's own list goes out
        found = api_mod.lists(app)
        assert found.newest(found.begin(), [*entries, {"id": "made", "live": None}])
        return entries

    monkeypatch.setattr(api_mod, "status", status)
    with rig.client.websocket_connect(WS, headers=HOST) as ws:
        snap = ws.receive_json()
    assert snap["type"] == "snapshot" and [s["id"] for s in snap["status"]] == ["toy", "made"]
    assert set(snap["live"]) == {"toy", "made"} and api_mod.LISTED not in snap
