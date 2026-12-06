# PlayLikeMe - tests for CdpBackend, with a fake transport
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import base64

import cv2
import pytest

from fixtures.toy import render, write_toy_scenario
from playlikeme.backends.base import BackendError
from playlikeme.backends.cdp.backend import CdpBackend
from playlikeme.backends.cdp.transport import CdpError
from playlikeme.clock import FakeClock
from playlikeme.engine.incident import IncidentKind
from playlikeme.engine.runner import Mode, Runner
from playlikeme.geometry import Point
from playlikeme.scenario.load import load_scenario


def png(img):
    return base64.b64encode(cv2.imencode(".png", img)[1].tobytes()).decode()


class FakeTransport:
    def __init__(self, image, dpr=1.0, visibility="visible", fail_on=None):
        self.image, self.dpr, self.visibility = image, dpr, visibility
        self.fail_on = set(fail_on or ())
        self.calls = []
        self.closed = False

    def call(self, method, **params):
        self.calls.append((method, params))
        kind = params.get("type")
        if method in self.fail_on or kind in self.fail_on:
            self.closed = True
            raise CdpError(f"{method}: no reply (boom)")
        if method == "Runtime.evaluate":
            h, w = self.image.shape[:2]
            return {"result": {"value": [self.visibility, w / self.dpr, h / self.dpr, self.dpr]}}
        if method == "Page.captureScreenshot":
            return {"data": png(self.image)}
        return {}

    def close(self):
        self.closed = True

    def mouse(self):
        return [(p["type"], p["x"], p["y"]) for m, p in self.calls if m == "Input.dispatchMouseEvent"]


TARGETS = [{"type": "page", "title": "Toy", "url": "http://localhost/toy",
            "webSocketDebuggerUrl": "ws://fake/1"}]


@pytest.fixture
def backend():
    def make(image=None, **kw):
        fake = FakeTransport(image if image is not None else render("menu"), **kw)
        made = []

        def factory(url, timeout_s):
            made.append(url)
            fake.closed = False  # a new connection starts open
            return fake
        b = CdpBackend(FakeClock(), transport_factory=factory, targets=lambda port: TARGETS)
        b.attach("toy")
        b.fake, b.made = fake, made
        return b
    return make


def test_capture_returns_frame_and_new_seq_each_time(backend):
    b = backend()
    f0, f1 = b.capture(), b.capture()
    assert (f0.seq, f1.seq) == (0, 1)
    assert f0.size == (640, 360)
    assert (f0.image == render("menu")).all()


def test_capture_minimised_raises_at_once(backend):
    b = backend(visibility="hidden")
    with pytest.raises(BackendError, match="minimised"):
        b.capture()
    assert not any(m == "Page.captureScreenshot" for m, _ in b.fake.calls)


def test_capture_never_sends_clip(backend):
    b = backend()
    b.capture()
    [params] = [p for m, p in b.fake.calls if m == "Page.captureScreenshot"]
    assert "clip" not in params and params["fromSurface"] is True and params["format"] == "png"


def test_click_divides_by_dpr(backend):
    b = backend(dpr=1.25)
    b.capture()
    b.click(Point(500, 250))
    assert b.fake.mouse() == [("mouseMoved", 400, 200), ("mousePressed", 400, 200),
                              ("mouseReleased", 400, 200)]


def test_click_releases_after_failed_press(backend):
    b = backend(fail_on={"mousePressed"})
    with pytest.raises(BackendError):
        b.click(Point(10, 10))
    assert [k for k, _, _ in b.fake.mouse()][-1] == "mouseReleased"


def test_drag_releases_after_failed_move(backend):
    b = backend(fail_on={"mouseMoved"})
    with pytest.raises(BackendError):
        b.drag(Point(0, 0), Point(100, 0))
    assert [k for k, _, _ in b.fake.mouse()][-1] == "mouseReleased"


def test_drag_path(backend):
    b = backend()
    b.drag(Point(0, 0), Point(80, 40))
    kinds = [k for k, _, _ in b.fake.mouse()]
    assert kinds[0] == "mousePressed" and kinds[-1] == "mouseReleased"
    assert kinds.count("mouseMoved") == 8
    assert b.fake.mouse()[-1][1:] == (80, 40)


def test_wheel_sign(backend):
    b = backend()
    b.wheel(Point(5, 5), 120)
    [params] = [p for m, p in b.fake.calls if p.get("type") == "mouseWheel"]
    assert params["deltaY"] == 120


def test_key_releases(backend):
    b = backend(fail_on={"keyDown"})
    with pytest.raises(BackendError):
        b.key("Escape")
    assert [p["type"] for m, p in b.fake.calls if m == "Input.dispatchKeyEvent"] == ["keyDown", "keyUp"]


def test_transport_error_becomes_backend_error(backend):
    b = backend(fail_on={"Page.captureScreenshot"})
    with pytest.raises(BackendError):
        b.capture()


def test_reconnects_after_failed_call(backend):
    b = backend(fail_on={"Page.captureScreenshot"})
    with pytest.raises(BackendError):
        b.capture()
    b.fake.fail_on.clear()
    assert b.capture().seq == 0
    assert len(b.made) == 2


def test_health_reports_hidden(backend):
    h = backend(visibility="hidden").health()
    assert h.alive and not h.visible and not h.rendering


def test_health_reports_dead(backend):
    b = backend()
    b.fake.fail_on.add("Runtime.evaluate")
    h = b.health()
    assert not h.alive


def test_not_attached_raises():
    with pytest.raises(BackendError, match="not attached"):
        CdpBackend(FakeClock()).capture()


def test_runner_pauses_when_chrome_goes_away(backend, tmp_path):
    b = backend()
    loaded = load_scenario(write_toy_scenario(tmp_path))
    runner = Runner(loaded, b, b.clock, mode=Mode.OBSERVE)
    assert runner.step().state == "menu"
    b.fake.fail_on.add("Runtime.evaluate")
    report = runner.step()
    assert report.pause.kind is IncidentKind.CAPTURE_STALLED
    assert "Runtime.evaluate" in report.pause.reason


def test_click_releases_on_keyboard_interrupt(backend):
    b = backend()
    original = b.fake.call

    def interrupt(method, **params):
        if params.get("type") == "mousePressed":
            original(method, **params)
            raise KeyboardInterrupt
        return original(method, **params)
    b.fake.call = interrupt
    with pytest.raises(KeyboardInterrupt):
        b.click(Point(10, 10))
    assert [k for k, _, _ in b.fake.mouse()][-1] == "mouseReleased"
