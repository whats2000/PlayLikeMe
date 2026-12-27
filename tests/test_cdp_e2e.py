# PlayLikeMe - the toy world end to end in a real (headless) Chrome
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The real runner, the real backend and a real Chrome, on a page written for
the purpose. Skipped when Chrome is not installed."""
import json
import time
import urllib.request

import pytest

from conftest import page_value
from playlikeme.clock import SystemClock
from playlikeme.engine.incident import IncidentKind
from playlikeme.engine.runner import Mode, Runner

pytestmark = pytest.mark.chrome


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
    if report.pause is None:      # the step it closed under only knows it saw nothing; the next finds no tab
        assert report.waiting is not None
        report = runner.step()
    assert report.pause.kind is IncidentKind.CAPTURE_STALLED
    assert time.monotonic() - t0 < 6


def test_a_run_keeps_the_size_it_was_launched_at(toy_page):
    """The page itself has the size, and the frames too: not only what the engine asked for."""
    backend, loaded, _, _ = toy_page
    runner = Runner(loaded, backend, SystemClock(), mode=Mode.OBSERVE, view=((481, 643), 1))
    for _ in range(3):
        assert runner.step().pause is None
        assert runner.latest.size == (481, 643)
        assert page_value(backend, "[innerWidth, innerHeight].join('x')") == "481x643"


def test_another_tab_in_front_never_pauses_observe(toy_page):
    backend, loaded, tab, port = toy_page
    runner = Runner(loaded, backend, SystemClock(), mode=Mode.OBSERVE)
    assert runner.step().state == "menu"
    req = urllib.request.Request(f"http://127.0.0.1:{port}/json/new?about:blank", method="PUT")
    with urllib.request.urlopen(req, timeout=5) as r:
        other = json.load(r)
    try:
        for _ in range(4):
            assert runner.step().pause is None
    finally:
        urllib.request.urlopen(f"http://127.0.0.1:{port}/json/close/{other['id']}", timeout=5)
    urllib.request.urlopen(f"http://127.0.0.1:{port}/json/activate/{tab['id']}", timeout=5)
    report = runner.step()
    assert (report.pause, report.waiting, report.state) == (None, None, "menu")
