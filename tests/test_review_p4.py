# PlayLikeMe - regression tests for the runtime-control review findings
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import numpy as np
import pytest
from pydantic import ValidationError

from conftest import DictValues
from fixtures import nodes
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.activity import FakeActivity, NoActivity
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.engine.samples import CropFolder, prune_bundles
from playlikeme.geometry import Point, Rect
from playlikeme.imageio import write_image
from playlikeme.nodes.items import Item
from playlikeme.nodes.protocol import Evidence, NodeContext, Result, Verdict
from playlikeme.nodes.registry import resolve
from playlikeme.scenario.load import ScenarioError, load_scenario
from playlikeme.scenario.schema import Humanize

assert nodes.Value


def runner_for(tmp_path, doc=None, backend_cls=ToyBackend, mode=Mode.LIVE, activity=None, **kw):
    clock = FakeClock()
    backend = backend_cls(clock, **kw)
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, doc)), backend, clock, mode=mode,
                    activity=activity or NoActivity())
    backend.runner = runner
    return runner, backend, clock


# --- C1: pruning touches only what PlayLikeMe wrote -------------------------

def test_prune_keeps_foreign_folders(tmp_path):
    for name in (".git", "templates", "my_notes"):
        (tmp_path / name).mkdir()
    for seq in (1, 2, 3):
        d = tmp_path / f"toy-{seq:06d}-unknown_state"
        d.mkdir()
        (d / "incident.json").write_text("{}", encoding="utf-8")
    prune_bundles(tmp_path, 1)
    names = sorted(p.name for p in tmp_path.iterdir())
    assert names == [".git", "my_notes", "templates", "toy-000003-unknown_state"]


def test_prune_keeps_foreign_files(tmp_path):
    for name in ("go.png", "start.png"):
        write_image(tmp_path / name, np.zeros((4, 4, 3), np.uint8))
    for i in range(3):
        write_image(tmp_path / f"core.match_0.850_{i:010d}_{i:04d}.png", np.zeros((4, 4, 3), np.uint8))
    CropFolder(tmp_path).added(["core.match_0.850_0000000002_0002.png"], keep=1)
    names = sorted(p.name for p in tmp_path.iterdir())
    assert names[:2] == ["core.match_0.850_0000000002_0002.png", "go.png"] and "start.png" in names


# --- C2: stop and hold are honoured in the middle of an event ---------------

class StopOnCapture(ToyBackend):
    def capture(self):
        frame = super().capture()
        if self.captures == 3:                  # the re-verification capture of the row pick
            self.runner.stop("user pressed stop")
        return frame


def test_stop_during_reverify_sends_no_click(tmp_path):
    runner, backend, _ = runner_for(tmp_path, backend_cls=StopOnCapture)
    runner.run(5)
    assert backend.chosen_row is None and runner.status is RunStatus.STOPPED


class HoldOnClick(ToyBackend):
    def click(self, p, button="left", plan=None):
        super().click(p, button, plan)
        self.runner.hold("from the panel")


def test_hold_during_event_stays_held(tmp_path):
    runner, _, _ = runner_for(tmp_path, backend_cls=HoldOnClick)
    runner.step()
    assert runner.status is RunStatus.HELD


# --- I1: an interrupted event leaves no trace in values ---------------------

def test_interrupted_event_rolls_back_values(tmp_path):
    doc = toy_doc()
    doc["counters"] = [{"name": "n"}]
    start = doc["states"]["menu"]["events"][0]
    start["actions"] = [{"node": "core.counter", "params": {"name": "n", "op": "add", "value": 1}},
                        {"node": "local.test_action", "params": {"tag": "b"}}]
    del start["expect"]
    idle = iter([120000, 120000, 0])
    runner, _, _ = runner_for(tmp_path, doc, activity=FakeActivity(idle=lambda: next(idle, 0)))
    runner.step()
    assert runner.status is RunStatus.YIELDED and runner.values.get("n") == 0


# --- I2: timers in irreversible events, and where timers may appear ---------

def test_timer_in_irreversible_event_fires(tmp_path):
    doc = toy_doc()
    start = doc["states"]["menu"]["events"][0]
    start["conditions"].insert(0, {"node": "core.timer", "params": {"every_ms": 50}})
    start["actions"][0]["irreversible"] = True
    runner, backend, _ = runner_for(tmp_path, doc)
    report = runner.step()
    assert report.fired == ["start"] and not report.refused


def test_timer_outside_event_conditions_refused(tmp_path):
    doc = toy_doc()
    doc["states"]["menu"]["perceive"] = [{"node": "core.timer", "as": "tick", "params": {"every_ms": 50}}]
    with pytest.raises(ScenarioError, match="core.timer belongs in event conditions"):
        load_scenario(write_toy_scenario(tmp_path, doc))


# --- I3: a hold does not run the unknown-screen clock -----------------------

def test_hold_does_not_turn_a_popup_into_a_pause(tmp_path):
    doc = toy_doc()
    doc["settings"] = {"humanize": {"extra_pause_chance": 0.0}}
    doc["states"]["menu"]["events"][0]["delay_after_ms"] = [4000, 4000]
    runner, backend, _ = runner_for(tmp_path, doc, popup_at_seq=2, popup_covers_marker=True)
    reports = runner.run(80)
    assert all(r.pause is None for r in reports)
    assert backend.popup is False


# --- I4: how items are matched is explicit ----------------------------------

def crop_item(value, seed):
    crop = np.random.default_rng(seed).integers(0, 255, (20, 40, 3), dtype=np.uint8)
    return Item(Rect(0, 0, 1, 1), 1.0, {"k": Result(Verdict.TRUE, value=value,
                                                    evidence=[Evidence("x", None, None, "", crop)])})


def collect(items, **params):
    values = DictValues(collections=("c",))
    cls = resolve("core.collect", 1)
    ctx = NodeContext(cls.spec, None, None, values, {"l": Result(Verdict.TRUE, value=tuple(items))})
    cls().run(ctx, cls.spec.params(name="c", items="result.l", dedupe_by="k", **params))
    return values.collection("c")


def test_collect_compares_appearance_by_default():
    assert len(collect([crop_item(0.3412, 1), crop_item(0.3415, 1)])) == 1     # same look, floats differ


def test_collect_by_value_when_asked():
    assert len(collect([crop_item("c1", 1), crop_item("c2", 1)], same_by="value")) == 2


def test_collect_version_bumped():
    assert resolve("core.collect", 1).spec.version == "1.1.0"


# --- I5: the CLI waits while yielded and does not count those steps ---------

def test_cli_waits_while_yielded(tmp_path, monkeypatch, capsys):
    from playlikeme import cli
    from playlikeme.backends.cdp.backend import CdpBackend
    from playlikeme.engine.runner import StepReport
    monkeypatch.setattr(CdpBackend, "attach", lambda self, target: None)
    monkeypatch.setattr(CdpBackend, "detach", lambda self: None)
    seq = iter([RunStatus.YIELDED] * 3 + [RunStatus.STOPPED])
    monkeypatch.setattr(Runner, "step", lambda self: StepReport(0, None, status=next(seq)))
    slept = []
    monkeypatch.setattr(cli, "_sleep", lambda s: slept.append(s))
    path = write_toy_scenario(tmp_path)
    assert cli.main(["run", str(path), "--target", "x", "--max-steps", "1"]) == 0
    out = capsys.readouterr().out
    assert out.count("The scenario waits until") == 1 and len(slept) == 3


# --- I6: retrying after an irreversible action is an explicit choice --------

def test_continue_on_irreversible_needs_opt_in(tmp_path):
    doc = toy_doc()
    event = doc["states"]["list"]["events"][0]
    event["expect"]["on_timeout"] = "continue"
    with pytest.raises(ScenarioError, match="can commit twice"):
        load_scenario(write_toy_scenario(tmp_path / "a", doc))
    event["expect"]["retry_after_irreversible"] = True
    load_scenario(write_toy_scenario(tmp_path / "b", doc))


# --- minors -------------------------------------------------------------------

def test_humanize_ranges_are_validated():
    for bad in ({"dwell_ms": (-10, -5)}, {"dwell_ms": (500, 100)}, {"hold_ms": (0, 60000)}):
        with pytest.raises(ValidationError):
            Humanize(**bad)


def test_wheel_notches_are_bounded():
    with pytest.raises(ValidationError):
        resolve("core.wheel", 1).spec.params(point={"x": 1, "y": 1}, notches=1000)


def test_stop_ends_the_action_list(tmp_path):
    doc = toy_doc()
    start = doc["states"]["menu"]["events"][0]
    start["actions"] = [{"node": "core.stop", "params": {"reason": "done"}},
                        {"node": "local.test_action", "params": {"tag": "after_stop"}}]
    nodes.CALLS.clear()
    runner, _, _ = runner_for(tmp_path, doc)
    runner.step()
    assert "after_stop" not in nodes.CALLS and runner.status is RunStatus.STOPPED


def test_resume_resets_recoveries(tmp_path):
    from test_recovery import recovery_doc
    runner, _, _ = runner_for(tmp_path, recovery_doc(), start="blank", popup_at_seq=0, sticky_popup=True)
    reports = runner.run(100)
    assert "3 recovery attempts" in reports[-1].pause.reason
    runner.resume()
    assert runner._recoveries == 0


def test_cdp_drag_starts_from_its_start_point():
    from test_cdp_backend import TARGETS, FakeTransport
    from fixtures.toy import render
    from playlikeme.backends.cdp.backend import CdpBackend
    fake = FakeTransport(render("menu"))
    b = CdpBackend(FakeClock(), transport_factory=lambda url, t: fake, targets=lambda port: TARGETS,
                   sleep=lambda s: None)
    b.attach("toy")
    b.drag(Point(10, 10), Point(200, 50))
    mouse = [(p["type"], p["x"], p["y"]) for m, p in fake.calls if m == "Input.dispatchMouseEvent"]
    assert mouse[0] == ("mouseMoved", 10, 10) and mouse[1][0] == "mousePressed"
    assert b.pointer == Point(200, 50)


class FrozenClockBackend(ToyBackend):
    def capture(self):
        self.clock.advance(-self.interval_ms)       # the clock never moves
        return super().capture()


def test_settle_loop_ends_with_a_frozen_clock(tmp_path):
    doc = toy_doc()
    for event in doc["states"]["list"]["events"]:
        event["settle_ms"] = 500
    runner, backend, _ = runner_for(tmp_path, doc, backend_cls=FrozenClockBackend, row1_from=(3, 30))
    runner.run(3)                                    # must return at all
    assert backend.chosen_row is None


def test_near_miss_samples_rate_limited(tmp_path):
    from test_samples import make, sample_doc
    runner = make(tmp_path, sample_doc(tmp_path / "samples"))
    for _ in range(5):
        runner.step()                                # 500 ms: one sample per node per second
    assert len(list((tmp_path / "samples").glob("core.match_*.png"))) == 1


def test_drag_labels_use_the_yaml_key():
    from playlikeme.i18n import t
    assert t("node.core.drag.param.from", "zh-TW") != "node.core.drag.param.from"


def test_yield_reason_in_any_language(tmp_path):
    runner, _, _ = runner_for(tmp_path)
    assert runner.yield_reason("zh-TW").startswith("你正在使用電腦")
