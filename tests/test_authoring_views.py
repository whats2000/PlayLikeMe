# PlayLikeMe - authoring read-side tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest
from fixtures.runs import read_run, write_run

from fixtures.toy import BUTTONS, ToyBackend, render
from fixtures.workspace import incident_folder, toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.store.handoffs import UnknownIncident
from playlikeme.store.marks import Mark

from test_authoring_drafts import yaml_with

GO0 = BUTTONS["list"]["go0"]
BOX = (GO0.x, GO0.y, GO0.w, GO0.h)
AGENT = Author("agent", "bot")


def _run(tmp_path, steps=12, start="menu", dead=(), attach=True, mode=Mode.LIVE, resume_steps=0):
    clock = FakeClock()
    a = Authoring(toy_workspace(tmp_path), clock)
    run = a.ws.new_run("toy")
    runner = Runner(a.load_live("toy"), ToyBackend(clock, start=start, dead=dead), clock,
                    mode=mode, seed=1, run_log=run.log, frame_store=run.frames,
                    incidents_dir=a.ws.run_incidents_dir(run.id))
    if attach:
        a.attach("toy", runner, run.id)
    reports = [runner.step() for _ in range(steps)]
    if resume_steps:
        runner.resume()
        reports += [runner.step() for _ in range(resume_steps)]
    run.log.close()
    return a, run, runner, reports


def test_step_view_has_rules_in_order_and_blocker(tmp_path):
    a, run, _, _ = _run(tmp_path, start="list", steps=4)
    seq = next(ln["seq"] for ln in read_run(run.dir) if ln["fired"])
    v = a.step(run.id, seq)
    picks = [r for r in v.rules if r["event_id"].startswith("pick_row_")]  # globals run first
    assert [r["event_id"] for r in picks][:2] == ["pick_row_0", "pick_row_1"] and picks[0]["blocker"] == 1
    assert v.fired == ["pick_row_1"] and v.version == 1 and isinstance(v.values, dict)
    assert v.state == "list" and v.run == run.id and v.seq == seq
    assert v.frame and a.ws.frame(v.frame) is not None


def test_step_on_unknown_seq_is_none(tmp_path):
    a, run, _, _ = _run(tmp_path, steps=3)
    assert a.step(run.id, 9999) is None
    assert a.step("toy-0099", 0) is None


def test_status_reports_going_live_and_summary(tmp_path):
    a, run, _, _ = _run(tmp_path, steps=12)
    a.go_live("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "t", AGENT))
    [s] = a.status()
    assert s.id == "toy" and s.live.going_live == 2 and s.run == run.id
    assert s.run_status is not None and s.state is not None and s.last_decisions
    assert s.summary.stops == 0 and s.summary.time_ms > 0
    assert s.summary.dwell_ms["menu"] > 0 and s.summary.dwell_ms["list"] > 0


def test_status_without_a_run(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    [s] = a.status()
    assert (s.run, s.run_status, s.state, s.last_decisions, s.summary) == (None, None, None, [], None)


def _incident(tmp_path, resume_steps=0):
    a, run, runner, reports = _run(tmp_path, steps=30, dead=("start",), resume_steps=resume_steps)
    assert resume_steps or runner.status.value == "paused"
    bundle = incident_folder(a.ws, a.ws.incidents()[0])
    return a, run, bundle


def _iid(bundle):
    """The incident's public id: its folder does not repeat the scenario's name."""
    return f"toy-{bundle.name}"


def test_incident_view_maps_version_and_feedback(tmp_path):
    a, run, bundle = _incident(tmp_path, resume_steps=12)
    v = a.incident(_iid(bundle))
    assert v.version == 1 and v.id == _iid(bundle) and v.kind and v.reason
    assert v.frames and all(a.ws.frame(r) is not None for r in v.frames)
    assert v.trace and v.nodes and v.scenario_version and v.feedback == [] and v.mode == "live"
    assert v.frames_after and all(a.ws.frame(r) is not None for r in v.frames_after)
    assert len(v.frames_after) <= 5 and all(r.startswith(f"run/{run.id}/") for r in v.frames_after)
    ref = v.frames[-1]
    from playlikeme.imageio import write_image
    write_image(bundle / "frames" / "000003.png", render("list"))
    a.handoff(_iid(bundle), "it missed", [Mark("incident/%s/3" % _iid(bundle), BOX, "should_match", "go")])
    assert [f["note"] for f in a.incident(_iid(bundle)).feedback] == ["it missed"]
    assert ref in a.incident(_iid(bundle)).frames


def _unrecorded(bundle):
    """Drop the bundle's run id, as a bundle written before runs were recorded."""
    import json
    info = json.loads((bundle / "incident.json").read_text(encoding="utf-8"))
    info.pop("run")
    (bundle / "incident.json").write_text(json.dumps(info), encoding="utf-8")


def test_incident_frames_after_without_attached_run(tmp_path):
    # A bundle that records its run reads that run's log, attached or not; an older
    # one can be matched only against the attached run.
    a, run, bundle = _incident(tmp_path, resume_steps=12)
    mine = a.incident(_iid(bundle)).frames_after
    assert mine
    a._runtimes.clear()
    assert a.incident(_iid(bundle)).frames_after == mine
    _unrecorded(bundle)
    assert a.incident(_iid(bundle)).frames_after == []


def test_unknown_incident(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    with pytest.raises(UnknownIncident):
        a.incident("nope")
    with pytest.raises(UnknownIncident):
        a.incident("../x")


def test_scenario_view_edges(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    v = a.scenario("toy")
    assert ("menu", "start", "list") in v.edges and v.ref == "live" and v.id == "toy"
    assert v.yaml.startswith("schema_version") or "states:" in v.yaml
    assert v.graph["id"] == "toy" and "states" in v.graph
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "t", AGENT)
    assert a.scenario("toy", ref).yaml != v.yaml


def test_samples_view_scores(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    from playlikeme.imageio import write_image
    write_image(incident_folder(a.ws, "toy-000001-stuck") / "frames" / "000003.png", render("list"))
    a.mark("toy", Mark("incident/toy-000001-stuck/3", BOX, "should_match", "go"))
    a.mark("toy", Mark("incident/toy-000001-stuck/3", BOX, "should_match", "nosuch"))
    [sv] = a.marks("toy", "go")
    assert sv.sample.label == "should_match" and sv.score >= 0.9
    [missing] = a.marks("toy", "nosuch")
    assert missing.score is None
    assert a.marks("toy", "other") == []


def test_pending_lists_drafts_not_rejected(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    r1 = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "one", AGENT)
    r2 = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.80)}, "two", AGENT)
    r3 = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.75)}, "three", AGENT)
    a.reject("toy", r2, "no")
    items = a.pending()
    assert [(i.scenario, i.draft.ref) for i in items] == [("toy", r3), ("toy", r1)]
    a.go_live("toy", r1)
    assert [i.draft.ref for i in a.pending()] == [r3]


def _decoy(a, run, shift, name="toy-0099", scenario="toy"):
    """A run log with the same seqs and pause kind as `run`, at other times."""
    d = a.ws.run_dir(name)
    write_run(d, [{**ln, "t_ms": ln["t_ms"] + shift, "frame": "ab" * 8 if ln["frame"] else None}
                  for ln in read_run(run.dir)])
    a._runtime(scenario).run_id = name
    return name


def test_frames_after_ignores_another_run_with_the_same_seq(tmp_path):
    a, run, bundle = _incident(tmp_path, resume_steps=12)
    _unrecorded(bundle)
    mine = a.incident(_iid(bundle)).frames_after
    assert mine
    _decoy(a, run, 1_000_000)
    assert a.incident(_iid(bundle)).frames_after == []
    a._runtime("toy").run_id = run.id
    assert a.incident(_iid(bundle)).frames_after == mine


def test_frames_after_ignores_other_scenarios_runs(tmp_path):
    a, run, bundle = _incident(tmp_path, resume_steps=12)
    _unrecorded(bundle)
    mine = a.incident(_iid(bundle)).frames_after
    a._runtimes.clear()
    _decoy(a, run, 0, name="other-0001", scenario="other")  # same times, but not this scenario's
    assert a.incident(_iid(bundle)).frames_after == []
    a._runtime("toy").run_id = run.id
    assert a.incident(_iid(bundle)).frames_after == mine


def _marked(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    from playlikeme.imageio import write_image
    write_image(incident_folder(a.ws, "toy-000001-stuck") / "frames" / "000003.png", render("list"))
    a.mark("toy", Mark("incident/toy-000001-stuck/3", BOX, "should_match", "go"))
    return a


def test_samples_scores_none_when_the_scenario_will_not_load(tmp_path, monkeypatch):
    from playlikeme.scenario.load import ScenarioError
    a = _marked(tmp_path)

    def broken(_):
        raise ScenarioError("broken")
    monkeypatch.setattr(a, "load_live", broken)
    [sv] = a.marks("toy", "go")
    assert sv.score is None and sv.sample.label == "should_match"


def test_samples_one_unreadable_frame_scores_none_only_for_its_row(tmp_path):
    a = _marked(tmp_path)
    from playlikeme.imageio import write_image
    write_image(incident_folder(a.ws, "toy-000001-stuck") / "frames" / "000004.png", render("list", row_values=(1, 2, 3)))
    a.mark("toy", Mark("incident/toy-000001-stuck/4", BOX, "look_alike", "go"))
    first, second = a.marks("toy", "go")
    second.sample.frame_file.write_bytes(b"not a png")
    first, second = a.marks("toy", "go")
    assert first.score >= 0.9 and second.score is None


@pytest.mark.parametrize("shift,found", [(-500, False), (0, True), (5_000, True), (10_000, True),
                                         (10_001, False)])
def test_frames_after_window_is_after_the_pause_only(tmp_path, shift, found):
    # The log line is stamped after the bundle's pause entry, never before it. The window
    # matters only for a bundle written before runs were recorded: drop its run id.
    import json
    a, run, bundle = _incident(tmp_path, resume_steps=12)
    info = json.loads((bundle / "incident.json").read_text(encoding="utf-8"))
    assert info.pop("run") == run.dir.name
    (bundle / "incident.json").write_text(json.dumps(info), encoding="utf-8")
    _decoy(a, run, shift)
    assert bool(a.incident(_iid(bundle)).frames_after) is found


def test_frames_after_a_bundle_with_its_run_belongs_to_that_run_only(tmp_path):
    a, run, bundle = _incident(tmp_path, resume_steps=12)
    mine = a.incident(_iid(bundle)).frames_after
    _decoy(a, run, 0)   # same seqs, kinds and times: only the recorded run tells them apart
    assert a.incident(_iid(bundle)).frames_after == mine and mine
    assert all(r.startswith(f"run/{run.id}/") for r in mine)


def test_a_version_is_parsed_once(tmp_path, monkeypatch):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    first = a.scenario("toy")
    first.graph["name"] = "changed by a reader"
    monkeypatch.setattr("playlikeme.authoring.core.load_scenario", lambda *_: pytest.fail("parsed again"))
    again = a.scenario("toy", "v1")
    assert again.ref == "v1" and again.graph["name"] != "changed by a reader"
    assert again.edges == first.edges
