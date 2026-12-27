# PlayLikeMe - tests for locking the game tab to the recorded view
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import base64

import cv2
import numpy as np
import pytest

from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.backends.cdp.backend import CdpBackend
from playlikeme.clock import FakeClock
from playlikeme.engine.incident import IncidentKind
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.scenario.load import ScenarioError, load_scenario

TARGETS = [{"type": "page", "title": "Game", "url": "http://localhost/game", "webSocketDebuggerUrl": "ws://fake/1"}]


class ViewTransport:
    """A tab whose page is 524x494 CSS at density 1.25 until a view is locked."""

    def __init__(self, state="normal", browser_fails=False):
        self.css, self.dpr, self.locked = (524, 494), 1.25, None
        self.calls, self.closed = [], False
        self.frame = (16, 139)                                  # window chrome, DIP
        self.window = {"width": 524 + 16, "height": 494 + 139, "windowState": state}
        self.browser_fails = browser_fails

    def view(self):
        return self.locked or (self.css[0], self.css[1], self.dpr)

    def call(self, method, timeout_s=None, **params):
        self.calls.append((method, params))
        if method == "Page.getFrameTree":
            return {"frameTree": {"frame": {"id": "main"}}}
        if method == "Page.createIsolatedWorld":
            return {"executionContextId": 7}
        if method == "Runtime.evaluate":
            if "outerWidth" in params["expression"]:          # the window geometry, never locked
                return {"result": {"value": [self.css[0], self.css[1], self.window["width"],
                                             self.window["height"]]}}
            w, h, d = self.view()
            return {"result": {"value": ["visible", w, h, d]}}
        if method.startswith("Browser.") and self.browser_fails:
            from playlikeme.backends.cdp.transport import CdpError
            raise CdpError(f"{method}: not allowed")
        if method == "Browser.getWindowForTarget":
            return {"windowId": 1, "bounds": dict(self.window)}
        if method == "Browser.setWindowBounds":
            self.window.update(params["bounds"])
            if "width" in params["bounds"]:
                self.css = (self.window["width"] - self.frame[0], self.window["height"] - self.frame[1])
            return {}
        if method == "Emulation.setDeviceMetricsOverride":
            self.locked = (params["width"], params["height"], params["deviceScaleFactor"])
        if method == "Emulation.clearDeviceMetricsOverride":
            self.locked = None
        if method == "Page.captureScreenshot":
            w, h, d = self.view()
            img = np.zeros((round(h * d), round(w * d), 3), np.uint8)
            img[::7, ::5] = 200
            return {"data": base64.b64encode(cv2.imencode(".png", img)[1].tobytes()).decode()}
        return {}

    def close(self):
        self.closed = True


def backend_with(t):
    b = CdpBackend(FakeClock(), transport_factory=lambda url, s: t, targets=lambda port: TARGETS,
                   sleep=lambda s: None)
    b.attach("game")
    return b


def test_fix_view_locks_css_size_and_density():
    t = ViewTransport()
    b = backend_with(t)
    assert b.fix_view(655, 879, 1.25) is True
    assert t.locked == (524, 703, 1.25)
    assert b.capture().size == (655, 879)


def test_fix_view_defaults_to_the_current_density():
    t = ViewTransport()
    assert backend_with(t).fix_view(655, 879) is True and t.locked[2] == 1.25


def test_lock_is_replayed_after_a_reconnect():
    t = ViewTransport()
    b = backend_with(t)
    b.fix_view(655, 879, 1.25)
    t.locked, t.closed = None, True                  # the connection dropped and the lock with it
    assert b.capture().size == (655, 879)


def test_detach_lifts_the_lock():
    t = ViewTransport()
    b = backend_with(t)
    b.fix_view(655, 879, 1.25)
    b.detach()
    assert t.locked is None


def test_scale_must_be_positive(tmp_path):
    doc = toy_doc()
    doc["scale"] = 0
    with pytest.raises(ScenarioError, match="scale"):
        load_scenario(write_toy_scenario(tmp_path, doc))


class LockBackend(ToyBackend):
    """A toy backend at the wrong size that can be locked to the scenario's view."""

    def __init__(self, clock, locks=True, **kw):
        super().__init__(clock, size=(800, 450), **kw)
        self.locks, self.lock_calls = locks, []

    def fix_view(self, width, height, scale=None):
        self.lock_calls.append((width, height, scale))
        if self.locks:
            self.size = None
        return self.locks


def runner_with(tmp_path, backend_cls=LockBackend, doc=None, **kw):
    clock = FakeClock()
    backend = backend_cls(clock, **kw)
    return Runner(load_scenario(write_toy_scenario(tmp_path, doc)), backend, clock, mode=Mode.OBSERVE), backend


def test_runner_locks_the_view_before_the_first_step(tmp_path):
    doc = toy_doc()
    doc["scale"] = 1.0
    runner, backend = runner_with(tmp_path, doc=doc)
    assert runner.step().state == "menu" and backend.lock_calls == [(640, 360, 1.0)]


def test_runner_pauses_when_the_view_cannot_be_locked(tmp_path):
    runner, backend = runner_with(tmp_path, locks=False)
    report = runner.step()
    assert report.pause.kind is IncidentKind.VIEWPORT_MISMATCH
    assert "could not be set to 640x360" in report.pause.reason


def test_unfit_view_without_a_scale_asks_for_one(tmp_path):
    """Without `scale` the lock uses today's density, which may not be the one the
    scenario was made at (and may not draw its size at all): say so."""
    runner, _ = runner_with(tmp_path, locks=False)
    assert "scale" in runner.step().pause.reason


def test_unfit_view_with_a_scale_does_not_blame_it(tmp_path):
    doc = toy_doc()
    doc["scale"] = 1.0
    runner, _ = runner_with(tmp_path, doc=doc, locks=False)
    assert "scale" not in runner.step().pause.reason


def test_continue_after_a_size_change_locks_again(tmp_path):
    runner, backend = runner_with(tmp_path)
    runner.mode = Mode.SAFE
    runner.step()
    backend.size = (900, 500)
    assert runner.step().pause.kind is IncidentKind.VIEWPORT_MISMATCH
    runner.resume()
    assert runner.step().state is not None and len(backend.lock_calls) == 2
    assert runner.status is not RunStatus.PAUSED


def test_window_grows_to_show_the_whole_locked_view():
    t = ViewTransport()
    b = backend_with(t)
    assert b.fix_view(655, 879, 1.25) is True
    assert (t.window["width"], t.window["height"]) == (524 + 16, 703 + 139)


def test_maximised_window_is_restored_before_sizing():
    t = ViewTransport(state="maximized")
    backend_with(t).fix_view(655, 879, 1.25)
    sets = [p["bounds"] for m, p in t.calls if m == "Browser.setWindowBounds"]
    assert sets[0] == {"windowState": "normal"} and t.window["height"] == 703 + 139


def test_window_sizing_failure_does_not_fail_the_lock():
    t = ViewTransport(browser_fails=True)
    assert backend_with(t).fix_view(655, 879, 1.25) is True


def test_frame_is_measured_unlocked_every_time():
    """A stale frame measurement once sized the window 209 DIP too short."""
    t = ViewTransport()
    b = backend_with(t)
    b.fix_view(655, 879, 1.25)
    t.frame = (14, 128)                       # an info bar went away
    t.css = (t.window["width"] - 14, t.window["height"] - 128)
    b.fix_view(655, 879, 1.25)
    assert t.window["height"] == 703 + 128 and t.locked == (524, 703, 1.25)


def test_window_corrected_when_the_frame_changes_while_sizing():
    t = ViewTransport()
    b = backend_with(t)
    original = t.call

    def grow_frame(method, timeout_s=None, **params):
        out = original(method, timeout_s=timeout_s, **params)
        if method == "Browser.setWindowBounds" and "width" in params["bounds"] and t.frame == (16, 139):
            t.frame = (16, 180)                   # an info bar appeared as the window grew
            t.css = (t.window["width"] - 16, t.window["height"] - 180)
        return out
    t.call = grow_frame
    b.fix_view(655, 879, 1.25)
    assert t.window["height"] == 703 + 180
