# PlayLikeMe - tests for configurable humanised input
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import random
import statistics

import numpy as np

from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.humanize import click_timing, delay, plan_path
from playlikeme.engine.runner import Mode, Runner
from playlikeme.geometry import Point
from playlikeme.scenario.load import load_scenario
from playlikeme.scenario.schema import Humanize

A, B = Point(10, 20), Point(610, 220)


def dist_to_segment(p, a=A, b=B):
    pa = np.array([p.x - a.x, p.y - a.y], float)
    ab = np.array([b.x - a.x, b.y - a.y], float)
    t = np.clip(pa @ ab / (ab @ ab), 0, 1)
    return float(np.linalg.norm(pa - t * ab))


def test_path_starts_and_ends_on_target():
    path = plan_path(A, B, Humanize(), random.Random(1))
    assert path[-1][0] == B
    offsets = [ms for _, ms in path]
    assert offsets == sorted(offsets) and offsets[0] >= 0
    assert dist_to_segment(path[0][0]) < 40


def test_straight_path_has_no_bow():
    path = plan_path(A, B, Humanize(path="straight"), random.Random(2))
    assert all(dist_to_segment(p) <= 1.0 for p, _ in path)


def test_bow_bends_by_the_setting():
    path = plan_path(A, B, Humanize(path="bow", bow=0.05), random.Random(3))
    d = ((B.x - A.x) ** 2 + (B.y - A.y) ** 2) ** 0.5
    assert max(dist_to_segment(p) for p, _ in path) > 0.03 * d


def test_duration_grows_with_distance():
    h = Humanize()
    short = statistics.median(plan_path(A, Point(A.x + 50, A.y), h, random.Random(s))[-1][1] for s in range(40))
    long = statistics.median(plan_path(A, Point(A.x + 800, A.y), h, random.Random(s))[-1][1] for s in range(40))
    assert long > short * 1.5
    assert all(h.move_ms[0] <= plan_path(A, B, h, random.Random(s))[-1][1] <= h.move_ms[1] for s in range(20))


def test_same_seed_same_plan():
    assert plan_path(A, B, Humanize(), random.Random(9)) == plan_path(A, B, Humanize(), random.Random(9))


def test_click_timing_and_delay_ranges():
    h = Humanize(extra_pause_chance=0.0)
    for s in range(30):
        dwell, hold = click_timing(h, random.Random(s))
        assert h.dwell_ms[0] <= dwell <= h.dwell_ms[1] and h.hold_ms[0] <= hold <= h.hold_ms[1]
        assert 200 <= delay((200, 400), h, random.Random(s)) <= 400
    assert delay((0, 0), Humanize(), random.Random(0)) == 0


def test_delay_after_holds_input(tmp_path):
    doc = toy_doc()
    start = doc["states"]["menu"]["events"][0]
    del start["expect"]
    start["delay_after_ms"] = [1000, 1000]
    doc.setdefault("settings", {})["humanize"] = {"extra_pause_chance": 0.0}
    doc["limits"] = {"stuck_repeats": 50}
    clock = FakeClock()
    backend = ToyBackend(clock, dead={"start"})
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, doc)), backend, clock, mode=Mode.LIVE)
    fired_at = []
    for _ in range(25):
        if runner.step().fired:
            fired_at.append(clock.now_ms())
    assert fired_at[:2] == [100, 1100]


def test_defaults_are_the_measured_values():
    h = Humanize()
    assert (h.jitter_px, h.path, h.dwell_ms, h.hold_ms, h.move_ms) == (3, "straight", (60, 550), (95, 135), (90, 850))


def test_cdp_click_sends_planned_moves():
    from test_cdp_backend import FakeTransport, TARGETS
    from fixtures.toy import render
    from playlikeme.backends.cdp.backend import CdpBackend
    from playlikeme.nodes.protocol import InputHandle
    fake = FakeTransport(render("menu"))
    slept = []
    b = CdpBackend(FakeClock(), transport_factory=lambda url, t: fake, targets=lambda port: TARGETS,
                   sleep=lambda s: slept.append(s))
    b.attach("toy")
    handle = InputHandle(b, Humanize(), random.Random(4))
    handle.click(Point(10, 10))           # no known pointer yet: the first gesture starts on target
    fake.calls.clear()
    slept.clear()
    handle.click(Point(300, 200))
    kinds = [p["type"] for m, p in fake.calls if m == "Input.dispatchMouseEvent"]
    assert kinds.count("mouseMoved") > 3
    assert kinds[-2:] == ["mousePressed", "mouseReleased"]
    assert sum(slept) > 0.09


def test_a_key_is_held_as_long_as_a_button():
    from playlikeme.nodes.protocol import InputHandle
    held = []

    class Keys:
        def key(self, k, plan=None): held.append((k, plan.hold_ms))

    handle = InputHandle(Keys(), Humanize(hold_ms=(40, 60)), random.Random(1))
    for _ in range(30):
        handle.key("Enter")
    assert {k for k, _ in held} == {"Enter"} and all(40 <= ms <= 60 for _, ms in held)
    assert len({ms for _, ms in held}) > 1
