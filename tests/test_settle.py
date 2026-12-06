# PlayLikeMe - tests for settling before an irreversible action
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.scenario.load import load_scenario


def run(tmp_path, settle_ms, steps=8, **kw):
    doc = toy_doc()
    for event in doc["states"]["list"]["events"]:
        event["settle_ms"] = settle_ms
    clock = FakeClock()
    backend = ToyBackend(clock, **kw)
    reports = Runner(load_scenario(write_toy_scenario(tmp_path, doc)), backend, clock, mode=Mode.LIVE).run(steps)
    return reports, backend


def refusals(reports):
    return [x for r in reports for x in r.refused]


def test_settles_when_value_appears_late(tmp_path):
    reports, backend = run(tmp_path, 500, flip_row1=30)        # every other frame shows 30
    assert backend.chosen_row == 1
    assert not refusals(reports)


def test_flicker_never_settles(tmp_path):
    reports, backend = run(tmp_path, 500, steps=3, row1_from=(3, 30))   # after the deciding frame, always 30
    assert ("pick_row_1", "did not settle") in refusals(reports)
    assert backend.chosen_row is None


def test_zero_settle_is_unchanged(tmp_path):
    reports, backend = run(tmp_path, 0, flip_row1=30)
    assert ("pick_row_1", "precondition changed") in refusals(reports)
