# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The WebSocket stream: a snapshot, then every bus item, never a poll."""
import threading

import pytest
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
    assert len(rig.bus._subs) == 0
    with rig.client.websocket_connect(WS, headers=HOST) as ws:
        ws.receive_json()
        assert len(rig.bus._subs) == 1
    # The server side unwinds just after the client closes; wait on the bus, not the clock.
    deadline_hit = threading.Event()
    timer = threading.Timer(WAIT_S, deadline_hit.set)
    timer.start()
    try:
        while rig.bus._subs and not deadline_hit.is_set():
            deadline_hit.wait(0.01)
    finally:
        timer.cancel()
    assert len(rig.bus._subs) == 0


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
