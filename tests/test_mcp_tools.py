# PlayLikeMe - MCP server
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The MCP tools: plain functions over the authoring core."""
import json
import logging
import re

import anyio
import cv2
import numpy as np
import pytest
from mcp.server.fastmcp.exceptions import ToolError

from fixtures.toy import BUTTONS, render
from fixtures.workspace import incident_folder, toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.clock import FakeClock
from playlikeme.imageio import write_image
from playlikeme.mcp import tools
from playlikeme.mcp.server import build_mcp
from playlikeme.store.feedback import add_feedback
from playlikeme.store.git import StoreBroken
from playlikeme.store.marks import Mark

from test_authoring_drafts import yaml_with

TABLE = {"list_scenarios", "get_status", "get_scenario", "get_step", "get_incident", "get_frame",
         "get_marks", "get_samples", "get_handoffs", "propose_change", "verify", "reply_handoff",
         "identify_frame", "test_node", "cut_template", "get_handoff_image", "get_draft_changes",
         "restore_draft", "delete_draft", "add_mark", "relabel_mark", "archive_mark", "restore_mark", "delete_mark",
         "get_inbox", "close_item"}


@pytest.fixture
def auth(tmp_path):
    return Authoring(toy_workspace(tmp_path), FakeClock())


def _text(items) -> str:
    return "\n".join(i["text"] for i in items if i["type"] == "text")


def _images(items) -> list[np.ndarray]:
    return [cv2.imdecode(np.frombuffer(i["png"], np.uint8), cv2.IMREAD_COLOR)
            for i in items if i["type"] == "image"]


def _bundle(auth, name="toy-000001-stuck", frames=1, size=None, info=None):
    d = incident_folder(auth.ws, name)
    (d / "incident.json").write_text(json.dumps({"scenario_id": "toy", **(info or {})}), encoding="utf-8")
    shots = []
    for seq in range(1, frames + 1):
        img = render("list", row_values=(seq, 73, 40))
        if size is not None:
            img = cv2.resize(img, size, interpolation=cv2.INTER_NEAREST)
        write_image(d / "frames" / f"{seq:06d}.png", img)
        shots.append(img)
    return d, shots


def test_incident_images_are_capped(auth):
    d, shots = _bundle(auth, frames=6, size=(3840, 2160),
                       info={"reason": "the list never showed", "expected": "result"})
    box = (1000, 500, 200, 100)
    add_feedback(d, "the go button is here", [Mark("incident/toy-000001-stuck/3", box, "should_match", "go")],
                 "author", "2026-12-08T10:00:00")
    items = tools.get_incident(auth, "toy-000001-stuck")
    images = _images(items)
    assert 1 <= len(images) <= 3
    assert all(max(img.shape[:2]) <= 1280 for img in images)
    x, y, w, h = box
    assert np.array_equal(images[0], shots[2][y - 32:y + h + 32, x - 32:x + w + 32])
    text = _text(items)
    for seq in range(1, 7):
        assert f"incident/toy-000001-stuck/{seq}" in text
    assert "the list never showed" in text and "the go button is here" in text
    assert "[1000, 500, 200, 100] on incident/toy-000001-stuck/3" in text


def test_incident_without_marks_shows_whole_frames_newest_first(auth):
    _, shots = _bundle(auth, frames=2, size=(3840, 2160))
    images = _images(tools.get_incident(auth, "toy-000001-stuck"))
    assert [img.shape[:2] for img in images] == [(540, 960), (540, 960)]
    newest = cv2.resize(shots[1], (960, 540), interpolation=cv2.INTER_AREA)
    assert np.array_equal(images[0], newest)


def test_get_frame_is_capped_and_cropped(auth):
    _bundle(auth, frames=1, size=(3840, 2160))
    [item] = tools.get_frame(auth, "incident/toy-000001-stuck/1")
    assert max(_images([item])[0].shape[:2]) == 960
    [crop] = _images(tools.get_frame(auth, "incident/toy-000001-stuck/1", [10, 20, 30, 40]))
    assert crop.shape[:2] == (40, 30)
    with pytest.raises(ToolError, match="that frame is no longer kept"):
        tools.get_frame(auth, "incident/toy-000001-stuck/9")
    with pytest.raises(ToolError, match="box must be four whole numbers"):
        tools.get_frame(auth, "incident/toy-000001-stuck/1", [1, 2])


def test_get_handoffs_marks_seen_and_shows_prompt(auth):
    auth.handoff(None, "older note", [], prompt="first prompt")
    auth.handoff(None, "the note", [], context={"view": "graph", "frame": "run/toy-0001/f1"},
                 prompt="Look at the graph")
    text = _text(tools.get_handoffs(auth))
    assert text.index("Look at the graph") < text.index("the note") < text.index("first prompt")
    assert "run/toy-0001/f1" in text
    assert [h.legacy_state for h in auth.handoffs(mark_seen=False)] == ["seen", "seen"]


def test_get_handoffs_lists_marks_as_boxes(auth):
    _bundle(auth)
    go = BUTTONS["list"]["go0"]
    auth.handoff("toy-000001-stuck", "see the button", [Mark("incident/toy-000001-stuck/1", (go.x, go.y, go.w, go.h), "should_match", "go")])
    text = _text(tools.get_handoffs(auth))
    assert f"[{go.x}, {go.y}, {go.w}, {go.h}] on incident/toy-000001-stuck/1" in text and "incident toy-000001-stuck" in text


def test_propose_change_runs_verify_and_names_agent(auth):
    text = _text(tools.propose_change(auth, "toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "tune",
                                      agent_name="claude-code"))
    assert "draft/1" in text and "verify" in text.lower()
    d = auth.draft("toy", "draft/1")
    assert d.author == Author("agent", "claude-code")
    assert d.verify is not None


def test_reply_handoff_and_verify(auth):
    hid = auth.handoff(None, "hi", [])
    assert _text(tools.reply_handoff(auth, hid, "done")) == tools.DEPRECATED_REPLY   # ends it, with the deprecation
    assert auth.handoffs(mark_seen=False)[0].reply == "done"
    auth.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "tune", Author("agent", "a"))
    assert "samples" in _text(tools.verify(auth, "toy", "draft/1"))


def test_read_tools_answer_text(auth):
    assert "toy" in _text(tools.list_scenarios(auth))
    assert "toy" in _text(tools.get_status(auth))
    scen = _text(tools.get_scenario(auth, "toy"))
    assert scen.index("graph") < scen.index("schema_version")


def test_errors_are_one_sentence(auth, monkeypatch, caplog):
    with pytest.raises(ToolError, match="^no incident nope$"):
        tools.get_incident(auth, "nope")
    with pytest.raises(ToolError, match="^no step 5 in run toy-0001$"):
        tools.get_step(auth, "toy-0001", 5)

    def broken():
        raise StoreBroken("git cat-file exploded at /secret/path")
    monkeypatch.setattr(auth, "status", broken)
    with caplog.at_level(logging.ERROR), pytest.raises(ToolError, match="^the scenario store failed$"):
        tools.get_status(auth)
    assert "exploded" in caplog.text


def test_an_agent_that_connects_is_told_where_the_authoring_rules_are(auth):
    said = build_mcp(auth).instructions
    assert ".agents/skills/plm-authoring/SKILL.md" in said and "propose_change" in said


def test_mcp_has_no_live_tools(auth):
    names = {t.name for t in anyio.run(build_mcp(auth).list_tools)}
    assert names == TABLE
    assert not any(w in n for n in names for w in ("go_live", "pin", "run", "replay", "click", "input"))


# -- fix round 1 ---------------------------------------------------------------

def test_incident_from_a_real_pause_shows_bars_nodes_trace_and_mode(tmp_path):
    from test_authoring_views import _incident
    a, _, bundle = _incident(tmp_path)
    text = _text(tools.get_incident(a, f"toy-{bundle.name}"))
    rows = json.loads((bundle / "evidence.json").read_text(encoding="utf-8"))
    scored = [r for r in rows if r["score"] is not None and r["bar"] is not None]
    assert scored, "the bundle records each evidence's bar"
    assert "vs bar None" not in text
    assert re.search(r"score [0-9.]+ vs bar [0-9.]+", text)
    last = a.incident(f"toy-{bundle.name}").frames[-1]
    assert re.search(r"region \[\d+, \d+, \d+, \d+\] on " + re.escape(last), text)
    assert "mode live" in text
    assert "core.match" in text  # node versions
    assert "pause" in text.split("trace:")[1]


def test_incident_text_omits_empty_fields_and_caps_the_trace(auth):
    trace = [{"t_ms": i * 100, "seq": i, "state": "list", "kind": "step", "detail": {}} for i in range(15)]
    _bundle(auth, frames=1, info={"reason": "stuck", "trace": trace})
    text = _text(tools.get_incident(auth, "toy-000001-stuck"))
    assert "None" not in text and "(load )" not in text and "expected" not in text
    tail = text.split("trace:")[1]
    assert "step 14," in tail and "step 5," in tail and "step 4," not in tail


def test_whole_frames_are_960_and_crops_1280(auth):
    _bundle(auth, frames=1, size=(3840, 2160))
    [whole] = _images(tools.get_frame(auth, "incident/toy-000001-stuck/1"))
    assert whole.shape[:2] == (540, 960)
    [big] = _images(tools.get_frame(auth, "incident/toy-000001-stuck/1", [0, 0, 3840, 2160]))
    assert big.shape[:2] == (720, 1280)
    [inc] = _images(tools.get_incident(auth, "toy-000001-stuck"))
    assert inc.shape[:2] == (540, 960)


def test_loose_arguments_fail_in_one_sentence(auth):
    _bundle(auth)
    mcp = build_mcp(auth)
    with pytest.raises(ToolError) as e:
        anyio.run(mcp.call_tool, "get_frame", {"ref": "incident/toy-000001-stuck/1", "box": ["a"]})
    assert "\n" not in str(e.value) and str(e.value).endswith("box must be four whole numbers")
    with pytest.raises(ToolError) as e:
        anyio.run(mcp.call_tool, "get_step", {"run": "toy-0001", "seq": "x"})
    assert "\n" not in str(e.value) and str(e.value).endswith("seq must be a whole number")


def test_handoffs_hide_answered_and_cap_at_twenty(auth):
    ids = [auth.handoff(None, f"note {i}", []) for i in range(23)]
    auth.reply_handoff(ids[-1], "done")   # the newest is dealt with: 22 still wait
    text = _text(tools.get_handoffs(auth))
    assert text.count("handoff ") == 20
    notes = {ln for ln in text.splitlines() if ln.startswith("note: ")}
    assert notes == {f"note: note {i}" for i in range(2, 22)}  # the answered newest is hidden
    states = {h.id: h.state for h in auth.handoffs(mark_seen=False)}
    assert states[ids[0]] == "new" and states[ids[21]] == "read"  # only what was shown is read
    assert "note 22" in _text(tools.get_handoffs(auth, include_answered=True))


def test_identify_test_and_cut_answer_as_the_run_scores(auth):
    _bundle(auth)
    frame = "incident/toy-000001-stuck/1"
    ident = _text(tools.identify_frame(auth, "toy", frame))
    assert "list: true" in ident and "states.list.identify[0]" in ident
    tested = _text(tools.test_node(auth, "toy", frame, "states.list.identify[0]"))
    assert "states.list.identify[0]" in tested and "true" in tested
    b = BUTTONS["list"]["go0"]
    out = tools.cut_template(auth, "toy", frame, [b.x, b.y, b.w, b.h], "go")
    [img] = _images(out)
    assert img.shape[:2] == (b.h, b.w)
    patch = json.loads(_text(out).split("patch: ", 1)[1].splitlines()[0])
    assert list(patch) == ["templates/go.v2.png"]
    assert "proposed draft/" in _text(tools.propose_change(auth, "toy", patch, "re-cut go"))
    with pytest.raises(ToolError, match="is no longer kept$"):
        tools.identify_frame(auth, "toy", "incident/toy-000001-stuck/9")


def test_get_draft_changes_reads_the_list_the_author_sees(auth):
    ref = auth.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "Tune it\nbecause it misses", Author("agent", "bot"))
    text = _text(tools.get_draft_changes(auth, "toy", ref))
    assert "draft/1 against live v1" in text and "Tune it" in text and "because it misses" in text
    assert "1. " in text and "3. " in text and "states.list.events.pick_row_0.conditions[2]" in text
    assert "not verified" in text


def test_get_draft_changes_names_a_new_picture(auth):
    b = BUTTONS["list"]["go0"]
    _bundle(auth)
    out = _text(tools.cut_template(auth, "toy", "incident/toy-000001-stuck/1", [b.x, b.y, b.w, b.h], "go"))
    tools.propose_change(auth, "toy", json.loads(out.split("patch: ", 1)[1].splitlines()[0]), "re-cut go")
    assert "[templates/go.v2.png]" in _text(tools.get_draft_changes(auth, "toy", "draft/1"))


def test_get_draft_changes_refuses_a_missing_draft(auth):
    with pytest.raises(ToolError):
        tools.get_draft_changes(auth, "toy", "draft/9")


def test_get_handoffs_does_not_repeat_the_words_the_prompt_already_carries(auth):
    """The panel writes the author's words into the prompt (each mark token said in place):
    the note is the same words, and is not listed a second time."""
    auth.handoff(None, "the button [[mark 1]] is wrong", [], context={"view": "graph"},
                 prompt="[Panel to Agent]\nSaid: the button @image1 (a frame) is wrong\nScenario: toy")
    text = _text(tools.get_handoffs(auth))
    assert text.count("is wrong") == 1
    assert "note:" not in text


@pytest.mark.parametrize("bad", [
    {"n": 1, "screen_box": [1, 2, 3, 4], "target": {"kind": "area", "level": "states", "box": [None, 2, 3, 4]}},
    {"n": 1, "target": {"kind": "area", "level": "states", "box": [float("nan"), 2, 3, 4]}},
    {"n": "one", "target": {"kind": "frame", "frame": "run/toy-0001/f1", "box": [1, 2, 3, 4]}},
    {"n": float("inf"), "target": {"kind": "step", "ref": "#1"}},
])
def test_one_malformed_mark_does_not_break_the_handoff_list(auth, bad):
    auth.handoff(None, "a good one", [], context={"view": "graph"}, prompt="Look at the graph")
    auth.handoff(None, "a bad one", [], context={"marks": [bad]}, prompt="Look at this mark")
    auth.handoff(None, "a bad pointed one", [], context={"run": "toy-0001", "seq": 1, "pins": [bad]}, scenario="toy")
    text = _text(tools.get_handoffs(auth))
    assert "Look at the graph" in text and "Look at this mark" in text and "a bad pointed one" in text


def test_a_handoff_that_cannot_be_written_out_is_listed_by_its_words(auth, monkeypatch):
    from playlikeme.mcp import handoff_text
    auth.handoff(None, "a good one", [], context={"view": "graph"}, prompt="Look at the graph")
    auth.handoff(None, "a broken one", [], context={"run": "toy-0001", "seq": 1}, scenario="toy")

    def boom(auth, h):
        raise ValueError("bad context")
    monkeypatch.setattr(handoff_text, "render", boom)
    text = _text(tools.get_handoffs(auth))
    assert "Look at the graph" in text
    assert "handoff 2" in text and "could not be written out" in text and "a broken one" in text


def test_an_incident_handoff_is_all_or_nothing_when_the_note_cannot_be_written(auth, monkeypatch):
    """The note on the incident and the queued handoff go together: a note that cannot be
    written leaves nothing queued, so the author's retry is not a duplicate."""
    from playlikeme.authoring import core
    _bundle(auth)

    def fail(*a, **k):
        raise OSError("disk full")
    monkeypatch.setattr(core, "add_feedback", fail)
    with pytest.raises(OSError):
        auth.handoff("toy-000001-stuck", "see the button", [])
    assert auth.handoffs(mark_seen=False) == []


def test_an_incident_handoff_that_cannot_be_queued_leaves_no_note(auth, monkeypatch):
    from playlikeme.store.feedback import read_feedback
    from playlikeme.store.handoffs import HandoffQueue
    d, _ = _bundle(auth)

    def fail(*a, **k):
        raise OSError("disk full")
    monkeypatch.setattr(HandoffQueue, "add", fail)
    with pytest.raises(OSError):
        auth.handoff("toy-000001-stuck", "see the button", [], screenshot=b"\x89PNG\r\n\x1a\n" + b"x" * 10)
    assert read_feedback(d) == []
    shots = auth.ws.queue_file.parent / "shots"
    assert not shots.is_dir() or not any(shots.iterdir())


def _go_mark(auth):
    _bundle(auth)
    go = BUTTONS["list"]["go0"]
    return auth.mark("toy", Mark("incident/toy-000001-stuck/1", (go.x, go.y, go.w, go.h), "should_match", "go"))


def test_get_marks_says_where_each_came_from_and_which_are_archived(auth):
    m = _go_mark(auth)
    text = _text(tools.get_marks(auth, "toy", "go"))
    assert f"{m.id}: should_match by author" in text and "from author" in text and f"at {m.added}" in text
    assert "archived" not in text and f"frame mark/toy/go/{m.frame_id}" in text
    auth.archive_mark("toy", "go", m.id, True)
    assert f"{m.id}: should_match by author" in _text(tools.get_marks(auth, "toy", "go")) and \
        "archived (left out of verify)" in _text(tools.get_marks(auth, "toy", "go"))
    assert _text(tools.get_marks(auth, "toy", "go", include_archived=False)) == "no marks for go"


def test_the_agent_relabels_archives_takes_back_and_deletes(auth):
    m = _go_mark(auth)
    assert "look_alike" in _text(tools.relabel_mark(auth, "toy", "go", m.id, "look_alike"))
    assert auth.marks("toy", "go")[0].sample.label == "look_alike"
    with pytest.raises(ToolError, match="archived"):
        tools.delete_mark(auth, "toy", "go", m.id)
    tools.archive_mark(auth, "toy", "go", m.id)
    assert auth.marks("toy", "go")[0].sample.archived
    tools.restore_mark(auth, "toy", "go", m.id)
    assert not auth.marks("toy", "go")[0].sample.archived
    tools.archive_mark(auth, "toy", "go", m.id)
    assert "deleted" in _text(tools.delete_mark(auth, "toy", "go", m.id))
    assert auth.marks("toy", "go") == [] and not m.frame_file.exists()
    with pytest.raises(ToolError, match="no mark"):
        tools.archive_mark(auth, "toy", "go", m.id)
    with pytest.raises(ToolError):
        tools.relabel_mark(auth, "toy", "go", m.id, "maybe")


def test_the_agent_keeps_what_the_author_pointed_at(auth):
    _bundle(auth)
    go = BUTTONS["list"]["go0"]
    ref, box = "incident/toy-000001-stuck/1", [go.x, go.y, go.w, go.h]
    hid = auth.handoff(None, "@image1 is recognised wrongly", [], scenario="toy")
    out = tools.add_mark(auth, "toy", "go", ref, box, "look_alike", hid)
    [v] = auth.marks("toy", "go")
    assert (v.sample.source, v.sample.label, list(v.sample.box)) == ("agent", "look_alike", box)
    assert v.sample.via["kind"] == "agent" and v.sample.via["handoff"] == hid
    # the real button marked as a look-alike: the live version finds it, so it is told as wrong
    assert v.sample.id in _text(out) and "gets it wrong" in _text(out) and out[1]["type"] == "image"
    # the author archived it: the agent cannot bring it back by marking the box again
    auth.archive_mark("toy", "go", v.sample.id, True)
    for label in ("look_alike", "should_match"):
        with pytest.raises(ToolError, match="already mark .* archived"):
            tools.add_mark(auth, "toy", "go", ref, box, label)
    assert [m.sample.archived for m in auth.marks("toy", "go")] == [True]


def test_add_mark_refuses_what_it_cannot_keep(auth):
    _bundle(auth)
    go = BUTTONS["list"]["go0"]
    ref, box = "incident/toy-000001-stuck/1", [go.x, go.y, go.w, go.h]
    for args, why in (
        (("nothing_here", ref, box, "look_alike"), "no template"),
        (("go", ref, box, "maybe"), "label"),
        (("go", ref, [0, 0, 99999, 5], "look_alike"), "fit"),
        (("go", "incident/toy-000001-stuck/99", box, "look_alike"), "no longer kept"),
        (("go", "a picture", box, "look_alike"), "frame"),
        (("go", ref, box, "look_alike", 99), "99"),
    ):
        with pytest.raises(ToolError, match=why):
            tools.add_mark(auth, "toy", *args)
    hid = auth.handoff(None, "look", [], scenario="toy")
    auth.withdraw_item(hid)
    with pytest.raises(ToolError, match="withdr"):
        tools.add_mark(auth, "toy", "go", ref, box, "look_alike", hid)
    assert auth.marks("toy", "go") == []


def test_get_marks_shows_an_archived_box_marked_again_back_with_its_new_label(auth):
    m = _go_mark(auth)
    tools.archive_mark(auth, "toy", "go", m.id)
    hid = auth.handoff(None, "look", [Mark(m.origin, m.box, "look_alike", "go")], scenario="toy")
    text = _text(tools.get_marks(auth, "toy", "go"))
    assert f"{m.id}: look_alike by author" in text and f"from handoff {hid}" in text
    assert "archived" not in text and text.count("\n") == 0   # still one mark


def test_the_agents_changes_to_marks_are_told_to_every_panel(auth):
    from playlikeme.daemon.bus import Bus
    bus = Bus()
    sub = bus.subscribe()
    mcp = build_mcp(auth, bus)
    m = _go_mark(auth)
    told = {"type": "marks", "scenario": "toy", "template": "go"}
    x, y, w, h = m.box
    anyio.run(mcp.call_tool, "add_mark", {"scenario": "toy", "template": "go", "frame": m.origin,
                                           "box": [x - 1, y, w, h], "label": "should_match"})
    assert sub.get(timeout=1) == told
    for name in ("relabel_mark", "archive_mark", "restore_mark", "archive_mark", "delete_mark"):
        args = {"scenario": "toy", "template": "go", "mark": m.id}
        anyio.run(mcp.call_tool, name, {**args, "label": "look_alike"} if name == "relabel_mark" else args)
        assert sub.get(timeout=1) == told, name
