# PlayLikeMe - tests for incident bundles
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json
import re

import pytest

from fixtures.toy import ToyBackend, write_toy_scenario
from playlikeme import __version__
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.nodes.registry import resolve
from playlikeme.scenario.load import load_scenario


@pytest.fixture
def toy(tmp_path):
    def make(incidents_dir, **backend_kw):
        clock = FakeClock()
        loaded = load_scenario(write_toy_scenario(tmp_path / "scenario"))
        return Runner(loaded, ToyBackend(clock, **backend_kw), clock, mode=Mode.LIVE,
                      incidents_dir=incidents_dir), loaded
    return make


def test_unknown_state_writes_bundle(toy, tmp_path):
    runner, loaded = toy(tmp_path / "incidents", start="blank")
    report = runner.run(100)[-1]
    bundle = report.incident
    assert bundle is not None and bundle.parent == tmp_path / "incidents"
    assert re.fullmatch(r"\d{6}-unknown_state", bundle.name)   # whose it is: the folder it is in
    data = json.loads((bundle / "incident.json").read_text(encoding="utf-8"))
    assert data["bundle_schema"] == 1
    assert data["kind"] == "unknown_state"
    assert data["reason"] == report.pause.reason
    assert data["scenario_version"] == loaded.version
    assert data["app_version"] == __version__
    assert data["mode"] == "live"
    assert data["nodes"]["core.match"] == resolve("core.match", 1).spec.version
    assert data["trace"] and data["trace"][-1]["kind"] == "pause"
    assert len(list((bundle / "frames").glob("*.png"))) == 5
    evidence = json.loads((bundle / "evidence.json").read_text(encoding="utf-8"))
    assert evidence and all("node" in e and "score" in e for e in evidence)
    assert any(p.suffix == ".png" for p in (bundle / "evidence").iterdir())


def test_bundle_records_expected_state(toy, tmp_path):
    runner, _ = toy(tmp_path / "incidents", dead={"start"})
    report = runner.run(100)[-1]
    data = json.loads((report.incident / "incident.json").read_text(encoding="utf-8"))
    assert (data["kind"], data["state"], data["expected"]) == ("transition_timeout", "menu", "list")


def test_bundle_under_non_ascii_dir(toy, tmp_path):
    runner, _ = toy(tmp_path / "事故", start="blank")
    report = runner.run(100)[-1]
    assert (report.incident / "incident.json").is_file()


def test_no_dir_no_bundle(toy):
    runner, _ = toy(None, start="blank")
    assert runner.run(100)[-1].incident is None


def test_failed_bundle_write_still_pauses(toy, tmp_path):
    blocker = tmp_path / "not-a-folder"
    blocker.write_text("x", encoding="utf-8")
    runner, _ = toy(blocker, start="blank")
    report = runner.run(100)[-1]
    assert report.pause is not None and report.incident is None
    assert any(e.kind == "incident_failed" for e in runner.trace.entries())
