# PlayLikeMe - an incident's story, read back from its run's log
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from fixtures.toy import ToyBackend
from fixtures.workspace import toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.engine.story import incident_story


def _ln(seq, state=None, fired=(), **kw):
    return {"seq": seq, "state": state, "fired": list(fired), "frame": None, **kw}


def test_story_runs_from_the_last_recognised_step_to_the_incident():
    lines = [
        _ln(1, "list", frame="aa"),
        _ln(2, "menu", closest={"state": "menu", "score": 0.95, "bar": 0.8}, changed=True),
        _ln(3, None, ["dismiss_unknown"], clicks=[[40, 30]], changed=True, frame="bb", before_frame="cc",
            closest={"state": "menu", "score": 0.41, "bar": 0.8}),
        _ln(3, None),                                   # a poll with no new frame: not a step
        _ln(4, None, changed=False, closest={"state": "menu", "score": 0.4, "bar": 0.8}),
        _ln(5, None, changed=False, pause={"kind": "unknown_state"}),
    ]
    story = incident_story(lines, 5, "toy-0001")
    assert [s["seq"] for s in story] == [2, 3, 4, 5]
    head, first = story[0], story[1]
    assert head["state"] == "menu" and head["frame"] == "run/toy-0001/cc"   # kept when #3 turned unknown
    assert head["closest"] == {"state": "menu", "score": 0.95, "bar": 0.8}
    assert first["action"] == "dismiss_unknown" and first["click"] == [40, 30] and first["changed"] is True
    assert first["frame"] == "run/toy-0001/bb"
    assert story[2]["action"] is None and story[2]["click"] is None and story[2]["changed"] is False


def test_an_old_log_tells_only_what_it_recorded():
    lines = [_ln(7, "menu", frame="aa"), _ln(8, None, ["dismiss_unknown"]), _ln(9, None, pause={"kind": "x"})]
    trace = [{"kind": "would_fire", "seq": 9, "detail": {"event": "dismiss_unknown"}}]
    story = incident_story(lines, 2, "r", trace)
    assert [(s["closest"], s["click"], s["changed"]) for s in story] == [(None, None, None)] * 3
    assert story[1]["action"] == "dismiss_unknown" and story[2]["action"] == "dismiss_unknown"
    assert story[0]["frame"] == "run/r/aa" and story[0]["frame_from"] is None


def test_an_old_log_start_shows_the_frame_its_step_shows_and_says_whose():
    lines = [_ln(6, "menu", frame="aa"), _ln(7, "menu"), _ln(8, None), _ln(9, None, pause={"kind": "x"})]
    head = incident_story(lines, 3, "r")[0]
    assert head["seq"] == 7 and head["frame"] == "run/r/aa" and head["frame_from"] == 6
    other = [_ln(6, "list", frame="aa"), _ln(7, "menu"), _ln(8, None)]
    assert incident_story(other, 2, "r")[0]["frame"] is None    # another state's frame is not its own


def test_nothing_recognised_before_the_incident_is_no_story():
    assert incident_story([_ln(1), _ln(2, pause={"kind": "x"})], 1, "r") == []
    assert incident_story([], 0, "r") == []


def test_the_incident_view_carries_the_story(tmp_path):
    clock = FakeClock()
    a = Authoring(toy_workspace(tmp_path), clock)
    run = a.ws.new_run("toy")
    backend = ToyBackend(clock, start="menu")
    backend.recording = True      # a replay: it stops where the scenario is lost
    runner = Runner(a.load_live("toy"), backend, clock, mode=Mode.OBSERVE, seed=1, run_log=run.log,
                    frame_store=run.frames, incidents_dir=a.ws.run_incidents_dir(run.id))
    runner.step(), runner.step()
    backend.screen = "blank"
    for _ in range(60):
        if runner.step().pause:
            break
    run.log.close()
    story = a.incident(a.ws.incidents()[0]).story
    assert story[0]["state"] == "menu" and story[-1]["state"] is None
    assert story[0]["frame"] and a.ws.frame(story[0]["frame"]) is not None
    assert story[1]["closest"]["state"] == "menu" and story[1]["changed"] is True
