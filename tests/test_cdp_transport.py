# PlayLikeMe - tests for the CDP transport
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json
import socket

import pytest

from playlikeme.backends.base import BackendError
from playlikeme.backends.cdp.transport import CdpError, Transport


class FakeWs:
    """Replays scripted replies; a reply may be an exception to raise."""

    def __init__(self, replies):
        self.replies = list(replies)
        self.sent = []
        self.timeout = None
        self.closed = False

    def send(self, text):
        self.sent.append(json.loads(text))

    def recv(self):
        item = self.replies.pop(0)
        if isinstance(item, Exception):
            raise item
        return json.dumps(item)

    def settimeout(self, t):
        self.timeout = t

    def close(self):
        self.closed = True


def test_call_skips_events_and_matches_id():
    ws = FakeWs([{"method": "Page.loadEventFired"}, {"id": 99, "result": {}},
                 {"id": 1, "result": {"ok": True}}])
    assert Transport(ws).call("Page.enable", x=1) == {"ok": True}
    assert ws.sent == [{"id": 1, "method": "Page.enable", "params": {"x": 1}}]


def test_error_reply_raises_with_method():
    ws = FakeWs([{"id": 1, "error": {"message": "nope"}}])
    with pytest.raises(CdpError, match="Page.x: nope"):
        Transport(ws).call("Page.x")


def test_cdp_error_is_a_backend_error():
    assert issubclass(CdpError, BackendError)


def test_timeout_raises_not_hangs():
    ws = FakeWs([socket.timeout("timed out")])
    t = Transport(ws, timeout_s=2.5)
    with pytest.raises(CdpError, match="Page.captureScreenshot: no reply"):
        t.call("Page.captureScreenshot")
    assert ws.timeout == pytest.approx(2.5, abs=0.05)


def test_closed_socket_raises():
    ws = FakeWs([ConnectionResetError("reset")])
    with pytest.raises(CdpError, match="no reply"):
        Transport(ws).call("Runtime.evaluate")


def test_failed_call_closes_transport():
    ws = FakeWs([socket.timeout("timed out")])
    t = Transport(ws)
    with pytest.raises(CdpError):
        t.call("Page.x")
    assert ws.closed and t.closed
    with pytest.raises(CdpError, match="closed"):
        t.call("Page.y")


def test_ids_increase():
    ws = FakeWs([{"id": 1, "result": {}}, {"id": 2, "result": {}}])
    t = Transport(ws)
    t.call("A"); t.call("B")
    assert [m["id"] for m in ws.sent] == [1, 2]



class ChattyWs(FakeWs):
    """Sends an event every 50 ms and never the reply."""

    def __init__(self, replies):
        super().__init__(replies)
        self.recvs = 0

    def recv(self):
        import time
        self.recvs += 1
        if self.recvs > 40:  # 2 s: fail the test instead of hanging the suite
            raise AssertionError("the call kept waiting past its timeout")
        time.sleep(0.05)
        return json.dumps({"method": "Page.frameNavigated"})


def test_timeout_is_one_deadline_per_call():
    import time
    t = Transport(ChattyWs([]), timeout_s=0.3)
    start = time.monotonic()
    with pytest.raises(CdpError, match="no reply"):
        t.call("Page.x")
    assert time.monotonic() - start < 1.0


def test_per_call_timeout():
    ws = FakeWs([{"id": 1, "result": {}}])
    Transport(ws, timeout_s=10).call("Input.x", timeout_s=2)
    assert ws.timeout == pytest.approx(2, abs=0.05)
