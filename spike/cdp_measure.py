# PlayLikeMe - spike: measure capture, occlusion and input over CDP
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Measure what the CDP backend design leaves open, on a page we wrote.

    uv run python spike/cdp_measure.py

Starts its own Chrome (temporary profile, port 9334) on spike/pages/measure.html
served from a local HTTP server, measures for about a minute, prints the
results as JSON and closes that Chrome. It touches no other browser or page.
"""
import base64
import functools
import http.server
import itertools
import json
import random
import shutil
import socket
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

import cv2
import numpy as np
import websocket

PORT = 9334
PAGES = Path(__file__).resolve().parent / "pages"
FLAGS = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
         "--disable-background-timer-throttling", "--no-first-run", "--no-default-browser-check"]


def chrome_path() -> str:
    import os
    for root in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"):
        p = Path(os.environ.get(root, "")) / "Google/Chrome/Application/chrome.exe"
        if p.is_file():
            return str(p)
    for name in ("google-chrome", "chromium", "chromium-browser"):
        if shutil.which(name):
            return shutil.which(name)
    sys.exit("Chrome not found")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Cdp:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=15, suppress_origin=True)
        self.ids = itertools.count(1)

    def call(self, method, timeout=15, **params):
        mid = next(self.ids)
        self.ws.settimeout(timeout)
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == mid:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']['message']}")
                return msg.get("result", {})

    def eval(self, expr):
        return self.call("Runtime.evaluate", expression=expr, returnByValue=True)["result"].get("value")

    def shot(self, fmt="png", timeout=15):
        params = {"format": fmt, "fromSurface": True, "captureBeyondViewport": False}
        if fmt == "jpeg":
            params["quality"] = 90
        r = self.call("Page.captureScreenshot", timeout=timeout, **params)
        return cv2.imdecode(np.frombuffer(base64.b64decode(r["data"]), np.uint8), cv2.IMREAD_COLOR)


def pages():
    with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=2) as r:
        return [t for t in json.load(r) if t.get("type") == "page"]


def set_window(cdp, **bounds):
    wid = cdp.call("Browser.getWindowForTarget")["windowId"]
    cdp.call("Browser.setWindowBounds", windowId=wid, bounds={"windowState": "normal"})
    if bounds:
        cdp.call("Browser.setWindowBounds", windowId=wid, bounds=bounds)
    time.sleep(0.8)
    return wid


def changed_px(a, b) -> int:
    """Pixels that differ at all: a frame counter is a small patch, so a mean
    over the whole frame hides it."""
    if a.shape != b.shape:
        return -1
    return int((np.abs(a.astype(int) - b).max(axis=2) > 0).sum())


def timings(cdp, fmt, n=30):
    out, fresh, last = [], 0, None
    for _ in range(n):
        before = cdp.eval("frames_drawn")
        t0 = time.perf_counter()
        img = cdp.shot(fmt)
        out.append((time.perf_counter() - t0) * 1000)
        if last is None or before != last:
            fresh += 1
        last = before
    out.sort()
    return {"median_ms": round(statistics.median(out)), "p95_ms": round(out[int(len(out) * 0.95) - 1]),
            "frame_size": [img.shape[1], img.shape[0]], "counter_advanced_between_shots": f"{fresh}/{n}"}


def main():
    port = free_port()
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass
    handler = functools.partial(Quiet, directory=str(PAGES))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    profile = tempfile.mkdtemp(prefix="plm-spike-")
    proc = subprocess.Popen([chrome_path(), f"--remote-debugging-port={PORT}", f"--user-data-dir={profile}",
                             "--window-size=1280,800", *FLAGS, f"http://127.0.0.1:{port}/measure.html"])
    results = {}
    try:
        for _ in range(60):
            try:
                if any("measure" in t["url"] for t in pages()):
                    break
            except OSError:
                pass
            time.sleep(0.25)
        target = next(t for t in pages() if "measure" in t["url"])
        cdp = Cdp(target["webSocketDebuggerUrl"])
        time.sleep(1.5)
        dpr = cdp.eval("devicePixelRatio")
        results["device_pixel_ratio"] = dpr

        for label, (w, h) in {"small": (1296, 808), "large": (1936, 1176)}.items():
            set_window(cdp, width=round(w / dpr), height=round(h / dpr))
            vp = cdp.eval("[innerWidth, innerHeight]")
            results[f"capture_{label}"] = {"viewport_css": vp, "png": timings(cdp, "png"),
                                           "jpeg90": timings(cdp, "jpeg")}

        # Covered by a window of our own on top.
        set_window(cdp, width=1000, height=700, left=100, top=100)
        cover = cdp.call("Target.createTarget", url="about:blank", newWindow=True)["targetId"]
        time.sleep(1.0)
        a = cdp.eval("frames_drawn"); img_a = cdp.shot(); time.sleep(1.0)
        b = cdp.eval("frames_drawn"); img_b = cdp.shot()
        results["covered"] = {"visibility": cdp.eval("document.visibilityState"),
                              "frames_drawn_per_s": b - a,
                              "capture_changed_px": changed_px(img_a, img_b)}
        cdp.call("Target.closeTarget", targetId=cover)

        # Minimised.
        wid = cdp.call("Browser.getWindowForTarget")["windowId"]
        before_min = cdp.shot()
        cdp.call("Browser.setWindowBounds", windowId=wid, bounds={"windowState": "minimized"})
        time.sleep(1.0)
        mini = {"visibility": cdp.eval("document.visibilityState")}
        a = cdp.eval("frames_drawn"); time.sleep(1.0)
        mini["frames_drawn_per_s"] = cdp.eval("frames_drawn") - a
        t0 = time.perf_counter()
        try:
            m1 = cdp.shot(timeout=3)
            mini["capture"] = f"returned in {round((time.perf_counter() - t0) * 1000)} ms"
            time.sleep(1.0)
            m2 = cdp.shot(timeout=3)
            mini["changed_px_vs_before_minimise"] = changed_px(before_min, m1)
            mini["changed_px_between_two_minimised_shots"] = changed_px(m1, m2)
        except Exception as e:  # noqa: BLE001 - measuring which error it is
            mini["capture"] = f"{type(e).__name__} after {round((time.perf_counter() - t0) * 1000)} ms"
        results["minimised"] = mini
        # The connection may be unusable after a timed-out call; reconnect.
        cdp.ws.close()
        cdp = Cdp(target["webSocketDebuggerUrl"])
        cdp.call("Browser.setWindowBounds", windowId=wid, bounds={"windowState": "normal"})
        time.sleep(1.0)
        results["after_restore"] = {"visibility": cdp.eval("document.visibilityState")}

        # Input: clicks at random frame pixels, compared with what the page saw.
        set_window(cdp, width=1000, height=700, left=100, top=100)
        cdp.eval("window.events = []")
        frame = cdp.shot()
        fh, fw = frame.shape[:2]
        rng = random.Random(1)
        sent = []
        for _ in range(20):
            fx, fy = rng.randrange(20, fw - 20), rng.randrange(80, fh - 20)
            x, y = fx / dpr, fy / dpr
            cdp.call("Input.dispatchMouseEvent", type="mouseMoved", x=x, y=y)
            cdp.call("Input.dispatchMouseEvent", type="mousePressed", x=x, y=y, button="left", buttons=1, clickCount=1)
            cdp.call("Input.dispatchMouseEvent", type="mouseReleased", x=x, y=y, button="left", buttons=0, clickCount=1)
            sent.append((fx, fy))
        cdp.call("Input.dispatchMouseEvent", type="mouseWheel", x=200, y=200, deltaX=0, deltaY=120)
        time.sleep(0.3)
        events = cdp.eval("window.events")
        downs = [e for e in events if e["type"] == "pointerdown"]
        ups = [e for e in events if e["type"] == "pointerup"]
        errs = [max(abs(d["x"] * dpr - fx), abs(d["y"] * dpr - fy)) for d, (fx, fy) in zip(downs, sent)]
        wheel = [e for e in events if e["type"] == "wheel"]
        results["input"] = {"clicks_sent": len(sent), "pointerdown": len(downs), "pointerup": len(ups),
                            "down_buttons": sorted({d["buttons"] for d in downs}),
                            "max_error_device_px": round(max(errs), 2) if errs else None,
                            "wheel_deltaY_sent_120_page_saw": wheel[0]["dy"] if wheel else None}
        cdp.ws.close()
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
        httpd.shutdown()
        shutil.rmtree(profile, ignore_errors=True)
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
