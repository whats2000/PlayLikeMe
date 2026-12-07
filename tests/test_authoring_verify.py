# PlayLikeMe - authoring verify tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import cv2
import yaml

from fixtures.toy import BUTTONS, render, toy_doc
from fixtures.workspace import toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.clock import FakeClock
from playlikeme.imageio import write_image
from playlikeme.store.samples import Mark

from test_authoring_drafts import yaml_with

GO0 = BUTTONS["list"]["go0"]
OK = BUTTONS["result"]["ok"]
START = BUTTONS["menu"]["start"]
AGENT = Author("agent", "bot")
BUNDLE = "toy-000001-x"


def _box(r):
    return (r.x, r.y, r.w, r.h)


def _setup(tmp_path, samples=True):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    frames = a.ws.incidents_dir / BUNDLE / "frames"
    write_image(frames / "000003.png", render("list"))
    write_image(frames / "000004.png", render("result"))
    if samples:
        a.mark("toy", Mark(f"incident/{BUNDLE}/3", _box(GO0), "should_match", "go"))
        a.mark("toy", Mark(f"incident/{BUNDLE}/4", _box(OK), "look_alike", "go"))
    return a


def _doc_yaml(edit) -> str:
    doc = toy_doc()
    edit(doc)
    return yaml.safe_dump(doc, sort_keys=False)


def test_verify_passes_good_draft(tmp_path):
    a = _setup(tmp_path)
    r = a.verify("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT))
    assert r.proven and r.samples_checked == 2 * 3 and r.samples_passed == 6 and not r.look_alike_hits
    assert not r.missed and r.why_not == "" and r.since == 1
    assert [(t.field, t.before, t.after) for t in r.thresholds][:1] == [("threshold", 0.9, 0.85)]
    assert r.thresholds[0].where == "states.list.events.pick_row_0.conditions[2]"
    assert r.thresholds[0].template == "go" and r.min_margin["go"] > 0.5
    assert r.frames_checked == 2 and r.frames_identified == 2 and r.changed == []


def test_lowered_threshold_hits_look_alike(tmp_path):
    a = _setup(tmp_path)
    doc = toy_doc()
    for ev in doc["states"]["list"]["events"]:
        ev["conditions"][2]["params"].update(threshold=0.0, min_margin=0.0)
    r = a.verify("toy", a.propose("toy", {"toy.yaml": yaml.safe_dump(doc, sort_keys=False)}, "r", AGENT))
    assert r.look_alike_hits and not r.proven and "look-alikes matched" in r.why_not
    hit = r.look_alike_hits[0]
    assert hit.label == "look_alike" and not hit.passed and hit.template == "go"


def test_swapped_template_misses(tmp_path):
    a = _setup(tmp_path)
    ok, buf = cv2.imencode(".png", render("menu")[START.y:START.y + START.h, START.x:START.x + START.w])
    r = a.verify("toy", a.propose("toy", {"templates/go.png": buf.tobytes()}, "r", AGENT))
    assert r.missed and not r.proven and "should-match samples missed" in r.why_not
    assert r.missed[0].label == "should_match" and not r.missed[0].passed


def test_verify_without_samples_is_not_proven(tmp_path):
    a = _setup(tmp_path, samples=False)
    draft = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT)
    r = a.verify("toy", draft)
    assert not r.proven and "no samples" in r.why_not and r.frames_checked > 0
    assert r.samples_checked == 0


def test_threshold_change_is_cumulative_since_pin(tmp_path):
    a = _setup(tmp_path)
    a.go_live("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT))
    a.pin("toy", 1)
    draft = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT)
    r = a.verify("toy", draft)
    assert r.since == 1
    assert [(t.field, t.before, t.after) for t in r.thresholds][:1] == [("threshold", 0.9, 0.8)]


def test_changed_frames_reported(tmp_path):
    a = _setup(tmp_path)
    draft = a.propose("toy", {"toy.yaml": _doc_yaml(
        lambda d: d["states"]["list"]["events"][1].update(enabled=False))}, "r", AGENT)
    r = a.verify("toy", draft)
    [c] = r.changed
    assert c.frame == f"incident/{BUNDLE}/3"
    assert c.live == ("list", ["pick_row_1"]) and c.draft == ("list", [])


def test_verify_result_is_stored_on_draft(tmp_path):
    a = _setup(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT)
    assert a.draft("toy", ref).verify is None
    r = a.verify("toy", ref)
    d = a.draft("toy", ref)
    assert d.verify["proven"] == r.proven and d.state == "pending"
    assert d.verify["samples_checked"] == r.samples_checked
    assert [p.draft.n for p in a.pending()] == [1]
