# PlayLikeMe - what each step records for an incident's story, on the toy world
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.frames import FrameStore
from playlikeme.engine.incident import IncidentKind
from playlikeme.engine.runlog import RunLog
from playlikeme.engine.runner import Mode, Runner, StepReport
from playlikeme.scenario.load import load_scenario


def _doc():
    d = toy_doc()
    d["states"]["menu"]["events"] = []          # the menu just sits: nothing moves it on
    d["global_events"] = []
    d["on_unknown"] = [{"id": "dismiss_unknown", "conditions": [{"node": "core.compare", "params": {"left": 1, "op": ">=", "right": 0}}],
                        "actions": [{"node": "core.click", "params": {"point": {"x": 40, "y": 30},
                                                                     "jitter_px": 0}}]}]
    d["limits"] = {"unknown_grace_ms": 1000, "stuck_repeats": 50}
    d["settings"] = {"max_recovery_attempts": 2}
    return d


def run_to_incident(tmp_path, popup_at=None):
    """Two steps on the menu, then a screen nobody knows until the run gives up."""
    clock = FakeClock()
    loaded = load_scenario(write_toy_scenario(tmp_path, _doc()))
    log = RunLog(tmp_path / "run" / "log.jsonl")
    store = FrameStore(tmp_path / "frames")
    backend = ToyBackend(clock, start="menu")
    runner = Runner(loaded, backend, clock, mode=Mode.LIVE, seed=1, run_log=log, frame_store=store)
    reports = [runner.step(), runner.step()]
    backend.screen = "blank"
    for i in range(40):
        if popup_at is not None and i == popup_at:
            backend.popup = True
        reports.append(runner.step())
        if reports[-1].pause:
            break
    log.close()
    return list(RunLog.read(tmp_path / "run" / "log.jsonl")), reports, store


def test_each_step_records_its_closest_state_with_score_and_bar(tmp_path):
    lines, reports, _ = run_to_incident(tmp_path)
    assert reports[-1].pause.kind is IncidentKind.UNKNOWN_STATE
    menu = lines[0]["closest"]
    assert menu["state"] == "menu" and menu["score"] >= menu["bar"]
    lost = lines[2]["closest"]
    assert lost["state"] in ("menu", "list", "result")
    assert isinstance(lost["score"], float) and lost["score"] < lost["bar"]


def test_a_fired_action_records_its_click_point_in_frame_pixels(tmp_path):
    lines, _, _ = run_to_incident(tmp_path)
    fired = [ln for ln in lines if ln["fired"]]
    assert fired and all(ln["fired"] == ["dismiss_unknown"] for ln in fired)
    assert all(ln["clicks"] == [[40, 30]] for ln in fired)
    assert all(ln["clicks"] == [] for ln in lines if not ln["fired"])


def test_each_step_says_whether_its_frame_changed_from_the_step_before(tmp_path):
    lines, _, _ = run_to_incident(tmp_path, popup_at=3)
    assert lines[0]["changed"] is None                # nothing before it
    assert lines[1]["changed"] is False               # the menu again
    assert lines[2]["changed"] is True                # the menu went blank
    assert lines[3]["changed"] is False
    assert lines[5]["changed"] is True                # the popup appeared
    assert lines[5]["frame"]                          # and that changed unknown frame is kept


def test_turning_unknown_keeps_the_last_recognised_frame(tmp_path):
    lines, _, store = run_to_incident(tmp_path)
    assert lines[1]["state"] == "menu" and lines[1]["frame"] is None   # same state, nothing done
    assert lines[2]["state"] is None
    head = lines[2]["before_frame"]
    assert head
    assert store.path(head) is not None
    assert all(ln.get("before_frame") is None for ln in lines[3:])
    store.finalize()
    assert store.path(head) is not None                # a blocking incident pins it


def test_an_old_line_without_the_new_fields_still_reads(tmp_path):
    p = tmp_path / "old.jsonl"
    p.write_text('{"t_ms": 1, "seq": 1, "state": "menu", "fired": [], "refused": [], '
                 '"status": "running", "pause": null, "frame": null, "decisions": []}\n', encoding="utf-8")
    (line,) = RunLog.read(p)
    assert line.get("closest") is None and line.get("clicks") is None and line.get("changed") is None
    log = RunLog(tmp_path / "new.jsonl")
    log.append(StepReport(2, "menu"), 2, None)    # a report made without the new fields
    log.close()
    (new,) = RunLog.read(tmp_path / "new.jsonl")
    assert new["closest"] is None and new["clicks"] == [] and new["changed"] is None


def test_an_incident_keeps_every_frame_of_its_span(tmp_path):
    """The pause comes before the unknown streak counts as blocking (grace < STREAK_MS), with
    more changed frames than are pinned around it: the span's frames all stay."""
    clock = FakeClock()
    doc = _doc()
    doc["limits"]["unknown_grace_ms"] = 2500     # 25 steps: more than the 10 pinned around a pause
    loaded = load_scenario(write_toy_scenario(tmp_path, doc))
    log = RunLog(tmp_path / "run" / "log.jsonl")
    store = FrameStore(tmp_path / "frames")
    backend = ToyBackend(clock, start="menu")
    shoot = backend.capture

    def capture():   # every unknown frame differs from the one before
        f = shoot()
        if backend.screen == "blank":
            f.image[0:200, 0:300] = (f.seq * 37) % 256
        return f
    backend.capture = capture
    runner = Runner(loaded, backend, clock, mode=Mode.LIVE, seed=1, run_log=log, frame_store=store)
    runner.step(), runner.step()
    backend.screen = "blank"
    for _ in range(40):
        if runner.step().pause:
            break
    log.close()
    lines = list(RunLog.read(tmp_path / "run" / "log.jsonl"))
    span = [ln["frame"] for ln in lines[2:] if ln["frame"]]
    assert len(span) > 20
    assert set(span) <= store.pinned           # pinned, so no later window or finalize drops them


def _acts_run(tmp_path, actions, mode=Mode.LIVE, conditions=None):
    """One step on the toy menu whose only event has these actions; its log line."""
    d = toy_doc()
    d["global_events"] = []
    d["states"]["menu"]["events"] = [{
        "id": "go", "actions": actions,
        "conditions": conditions or [{"node": "core.compare", "params": {"left": 1, "op": ">=", "right": 0}}]}]
    clock = FakeClock()
    log = RunLog(tmp_path / "run" / "log.jsonl")
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, d)), ToyBackend(clock, start="menu"), clock,
                    mode=mode, seed=1, run_log=log, frame_store=FrameStore(tmp_path / "frames"))
    runner.step()
    log.close()
    return next(iter(RunLog.read(tmp_path / "run" / "log.jsonl")))


CLICK = {"node": "core.click", "params": {"point": {"x": 40, "y": 30}, "jitter_px": 0}}


def test_a_step_records_every_input_it_sent_in_order(tmp_path):
    line = _acts_run(tmp_path, [
        CLICK,
        {"node": "core.key", "params": {"key": "Enter"}},
        {"node": "core.wheel", "params": {"point": {"x": 50, "y": 60}, "notches": -3}},
        {"node": "core.drag", "params": {"from": {"point": {"x": 10, "y": 20}}, "to": {"point": {"x": 110, "y": 25}}}}])
    assert line["acts"] == [
        {"event": "go", "index": 0, "kind": "click", "at": [40, 30]},
        {"event": "go", "index": 1, "kind": "key", "key": "Enter"},
        {"event": "go", "index": 2, "kind": "wheel", "at": [50, 60], "notches": -3},
        {"event": "go", "index": 3, "kind": "drag", "at": [10, 20], "to": [110, 25]}]


def test_an_input_sent_before_the_event_failed_is_recorded_though_the_event_did_not_fire(tmp_path):
    line = _acts_run(tmp_path, [CLICK, {"node": "core.click", "params": {"point": {"x": 9999, "y": 5}}}])
    assert line["fired"] == [] and line["refused"]
    assert line["acts"] == [{"event": "go", "index": 0, "kind": "click", "at": [40, 30]}]


def test_observing_sends_nothing_and_records_that(tmp_path):
    line = _acts_run(tmp_path, [CLICK], mode=Mode.OBSERVE)
    assert line["acts"] == [] and line["mode"] == "observe"


def test_observing_records_where_each_input_would_go_and_changes_nothing(tmp_path):
    from fixtures.toy import CLOSE, MARKER
    marker = {"x": MARKER.x - 10, "y": MARKER.y - 10, "w": MARKER.w + 20, "h": MARKER.h + 20}
    doc = toy_doc()
    doc["counters"] = [{"name": "rounds", "default": 2}]
    doc["flags"] = [{"name": "seen", "default": False}]
    doc["global_events"] = []
    # the place comes from what the state reads, not from the event's own condition
    doc["states"]["menu"]["perceive"] = [
        {"node": "core.match", "as": "here", "params": {"template": "menu_marker", "region": marker}},
        {"node": "core.match", "as": "gone", "params": {"template": "close", "region": {
            "x": CLOSE.x - 10, "y": CLOSE.y - 10, "w": CLOSE.w + 20, "h": CLOSE.h + 20}}}]
    doc["states"]["menu"]["events"] = [{
        "id": "go", "conditions": [{"node": "core.compare", "params": {"left": 1, "op": ">=", "right": 0}}],
        "actions": [
            {"node": "core.counter", "params": {"name": "rounds", "op": "add", "value": 1}},
            {"node": "core.flag", "params": {"name": "seen", "set": True}},
            {"node": "core.click", "params": {"at": "result.here", "jitter_px": 8}},
            {"node": "core.wheel", "params": {"region": {"x": 100, "y": 50, "w": 40, "h": 20},
                                              "notches": -1, "burst": [2, 3, 8]}},
            {"node": "core.click", "params": {"at": "result.gone"}},         # stops there, as it would live
            {"node": "core.key", "params": {"key": "Enter"}}]}]
    clock = FakeClock()
    log = RunLog(tmp_path / "run" / "log.jsonl")
    backend = ToyBackend(clock, start="menu")
    runner = Runner(load_scenario(write_toy_scenario(tmp_path, doc)), backend, clock, mode=Mode.OBSERVE,
                    seed=1, run_log=log, frame_store=FrameStore(tmp_path / "frames"))
    before = runner.processor.rng.getstate()
    runner.step(), runner.step()
    log.close()
    first, second = RunLog.read(tmp_path / "run" / "log.jsonl")
    assert first["acts"] == []
    cx, cy = MARKER.x + MARKER.w // 2, MARKER.y + MARKER.h // 2
    click, wheel = first["would"]
    assert (click["event"], click["index"], click["kind"]) == ("go", 2, "click")
    assert abs(click["at"][0] - cx) <= 1 and abs(click["at"][1] - cy) <= 1     # the middle, no jitter
    assert wheel == {"event": "go", "index": 3, "kind": "wheel", "at": [120, 60], "notches": -3}
    assert second["would"] == first["would"]                                  # it does not wander
    assert first["values"]["rounds"] == 2 and first["values"]["flag.seen"] == 0
    assert runner.processor.rng.getstate() == before
    assert backend.screen == "menu"


def test_a_run_that_acts_has_no_suggestions(tmp_path):
    assert _acts_run(tmp_path, [CLICK])["would"] is None
