# PlayLikeMe - tests for frame memory and core.unchanged
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from fixtures.toy import ToyBackend, write_toy_scenario
from fixtures.toy_list import VIEW
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.nodes.protocol import Verdict
from playlikeme.scenario.load import load_scenario


def check(lw):
    return lw.run("core.unchanged", region=VIEW)


def test_unchanged_true_when_list_stops(list_world):
    w = list_world.world
    w.offset = w.max_offset
    list_world.previous = w.render()
    w.wheel(2)                                  # already at the end: nothing moves
    list_world.image = w.render()
    assert check(list_world).verdict is Verdict.TRUE


def test_unchanged_false_while_scrolling(list_world):
    w = list_world.world
    list_world.previous = w.render()
    w.wheel(1)
    list_world.image = w.render()
    assert check(list_world).verdict is Verdict.FALSE


def test_unchanged_unknown_on_first_frame(list_world):
    list_world.previous = None
    assert check(list_world).verdict is Verdict.UNKNOWN


def test_unchanged_unknown_when_region_unresolved(list_world):
    list_world.previous = list_world.image
    r = list_world.run("core.unchanged", region={"anchor": "result.t", "box": [0, 0, 5, 5]})
    assert r.verdict is Verdict.UNKNOWN


def test_runner_hands_previous_frame_to_nodes(tmp_path):
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path)), ToyBackend(clock), clock, mode=Mode.OBSERVE)
    first = runner.step()
    assert runner.processor.previous_frame is None or runner.processor.previous_frame.seq < first.seq
    runner.step()
    assert runner.processor.previous_frame.seq == first.seq
