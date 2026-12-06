# PlayLikeMe - tests for recovery on unknown screens
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import copy

import pytest

from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.incident import IncidentKind
from playlikeme.engine.runner import Mode, Runner
from playlikeme.scenario.load import ScenarioError, load_scenario


def recovery_doc():
    doc = toy_doc()
    close = copy.deepcopy(doc["global_events"][0])
    close["id"] = "dismiss_unknown"
    doc["global_events"] = []
    doc["on_unknown"] = [close]
    return doc


def run(tmp_path, steps, **backend_kw):
    clock = FakeClock()
    backend = ToyBackend(clock, start="blank", popup_at_seq=0, **backend_kw)
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, recovery_doc())), backend, clock, mode=Mode.LIVE)
    return runner.run(steps), backend


def test_recovery_event_brings_back_a_known_state(tmp_path):
    reports, backend = run(tmp_path, 4, popup_returns_to="menu")
    assert reports[0].fired == ["dismiss_unknown"]
    assert any(r.state == "menu" for r in reports)


def test_recovery_is_bounded(tmp_path):
    reports, backend = run(tmp_path, 100, sticky_popup=True)
    fired = [e for r in reports for e in r.fired]
    assert fired.count("dismiss_unknown") == 3
    assert reports[-1].pause.kind is IncidentKind.UNKNOWN_STATE
    assert "3 recovery attempts" in reports[-1].pause.reason


def test_irreversible_recovery_refused(tmp_path):
    doc = recovery_doc()
    doc["on_unknown"][0]["actions"][0]["irreversible"] = True
    with pytest.raises(ScenarioError, match="on_unknown.*must be reversible"):
        load_scenario(write_toy_scenario(tmp_path, doc))
