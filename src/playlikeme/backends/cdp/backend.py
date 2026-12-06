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

import cv2
import numpy as np

from playlikeme.backends.base import BackendError, Capabilities, Health
from playlikeme.backends.cdp.chrome import DEFAULT_PORT, list_targets, pick_target
from playlikeme.backends.cdp.transport import Transport
from playlikeme.frame import Frame
from playlikeme.geometry import Point

_DRAG_STEPS = 8
_BUTTON_MASK = {"left": 1, "right": 2, "middle": 4}
_PROBE = "[document.visibilityState, innerWidth, innerHeight, devicePixelRatio]"


class CdpBackend:
    name = "cdp"
    capabilities = Capabilities(background_input=True, needs_focus=False,
                                survives_minimise=False, parallel_safe=True)

    def __init__(self, clock, port: int = DEFAULT_PORT, transport_factory=Transport.connect,
                 timeout_s: float = 10.0, targets=list_targets):
        self.clock = clock
        self.port = port
        self._factory = transport_factory
        self._timeout = timeout_s
        self._targets = targets
        self._ws_url: str | None = None
        self._t = None
        self.title = ""
        self.dpr = 1.0
        self.seq = -1

    # -- connection ---------------------------------------------------------

    def attach(self, target: str) -> None:
        found = pick_target(self._targets(self.port), target)
        self._ws_url, self.title = found["webSocketDebuggerUrl"], found.get("title", "")
        self._connect()
        self._probe()

    def detach(self) -> None:
        if self._t is not None:
            self._t.close()
        self._t, self._ws_url = None, None

    def _connect(self):
        if self._ws_url is None:
            raise BackendError("not attached to a tab")
        if self._t is None or self._t.closed:
            self._t = self._factory(self._ws_url, self._timeout)
        return self._t

    def _call(self, method: str, **params) -> dict:
        return self._connect().call(method, **params)

    def call(self, method: str, **params) -> dict:
        """A raw CDP command on this backend's own session. Session-scoped
        settings (such as Emulation overrides) only hold on this session."""
        return self._call(method, **params)

    def _probe(self) -> tuple[str, float, float, float]:
        r = self._call("Runtime.evaluate", expression=_PROBE, returnByValue=True)
        visibility, w, h, dpr = r["result"]["value"]
        self.dpr = float(dpr or 1.0)
        return visibility, w, h, self.dpr

    # -- frames -------------------------------------------------------------

    def capture(self) -> Frame:
        visibility, _, _, _ = self._probe()
        if visibility == "hidden":
            raise BackendError("the game window is minimised; Chrome does not draw it")
        r = self._call("Page.captureScreenshot", format="png", fromSurface=True,
                       captureBeyondViewport=False)
        img = cv2.imdecode(np.frombuffer(base64.b64decode(r["data"]), np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise BackendError("Chrome returned a screenshot that is not an image")
        self.seq += 1
        return Frame(img, self.clock.now_ms(), self.seq)

    def health(self) -> Health:
        try:
            visibility, _, _, _ = self._probe()
        except BackendError:
            return Health(alive=False, visible=False, rendering=False)
        visible = visibility != "hidden"
        return Health(alive=True, visible=visible, rendering=visible)

    # -- input --------------------------------------------------------------

    def _mouse(self, kind: str, p: Point, **kw) -> None:
        self._call("Input.dispatchMouseEvent", type=kind, x=p.x / self.dpr, y=p.y / self.dpr, **kw)

    def click(self, p: Point, button: str = "left") -> None:
        mask = _BUTTON_MASK[button]
        self._mouse("mouseMoved", p)
        self._release_after(lambda: self._mouse("mousePressed", p, button=button, buttons=mask,
                                                clickCount=1),
                            lambda: self._mouse("mouseReleased", p, button=button, buttons=0,
                                                clickCount=1))

    def drag(self, a: Point, b: Point) -> None:
        def path():
            self._mouse("mousePressed", a, button="left", buttons=1, clickCount=1)
            for i in range(1, _DRAG_STEPS + 1):
                f = i / _DRAG_STEPS
                self._mouse("mouseMoved", Point(round(a.x + (b.x - a.x) * f),
                                                round(a.y + (b.y - a.y) * f)),
                            button="left", buttons=1)
        self._release_after(path, lambda: self._mouse("mouseReleased", b, button="left",
                                                      buttons=0, clickCount=1))

    def wheel(self, p: Point, dy: int) -> None:
        self._mouse("mouseWheel", p, deltaX=0, deltaY=dy)

    def key(self, k: str) -> None:
        self._release_after(
            lambda: self._call("Input.dispatchKeyEvent", type="keyDown", key=k),
            lambda: self._call("Input.dispatchKeyEvent", type="keyUp", key=k))

    def _release_after(self, press, release) -> None:
        """Run press, then always release, even if press failed partway or the
        user pressed Ctrl+C. The first error is the one raised."""
        error = None
        try:
            press()
        except BaseException as e:  # noqa: BLE001 - released below, then re-raised
            error = e
        try:
            release()
        except BackendError as e:
            error = error or e
        if error is not None:
            raise error
