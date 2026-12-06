# PlayLikeMe - the toy world end to end in a real (headless) Chrome
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The real runner, the real backend and a real Chrome, on a page written for
the purpose. Skipped when Chrome is not installed."""
import json
import shutil
import time
import urllib.request
import uuid
from dataclasses import asdict
from pathlib import Path

import pytest

from fixtures.page_server import serve
from fixtures.toy import BUTTONS, render, write_toy_scenario
from playlikeme.backends.cdp.backend import CdpBackend
from playlikeme.clock import SystemClock
from playlikeme.engine.incident import IncidentKind
from playlikeme.engine.runner import Mode, Runner
from playlikeme.imageio import write_image
from playlikeme.scenario.load import load_scenario

pytestmark = pytest.mark.chrome
PAGES = Path(__file__).parent / "pages"


@pytest.fixture
def toy_page(chrome, tmp_path):
    """A fresh tab on the toy page, and a backend attached to it at 640x360."""
    site = tmp_path / "site"
    for name in ("menu", "list", "result"):
        write_image(site / "screens" / f"{name}.png", render(name))
    shutil.copy(PAGES / "toy.html", site / "toy.html")
    (site / "config.json").write_text(json.dumps(
        {"buttons": {s: {k: asdict(r) for k, r in b.items()} for s, b in BUTTONS.items()}}),
        encoding="utf-8")
    base, stop = serve(site)
    token = uuid.uuid4().hex[:8]
    req = urllib.request.Request(f"http://127.0.0.1:{chrome}/json/new?{base}/toy.html?t={token}",
                                 method="PUT")
    with urllib.request.urlopen(req, timeout=5) as r:
        tab = json.load(r)
    backend = CdpBackend(SystemClock(), port=chrome, timeout_s=5)
    backend.attach(token)
    backend.call("Emulation.setDeviceMetricsOverride", width=640, height=360,
                 deviceScaleFactor=1, mobile=False)
    deadline = time.monotonic() + 10
    while not page_value(backend, "window.toy && window.toy.ready"):
        assert time.monotonic() < deadline, "toy page did not load"
        time.sleep(0.1)
    loaded = load_scenario(write_toy_scenario(tmp_path / "scenario"))
    yield backend, loaded, tab, chrome
    backend.detach()
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{chrome}/json/close/{tab['id']}", timeout=5)
    except OSError:
        pass
    stop()


def page_value(backend, expr):
    return backend.call("Runtime.evaluate", expression=expr, returnByValue=True)["result"].get("value")


def states(reports):
    out = []
    for r in reports:
        if r.state and (not out or out[-1] != r.state):
            out.append(r.state)
    return out


def test_frames_match_templates_in_chrome(toy_page):
    backend, loaded, _, _ = toy_page
    frame = backend.capture()
    assert frame.size == (640, 360)
    runner = Runner(loaded, backend, SystemClock(), mode=Mode.OBSERVE)
    ref = loaded.scenario.states["menu"].identify[0]
    result = runner.processor.run_node(ref, frame, {})
    assert result.confidence > 0.98


def test_observe_sends_nothing_in_chrome(toy_page):
    backend, loaded, _, _ = toy_page
    reports = Runner(loaded, backend, SystemClock(), mode=Mode.OBSERVE).run(4)
    assert all(r.state == "menu" for r in reports)
    assert page_value(backend, "window.toy.screen") == "menu"


def test_toy_happy_path_in_chrome(toy_page):
    backend, loaded, _, _ = toy_page
    reports = Runner(loaded, backend, SystemClock(), mode=Mode.LIVE, seed=1).run(12)
    assert all(r.pause is None for r in reports), [r.pause for r in reports]
    assert states(reports)[:3] == ["menu", "list", "result"]
    assert page_value(backend, "window.toy.chosen_row") == 1


def test_closing_the_tab_pauses(toy_page):
    backend, loaded, tab, port = toy_page
    runner = Runner(loaded, backend, SystemClock(), mode=Mode.OBSERVE)
    assert runner.step().state == "menu"
    urllib.request.urlopen(f"http://127.0.0.1:{port}/json/close/{tab['id']}", timeout=5)
    time.sleep(0.5)
    t0 = time.monotonic()
    report = runner.step()
    assert report.pause.kind is IncidentKind.CAPTURE_STALLED
    assert time.monotonic() - t0 < 6
