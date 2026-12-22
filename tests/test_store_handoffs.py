# PlayLikeMe - store tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json

import pytest

from fixtures.toy import BUTTONS, render
from fixtures.workspace import incident_folder, toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.engine.frames import Keep
from playlikeme.clock import FakeClock
from playlikeme.frame import Frame
from playlikeme.imageio import write_image
from playlikeme.store.feedback import read_feedback
from playlikeme.store.handoffs import HandoffQueue, UnknownIncident
from playlikeme.store.marks import FrameGone, Mark

from test_authoring_drafts import yaml_with

GO0 = BUTTONS["list"]["go0"]
BOX = (GO0.x, GO0.y, GO0.w, GO0.h)
AGENT = Author("agent", "bot")


def _bundle(a, name="toy-000001-stuck", seqs=(3,)):
    d = incident_folder(a.ws, name)
    (d / "incident.json").write_text(json.dumps({"scenario_id": "toy"}), encoding="utf-8")
    for s in seqs:
        write_image(d / "frames" / f"{s:06d}.png", render("list"))
    return d


def _a(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    _bundle(a)
    return a


def _mark(seq=3, label="should_match"):
    return Mark(f"incident/toy-000001-stuck/{seq}", BOX, label, "go")


def test_handoff_lifecycle(tmp_path):
    a = _a(tmp_path)
    hid = a.handoff("toy-000001-stuck", "it missed", [_mark()])
    h = a.handoffs(mark_seen=False)[0]
    assert (h.id, h.incident, h.note, h.state, h.reply, h.draft) == (hid, "toy-000001-stuck", "it missed", "new", None, None)
    assert h.marks == [_mark()]
    assert h.added == a.clock.local_now().isoformat(timespec="seconds")
    assert a.handoffs()[0].state == "new"
    assert a.handoffs()[0].state == "seen"
    a.reply_handoff(hid, "not a bug")
    h = a.handoffs()[0]
    assert (h.state, h.reply) == ("answered", "not a bug")


def test_propose_answers_the_handoff(tmp_path):
    a = _a(tmp_path)
    a.handoff("toy-000001-stuck", "it missed", [])
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "fix", AGENT, incident="toy-000001-stuck")
    h = a.handoffs()[0]
    assert (h.state, h.draft) == ("answered", ref) and ref == "draft/1"


def test_handoff_with_gone_frame_writes_nothing(tmp_path):
    a = _a(tmp_path)
    run = a.ws.new_run("toy", max_bytes=1, keep=Keep(by="count", count=1, per_screen=10))
    first = run.frames.put(Frame(render("list"), 0, 0))
    run.frames.put(Frame(render("menu"), 0, 1))
    assert run.frames.get(first) is None
    with pytest.raises(FrameGone):
        a.handoff("toy-000001-stuck", "n", [_mark(), Mark(f"run/{run.id}/{first}", BOX, "should_match", "go")])
    assert not (incident_folder(a.ws, "toy-000001-stuck") / "feedback.json").exists()
    assert not a.ws.queue_file.exists()
    assert not a.ws.marks_dir("toy").exists()


def test_unknown_incident_refused(tmp_path):
    a = _a(tmp_path)
    with pytest.raises(UnknownIncident):
        a.handoff("nope", "n", [])
    assert not a.ws.queue_file.exists()


def test_queue_survives_partial_line(tmp_path):
    q = HandoffQueue(tmp_path / "q" / "h.jsonl")
    q.add("toy-000001-stuck", "one", [], "t")
    q.add("toy-000002-stuck", "two", [], "t")
    with q.path.open("a", encoding="utf-8") as f:
        f.write('{"op": "add", "id": 3, "inc')
    assert [h.note for h in q.items()] == ["two", "one"]
    q.add("b3", "three", [], "t")  # appends after the partial line
    assert [h.note for h in q.items()] == ["three", "two", "one"]


def test_feedback_keeps_marks_as_boxes(tmp_path):
    a = _a(tmp_path)
    b = incident_folder(a.ws, "toy-000001-stuck")
    before = (b / "frames" / "000003.png").read_bytes()
    a.handoff("toy-000001-stuck", "note", [_mark()])
    items = read_feedback(b)
    assert len(items) == 1 and items[0]["note"] == "note" and items[0]["by"] == "author"
    assert items[0]["marks"] == [{"frame": "incident/toy-000001-stuck/3", "box": list(BOX),
                                  "label": "should_match", "template": "go"}]
    assert (b / "frames" / "000003.png").read_bytes() == before
    assert [p.name for p in (b / "frames").iterdir()] == ["000003.png"]


def test_mark_refuses_unknown_scenario(tmp_path):
    from playlikeme.store.git import StoreError
    a = _a(tmp_path)
    with pytest.raises(StoreError, match="no scenario"):
        a.mark("../x", _mark())
    assert not (tmp_path / "ws" / "x").exists()
    with pytest.raises(StoreError, match="no scenario"):
        a.mark("nope", _mark())
    assert not (tmp_path / "ws" / "samples" / "nope").exists()


def test_mark_refuses_unknown_source(tmp_path):
    a = _a(tmp_path)
    with pytest.raises(ValueError, match="source"):
        a.mark("toy", _mark(), source="bogus")
    assert not (tmp_path / "ws" / "samples" / "toy").exists()
    assert a.mark("toy", _mark(), source="agent").source == "agent"


def test_scenario_paths_refuse_unknown_scenarios(tmp_path):
    from playlikeme.store.git import StoreError
    a = _a(tmp_path)
    for call in (lambda: a.unpin("../x"), lambda: a.marks("../x", "go"), lambda: a.pin("../x", 1)):
        with pytest.raises(StoreError, match="no scenario"):
            call()
    assert not (tmp_path / "ws" / "x.json").exists() and not (tmp_path / "ws" / "x").exists()


def test_handoff_free_message_with_context(tmp_path):
    a = _a(tmp_path)
    hid = a.handoff(None, "", [], context={"view": "graph"}, prompt="p")
    [h] = a.handoffs(mark_seen=False)
    assert (h.id, h.incident, h.note, h.marks) == (hid, None, "", [])
    assert (h.context, h.prompt) == ({"view": "graph"}, "p")
    old = HandoffQueue(tmp_path / "old" / "h.jsonl")
    old.path.parent.mkdir()
    old.path.write_text(json.dumps({"op": "add", "id": 1, "incident": "toy-000001-stuck", "note": "n", "marks": [],
                                    "added": "t"}) + "\n", encoding="utf-8")
    [h] = old.items()
    assert (h.incident, h.context, h.prompt) == ("toy-000001-stuck", None, None)


def test_free_message_with_scenario_stores_marks(tmp_path):
    a = _a(tmp_path)
    hid = a.handoff(None, "look", [_mark()], scenario="toy")
    [h] = a.handoffs(mark_seen=False)
    assert (h.id, h.incident, h.marks) == (hid, None, [_mark()])
    assert [v.sample.label for v in a.marks("toy", "go")] == ["should_match"]


def test_free_message_with_marks_needs_a_scenario(tmp_path):
    from playlikeme.store.git import StoreError
    a = _a(tmp_path)
    for scenario in (None, "nope"):
        with pytest.raises(StoreError):
            a.handoff(None, "n", [_mark()], scenario=scenario)
    assert not a.ws.queue_file.exists() and not a.ws.marks_dir("toy").exists()


def test_handoff_records_its_scenario(tmp_path):
    a = _a(tmp_path)
    a.handoff("toy-000001-stuck", "about the incident", [])
    a.handoff(None, "free, about toy", [], scenario="toy")
    a.handoff(None, "free, about nothing", [])
    assert [h.scenario for h in a.handoffs(mark_seen=False)] == [None, "toy", "toy"]
    old = HandoffQueue(tmp_path / "old" / "h.jsonl")
    old.path.parent.mkdir()
    old.path.write_text(json.dumps({"op": "add", "id": 1, "incident": "toy-000001-stuck", "note": "n", "marks": [],
                                    "added": "t"}) + "\n", encoding="utf-8")
    assert old.items()[0].scenario is None


def test_handoff_scenario_must_match_its_incident(tmp_path):
    from playlikeme.store.git import StoreError
    a = _a(tmp_path)
    with pytest.raises(StoreError, match="^incident toy-000001-stuck is about toy, not other$"):
        a.handoff("toy-000001-stuck", "n", [_mark()], scenario="other")
    assert not a.ws.queue_file.exists() and not a.ws.marks_dir("toy").exists()
    a.handoff("toy-000001-stuck", "n", [], scenario="toy")
    assert a.handoffs(mark_seen=False)[0].scenario == "toy"


def test_handoff_context_is_bounded(tmp_path):
    from playlikeme.store.git import StoreError
    a = _a(tmp_path)
    with pytest.raises(StoreError, match="^the context is over 256 KB$"):
        a.handoff(None, "n", [], context={"blob": "x" * (256 * 1024)})
    assert not a.ws.queue_file.exists()
    a.handoff(None, "n", [], context={"blob": "x" * (200 * 1024)})
    assert len(a.handoffs(mark_seen=False)) == 1


def test_handoff_context_is_measured_as_stored(tmp_path):
    from playlikeme.store.git import StoreError
    a = _a(tmp_path)
    a.handoff(None, "n", [], context={"text": "\u00e9" * (100 * 1024)})  # 200 KB as UTF-8
    assert len(a.handoffs(mark_seen=False)) == 1
    with pytest.raises(StoreError, match="^the context is not JSON$"):
        a.handoff(None, "n", [], context={"x": object()})
    assert len(a.handoffs(mark_seen=False)) == 1
