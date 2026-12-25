# PlayLikeMe - tests for CdpBackend, with a fake transport
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import base64
import sys

import cv2
import pytest

from fixtures.toy import render, write_toy_scenario
from playlikeme.backends.base import BackendError
from playlikeme.backends.cdp.backend import CdpBackend
from playlikeme.backends.cdp.transport import CdpError
from playlikeme.clock import FakeClock
from playlikeme.engine.humanize import GesturePlan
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
        self.timeouts = []
        self.closed = False
        self.worlds = 0
        self.probes = []          # scripted probe values, consumed first
        self.lose_context = False
        self.data = None          # override the screenshot payload

    def call(self, method, timeout_s=None, **params):
        self.calls.append((method, params))
        self.timeouts.append((method, params.get("type"), timeout_s))
        kind = params.get("type")
        if method in self.fail_on or kind in self.fail_on:
            self.closed = True
            raise CdpError(f"{method}: no reply (boom)")
        if method == "Page.getFrameTree":
            return {"frameTree": {"frame": {"id": "main"}}}
        if method == "Page.createIsolatedWorld":
            self.worlds += 1
            return {"executionContextId": 100 + self.worlds}
        if method == "Runtime.evaluate":
            if self.lose_context:
                self.lose_context = False
                raise CdpError("Runtime.evaluate: Cannot find context with specified id")
            if self.probes:
                return {"result": {"value": self.probes.pop(0)}}
            h, w = self.image.shape[:2]
            return {"result": {"value": [self.visibility, w / self.dpr, h / self.dpr, self.dpr]}}
        if method == "Page.captureScreenshot":
            return {"data": self.data if self.data is not None else png(self.image)}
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
    with pytest.raises(BackendError, match="hidden"):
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
    b = backend()
    original = b.fake.call

    def fail_after_press(method, timeout_s=None, **params):
        if params.get("type") == "mouseMoved" and any(p.get("type") == "mousePressed" for _, p in b.fake.calls):
            b.fake.calls.append((method, params))
            raise CdpError("Input.dispatchMouseEvent: no reply (boom)")
        return original(method, timeout_s=timeout_s, **params)
    b.fake.call = fail_after_press
    with pytest.raises(BackendError):
        b.drag(Point(0, 0), Point(100, 0))
    assert [k for k, _, _ in b.fake.mouse()][-1] == "mouseReleased"


def test_drag_path(backend):
    b = backend()
    b.drag(Point(0, 0), Point(80, 40))
    kinds = [k for k, _, _ in b.fake.mouse()]
    assert kinds[:2] == ["mouseMoved", "mousePressed"] and kinds[-1] == "mouseReleased"
    assert kinds.count("mouseMoved") == 9          # to the start, then 8 steps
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


def key_calls(b):
    return [p for m, p in b.fake.calls if m == "Input.dispatchKeyEvent"]


@pytest.mark.parametrize("key, code, number, text", [
    ("Enter", "Enter", 13, "\r"), ("Escape", "Escape", 27, None), ("ArrowUp", "ArrowUp", 38, None),
    ("Shift", "ShiftLeft", 16, None), (" ", "Space", 32, " "), ("a", "KeyA", 65, "a"), ("7", "Digit7", 55, "7"),
    ("F5", "F5", 116, None),
])
def test_a_key_carries_what_a_real_one_does(backend, key, code, number, text):
    # older pages read keyCode or which, and others code: the name alone leaves those empty
    b = backend()
    b.key(key)
    down, up = key_calls(b)
    assert (down["key"], down["code"], down["windowsVirtualKeyCode"], down.get("text")) == (key, code, number, text)
    assert (up["key"], up["code"], up["windowsVirtualKeyCode"]) == (key, code, number) and "text" not in up


def test_a_key_nobody_listed_is_sent_by_its_name(backend):
    b = backend()
    b.key("MediaPlayPause")
    assert key_calls(b) == [{"type": "keyDown", "key": "MediaPlayPause"}, {"type": "keyUp", "key": "MediaPlayPause"}]


def test_a_planned_key_is_held(backend):
    # a game that reads the keyboard once a frame never sees one let go at once
    b = backend()
    seen = []
    b._sleep = lambda s: seen.append((s, [p["type"] for p in key_calls(b)]))
    b.key("Enter", plan=GesturePlan(hold_ms=110))
    assert seen == [(0.11, ["keyDown"])]
    assert [p["type"] for p in key_calls(b)] == ["keyDown", "keyUp"]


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

    def interrupt(method, timeout_s=None, **params):
        if params.get("type") == "mousePressed":
            original(method, **params)
            raise KeyboardInterrupt
        return original(method, timeout_s=timeout_s, **params)
    b.fake.call = interrupt
    with pytest.raises(KeyboardInterrupt):
        b.click(Point(10, 10))
    assert [k for k, _, _ in b.fake.mouse()][-1] == "mouseReleased"



def probe_of(img, dpr=1.0, visibility="visible"):
    h, w = img.shape[:2]
    return [visibility, w / dpr, h / dpr, dpr]


def test_hidden_after_capture_is_refused(backend):
    b = backend()
    img = b.fake.image
    b.fake.probes = [probe_of(img), probe_of(img, visibility="hidden")]
    with pytest.raises(BackendError, match="hidden"):
        b.capture()
    assert b.capture().seq == 0          # the refused capture used no seq


def test_scale_change_during_capture_is_refused(backend):
    b = backend()
    img = b.fake.image
    b.fake.probes = [probe_of(img), probe_of(img, dpr=1.25)]
    with pytest.raises(BackendError, match="scale"):
        b.capture()


def test_frame_size_must_match_reported_scale(backend):
    b = backend()                          # frames are 640x360 device px
    lie = ["visible", 640, 360, 1.25]      # claims 800x450 device px
    b.fake.probes = [lie, lie]
    with pytest.raises(BackendError, match="scale"):
        b.capture()


def test_probe_runs_in_an_isolated_world(backend):
    b = backend()
    b.capture()
    evals = [p for m, p in b.fake.calls if m == "Runtime.evaluate"]
    assert evals and all("contextId" in p for p in evals)
    assert b.fake.worlds == 1


def test_lost_world_is_recreated(backend):
    b = backend()
    b.fake.lose_context = True
    assert b.capture().seq == 0
    assert b.fake.worlds == 2


def test_malformed_probe_is_backend_error(backend):
    b = backend()
    b.fake.probes = [None]
    with pytest.raises(BackendError):
        b.capture()


def test_corrupt_screenshot_is_backend_error(backend):
    b = backend()
    b.fake.data = "!!!not base64!!!"
    with pytest.raises(BackendError):
        b.capture()


def test_health_does_not_change_click_scale(backend):
    b = backend()
    b.capture()
    b.fake.dpr = 2.0
    b.health()
    assert b.dpr == 1.0


def test_release_after_failed_press_uses_short_timeout(backend):
    b = backend(fail_on={"mousePressed"})
    with pytest.raises(BackendError):
        b.click(Point(1, 1))
    [release] = [t for m, k, t in b.fake.timeouts if k == "mouseReleased"]
    assert release is not None and release <= 3


def test_session_settings_replayed_after_reconnect(backend):
    b = backend()
    b.call("Emulation.setDeviceMetricsOverride", width=640, height=360, deviceScaleFactor=1, mobile=False)
    b.fake.fail_on.add("Page.captureScreenshot")
    with pytest.raises(BackendError):
        b.capture()
    b.fake.fail_on.clear()
    n = sum(1 for m, _ in b.fake.calls if m == "Emulation.setDeviceMetricsOverride")
    b.capture()
    assert sum(1 for m, _ in b.fake.calls if m == "Emulation.setDeviceMetricsOverride") == n + 1


def test_cdp_backend_yields_only_to_its_own_window(backend):
    from playlikeme.engine.activity import ForegroundActivity, NoActivity
    a = backend().user_activity()
    assert isinstance(a, ForegroundActivity if sys.platform == "win32" else NoActivity)
