# PlayLikeMe - a backend that drives a Chrome tab over CDP
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""CdpBackend: Chrome renders the frames and receives the input, so the window
can sit behind others and the user keeps the mouse.

Frames are device pixels of the page viewport. CDP input takes CSS pixels, so
every coordinate is divided by devicePixelRatio, read again on every capture
in case the window moved to another display (docs/spikes/cdp.md)."""
import base64
import sys
import time
import binascii

import cv2
import numpy as np

from playlikeme.backends.base import BackendError, Capabilities, Health
from playlikeme.backends.cdp.chrome import DEFAULT_PORT, list_targets, pick_target
from playlikeme.backends.cdp.transport import Transport
from playlikeme.frame import Frame
from playlikeme.geometry import Point

_DRAG_STEPS = 8
_BUTTON_MASK = {"left": 1, "right": 2, "middle": 4}
# Read in an isolated world: the page's own scripts can shadow
# devicePixelRatio or visibilityState in its main world, not in ours.
_PROBE = "[document.visibilityState, innerWidth, innerHeight, devicePixelRatio]"
_WORLD = "playlikeme"
_RELEASE_TIMEOUT_S = 2.0   # after a failed press, do not wait the full timeout again
_SIZE_SLACK = 2            # device px of rounding allowed between frame and viewport
_HIDDEN = "the tab is hidden (window minimised or another tab in front); Chrome does not draw it"


# DOM key name -> (physical key, Windows virtual key code)
_KEYS = {
    "Backspace": ("Backspace", 8), "Tab": ("Tab", 9), "Enter": ("Enter", 13), "Shift": ("ShiftLeft", 16),
    "Control": ("ControlLeft", 17), "Alt": ("AltLeft", 18), "Escape": ("Escape", 27), " ": ("Space", 32),
    "PageUp": ("PageUp", 33), "PageDown": ("PageDown", 34), "End": ("End", 35), "Home": ("Home", 36),
    "ArrowLeft": ("ArrowLeft", 37), "ArrowUp": ("ArrowUp", 38), "ArrowRight": ("ArrowRight", 39),
    "ArrowDown": ("ArrowDown", 40), "Insert": ("Insert", 45), "Delete": ("Delete", 46),
    **{f"F{n}": (f"F{n}", 111 + n) for n in range(1, 13)},
    **{c: (f"Digit{c}", ord(c)) for c in "0123456789"},
    **{c: (f"Key{c.upper()}", ord(c.upper())) for c in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"},
}


def key_fields(k: str) -> tuple[dict, dict]:
    """What a key event says about the key, and the text a press of it types. Older pages read
    the number (keyCode, which) and some the physical key (code), which Chrome leaves empty
    unless told; a key not listed here goes by its name alone."""
    if k not in _KEYS:
        return {"key": k}, {}
    code, number = _KEYS[k]
    typed = "\r" if k == "Enter" else k if len(k) == 1 else None
    return {"key": k, "code": code, "windowsVirtualKeyCode": number}, {"text": typed} if typed else {}


class CdpBackend:
    name = "cdp"
    capabilities = Capabilities(background_input=True, needs_focus=False,
                                survives_minimise=False, parallel_safe=True)

    def __init__(self, clock, port: int = DEFAULT_PORT, transport_factory=Transport.connect,
                 timeout_s: float = 10.0, targets=list_targets, sleep=time.sleep):
        self.clock = clock
        self.port = port
        self._factory = transport_factory
        self._timeout = timeout_s
        self._targets = targets
        self._ws_url: str | None = None
        self._t = None
        self._ctx: int | None = None
        self._session: dict[str, dict] = {}   # session-scoped settings, replayed on reconnect
        self.title = ""
        self.dpr = 1.0
        self.seq = -1
        self._sleep = sleep
        self.pointer: Point | None = None   # where this backend last put the pointer
        self.window_note = ""                          # why the window could not show the whole game

    # -- connection ---------------------------------------------------------

    def attach(self, target: str) -> None:
        found = pick_target(self._targets(self.port), target)
        self._ws_url, self.title = found["webSocketDebuggerUrl"], found.get("title", "")
        self._connect()
        self.dpr = self._read_probe()[3]

    def detach(self) -> None:
        if self._t is not None:
            if "Emulation.setDeviceMetricsOverride" in self._session:
                try:
                    self._t.call("Emulation.clearDeviceMetricsOverride")   # lift the lock
                except BackendError:
                    pass
            self._t.close()
        self._session.clear()
        self._t, self._ws_url, self._ctx = None, None, None

    def _connect(self):
        if self._ws_url is None:
            raise BackendError("not attached to a tab")
        if self._t is None or self._t.closed:
            try:
                self._t = self._factory(self._ws_url, self._timeout)
            except BackendError as e:
                e.gone = not self._listed()
                raise
            self._ctx = None
            for method, params in self._session.items():
                self._t.call(method, **params)
        return self._t

    def _listed(self) -> bool:
        """The tab is still among the browser's."""
        try:
            return any(p.get("webSocketDebuggerUrl") == self._ws_url for p in self._targets(self.port))
        except BackendError:
            return False                                # the browser is closed too

    def _call(self, method: str, timeout_s: float | None = None, **params) -> dict:
        return self._connect().call(method, timeout_s=timeout_s, **params)

    def call(self, method: str, **params) -> dict:
        """A raw CDP command on this backend's own session. Emulation settings
        only hold on the session that set them, so they are replayed whenever
        the backend reconnects."""
        result = self._call(method, **params)
        if method.startswith("Emulation."):
            self._session[method] = params
        return result

    def _world(self) -> int:
        if self._ctx is None:
            tree = self._call("Page.getFrameTree")
            frame_id = tree["frameTree"]["frame"]["id"]
            self._ctx = self._call("Page.createIsolatedWorld", frameId=frame_id,
                                   worldName=_WORLD)["executionContextId"]
        return self._ctx

    def _read_probe(self) -> tuple[str, float, float, float]:
        """(visibility, innerWidth, innerHeight, devicePixelRatio), read in our
        own world. Does not change self.dpr."""
        for attempt in (1, 2):
            try:
                r = self._call("Runtime.evaluate", expression=_PROBE, returnByValue=True,
                               contextId=self._world())
                break
            except BackendError as e:
                # A navigation destroys the world; make a new one once.
                if attempt == 2 or "context" not in str(e).lower():
                    raise
                self._ctx = None
        try:
            visibility, w, h, dpr = r["result"]["value"]
            return str(visibility), float(w), float(h), float(dpr or 1.0)
        except (KeyError, TypeError, ValueError) as e:
            raise BackendError(f"the page did not report its size ({e!r})") from None

    def user_activity(self):
        """Yield only to the user working in this tab's window, not to the computer."""
        from playlikeme.engine.activity import ForegroundActivity, NoActivity
        return ForegroundActivity(lambda: self.title) if sys.platform == "win32" else NoActivity()

    # -- frames -------------------------------------------------------------

    def capture(self) -> Frame:
        before = self._read_probe()
        if before[0] == "hidden":
            raise BackendError(_HIDDEN)
        # optimizeForSpeed: lossless all the same, only packed less tightly
        r = self._call("Page.captureScreenshot", format="png", fromSurface=True,
                       captureBeyondViewport=False, optimizeForSpeed=True)
        try:
            raw = base64.b64decode(r["data"], validate=True)
            img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        except (KeyError, TypeError, ValueError, binascii.Error) as e:
            raise BackendError(f"Chrome returned an unreadable screenshot ({e!r})") from None
        if img is None:
            raise BackendError("Chrome returned a screenshot that is not an image")
        # Check again: the window may have been minimised, or moved to a display
        # with another scale, while the screenshot was taken.
        after = self._read_probe()
        if after[0] == "hidden":
            raise BackendError(_HIDDEN)
        if after[3] != before[3]:
            raise BackendError("the display scale changed during capture")
        _, w, h, dpr = after
        fh, fw = img.shape[:2]
        ew, eh = round(w * dpr), round(h * dpr)
        if abs(fw - ew) > _SIZE_SLACK or abs(fh - eh) > _SIZE_SLACK:
            raise BackendError(f"the frame is {fw}x{fh} but the page reports {ew}x{eh} at scale "
                               f"{dpr:g}; clicks would land in the wrong place")
        self.dpr = dpr
        self.seq += 1
        return Frame(img, self.clock.now_ms(), self.seq)

    # -- the recorded view ------------------------------------------------

    def page_px(self) -> tuple[int, int]:
        """The page size in device pixels, as frames will be captured."""
        _, w, h, dpr = self._read_probe()
        return round(w * dpr), round(h * dpr)

    def fix_view(self, width: int, height: int, scale: float | None = None) -> bool:
        """Lock the tab to the recorded view: width x height device px drawn at the
        recorded pixel density (the current one when none was recorded). The
        lock holds while this backend is connected and is replayed after a
        reconnect; detach lifts it."""
        density = scale or self._read_probe()[3]
        css_w, css_h = round(width / density), round(height / density)
        if "Emulation.setDeviceMetricsOverride" in self._session:
            self._session.pop("Emulation.setDeviceMetricsOverride")
            self._call("Emulation.clearDeviceMetricsOverride")   # measure the real window, unlocked
        self._show_whole_view(css_w, css_h)
        self.call("Emulation.setDeviceMetricsOverride", width=css_w, height=css_h,
                  deviceScaleFactor=density, mobile=False)
        return self.page_px() == (width, height)

    def _geometry(self) -> tuple[float, float, float, float]:
        """innerWidth, innerHeight, outerWidth, outerHeight (CSS px / DIP), unlocked."""
        r = self._call("Runtime.evaluate", expression="[innerWidth, innerHeight, outerWidth, outerHeight]",
                       returnByValue=True, contextId=self._world())
        iw, ih, ow, oh = r["result"]["value"]
        return float(iw), float(ih), float(ow), float(oh)

    def _show_whole_view(self, css_w: int, css_h: int) -> None:
        """Best effort, before locking: size the window so its page area holds the
        whole view and the player sees the whole game. The frame (window minus
        page) is measured each time, and checked again after sizing, because bars
        can come and go. The window may extend past the screen; failing here
        never fails the lock."""
        self.window_note = ""
        try:
            got = self._call("Browser.getWindowForTarget")
            window_id = got["windowId"]
            if got["bounds"].get("windowState", "normal") != "normal":
                self._call("Browser.setWindowBounds", windowId=window_id, bounds={"windowState": "normal"})
                self._sleep(0.5)
            for _ in range(3):
                iw, ih, ow, oh = self._geometry()
                if iw >= css_w and ih >= css_h and iw - css_w < 2 and ih - css_h < 2:
                    return
                self._call("Browser.setWindowBounds", windowId=window_id, bounds={
                    "width": round(css_w + ow - iw), "height": round(css_h + oh - ih)})
                self._sleep(0.3)
            iw, ih, _, _ = self._geometry()
            if iw < css_w or ih < css_h:
                self.window_note = f"the window shows {iw:g}x{ih:g} of the {css_w}x{css_h} game view"
        except (BackendError, KeyError, TypeError, ValueError):
            self.window_note = "the window could not be resized to show the whole game"

    def health(self) -> Health:
        try:
            visibility = self._read_probe()[0]
        except BackendError:
            return Health(alive=False, visible=False, rendering=False)
        visible = visibility != "hidden"
        return Health(alive=True, visible=visible, rendering=visible)

    # -- input --------------------------------------------------------------

    def _mouse(self, kind: str, p: Point, timeout_s: float | None = None, **kw) -> None:
        self._call("Input.dispatchMouseEvent", timeout_s=timeout_s, type=kind,
                   x=p.x / self.dpr, y=p.y / self.dpr, **kw)

    def click(self, p: Point, button: str = "left", plan=None) -> None:
        mask = _BUTTON_MASK[button]
        if plan is not None:
            elapsed = 0
            for point, at_ms in plan.path:
                self._sleep(max(0, at_ms - elapsed) / 1000)
                elapsed = at_ms
                self._mouse("mouseMoved", point)
            self._sleep(plan.dwell_ms / 1000)
        else:
            self._mouse("mouseMoved", p)
        self.pointer = p
        hold = plan.hold_ms / 1000 if plan is not None else 0

        def press():
            self._mouse("mousePressed", p, button=button, buttons=mask, clickCount=1)
            self._sleep(hold)
        self._release_after(
            press,
            lambda t: self._mouse("mouseReleased", p, timeout_s=t, button=button, buttons=0,
                                  clickCount=1))

    def drag(self, a: Point, b: Point, plan=None) -> None:
        self._mouse("mouseMoved", a)               # be at the start before pressing
        self.pointer = b

        def path():
            self._mouse("mousePressed", a, button="left", buttons=1, clickCount=1)
            if plan is not None:
                elapsed = 0
                for point, at_ms in plan.path:
                    self._sleep(max(0, at_ms - elapsed) / 1000)
                    elapsed = at_ms
                    self._mouse("mouseMoved", point, button="left", buttons=1)
                return
            for i in range(1, _DRAG_STEPS + 1):
                f = i / _DRAG_STEPS
                self._mouse("mouseMoved", Point(round(a.x + (b.x - a.x) * f),
                                                round(a.y + (b.y - a.y) * f)),
                            button="left", buttons=1)
        self._release_after(path, lambda t: self._mouse("mouseReleased", b, timeout_s=t,
                                                        button="left", buttons=0, clickCount=1))

    def wheel(self, p: Point, dy: int, plan=None) -> None:
        if plan is None:
            self._mouse("mouseWheel", p, deltaX=0, deltaY=dy)
            return
        elapsed = 0
        for point, at_ms in plan.path:
            self._sleep(max(0, at_ms - elapsed) / 1000)
            elapsed = at_ms
            self._mouse("mouseMoved", point)
        self.pointer = p
        step = 120 if dy > 0 else -120
        for gap in plan.gaps_ms:            # one notch at a time, as a wheel does
            self._mouse("mouseWheel", p, deltaX=0, deltaY=step)
            self._sleep(gap / 1000)

    def key(self, k: str, plan=None) -> None:
        what, text = key_fields(k)

        def press():
            self._call("Input.dispatchKeyEvent", type="keyDown", **what, **text)
            if plan is not None:
                self._sleep(plan.hold_ms / 1000)
        self._release_after(
            press, lambda t: self._call("Input.dispatchKeyEvent", timeout_s=t, type="keyUp", **what))

    def _release_after(self, press, release) -> None:
        """Run press, then always release, even if press failed partway or the
        user pressed Ctrl+C. After a failure the release gets a short timeout,
        so a hung page cannot hold the run for two full timeouts. The first
        error is the one raised."""
        error = None
        try:
            press()
        except BaseException as e:  # noqa: BLE001 - released below, then re-raised
            error = e
        try:
            release(_RELEASE_TIMEOUT_S if error is not None else None)
        except BackendError as e:
            error = error or e
        if error is not None:
            raise error
