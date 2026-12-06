# PlayLikeMe - tests for stopping a run on purpose
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from fixtures.toy import ToyBackend, render, toy_doc, write_toy_scenario
from playlikeme.cli import main
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.imageio import write_image
from playlikeme.scenario.load import load_scenario


def stop_doc(after_rounds=None):
    doc = toy_doc()
    if after_rounds is None:
        doc["states"]["menu"]["events"].insert(0, {
            "id": "enough", "conditions": [{"node": "core.match", "params": {"template": "menu_marker"}}],
            "actions": [{"node": "core.stop", "params": {"reason": "Nothing left to do today."}}]})
        return doc
    doc["counters"] = [{"name": "rounds"}]
    doc["states"]["result"]["events"][0]["actions"].insert(
        0, {"node": "core.counter", "params": {"name": "rounds", "op": "add", "value": 1}})
    doc["states"]["menu"]["events"].insert(0, {
        "id": "enough", "conditions": [
            {"node": "core.compare", "params": {"left": "counter.rounds", "op": ">=", "right": after_rounds}}],
        "actions": [{"node": "core.stop", "params": {"reason": "stop.rounds_done"}}]})
    return doc


def test_stop_ends_the_run_with_reason(tmp_path):
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, stop_doc())), ToyBackend(clock), clock, mode=Mode.LIVE)
    reports = runner.run(10)
    assert reports[-1].status is RunStatus.STOPPED and len(reports) == 1
    assert reports[-1].stop_reason == "Nothing left to do today."
    assert reports[-1].incident is None


def test_stop_after_n_rounds(tmp_path):
    clock = FakeClock()
    backend = ToyBackend(clock)
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, stop_doc(after_rounds=2))), backend, clock,
                    mode=Mode.LIVE)
    reports = runner.run(40)
    assert reports[-1].status is RunStatus.STOPPED
    assert runner.values.get("rounds") == 2
    assert reports[-1].stop_reason == "The planned number of rounds is done."


def test_cli_prints_stop_reason(tmp_path, capsys):
    path = write_toy_scenario(tmp_path / "s", stop_doc())
    frames = tmp_path / "frames"
    write_image(frames / "000.png", render("menu"))
    assert main(["replay", str(path), str(frames), "--mode", "live"]) == 0
    assert capsys.readouterr().out.strip().splitlines()[-1] == "stopped: Nothing left to do today."
