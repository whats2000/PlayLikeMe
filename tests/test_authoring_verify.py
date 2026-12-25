# PlayLikeMe - authoring verify tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import cv2
import yaml

from fixtures.toy import BUTTONS, render, toy_doc
from fixtures.workspace import incident_folder, toy_workspace
from playlikeme.authoring import Authoring
from playlikeme.authoring.drafts import Author
from playlikeme.clock import FakeClock
from playlikeme.imageio import write_image
from playlikeme.store.marks import Mark

from test_authoring_drafts import yaml_with

GO0 = BUTTONS["list"]["go0"]
OK = BUTTONS["result"]["ok"]
START = BUTTONS["menu"]["start"]
AGENT = Author("agent", "bot")
BUNDLE = "toy-000001-x"


def _box(r):
    return (r.x, r.y, r.w, r.h)


def _incident_json(a, bundle, scenario):
    import json
    d = incident_folder(a.ws, bundle)
    (d / "incident.json").write_text(json.dumps({"scenario_id": scenario}), encoding="utf-8")


def _setup(tmp_path, samples=True, look_alike=True):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    frames = incident_folder(a.ws, BUNDLE) / "frames"
    _incident_json(a, BUNDLE, "toy")
    write_image(frames / "000003.png", render("list"))
    write_image(frames / "000004.png", render("result"))
    if samples:
        a.mark("toy", Mark(f"incident/{BUNDLE}/3", _box(GO0), "should_match", "go"))
        if look_alike:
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


OK_WHERE = "states.result.events.ok.conditions[0]"


def _ok_match(doc):
    return doc["states"]["result"]["events"][0]["conditions"][0]["params"]


def test_changed_ref_without_samples_is_not_proven(tmp_path):
    a = _setup(tmp_path)  # samples exist for go only; an unchanged template's samples must not rescue ok
    r = a.verify("toy", a.propose("toy", {"toy.yaml": _doc_yaml(
        lambda d: _ok_match(d).update(threshold=0.0, min_margin=0.0))}, "r", AGENT))
    assert not r.proven and r.samples_checked > 0 and not r.missed and not r.look_alike_hits
    assert f"no samples for ok ({OK_WHERE})" in r.why_not


def test_changed_ref_with_only_should_match_samples_is_not_proven(tmp_path):
    a = _setup(tmp_path, look_alike=False)
    r = a.verify("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT))
    assert not r.proven and "no look-alikes for go (states.list.events.pick_row_0.conditions[2])" in r.why_not


def test_changed_skipped_ref_is_not_proven(tmp_path):
    a = _setup(tmp_path)

    def edit(d):
        conds = d["states"]["result"]["events"][0]["conditions"]
        conds[0]["params"]["threshold"] = 0.5
        conds[0]["params"]["source"] = "result.pp"
        conds.insert(0, {"node": "core.preprocess", "as": "pp", "params": {"ops": [{"op": "grayscale"}]}})
    r = a.verify("toy", a.propose("toy", {"toy.yaml": _doc_yaml(edit)}, "r", AGENT))
    assert r.skipped and not r.proven
    assert f"changed ref cannot be checked alone: {r.skipped[0]}" in r.why_not


def test_renamed_ref_shows_as_added_and_is_not_proven(tmp_path):
    a = _setup(tmp_path)

    def edit(d):
        d["states"]["result"]["events"][0]["id"] = "ok2"
        _ok_match(d)["threshold"] = 0.5
    r = a.verify("toy", a.propose("toy", {"toy.yaml": _doc_yaml(edit)}, "r", AGENT))
    new = [t for t in r.thresholds if t.where == "states.result.events.ok2.conditions[0]"
           and t.field == "threshold"]
    gone = [t for t in r.thresholds if t.where == OK_WHERE and t.field == "threshold"]
    assert [(t.before, t.after) for t in new] == [(None, 0.5)]
    assert [(t.before, t.after) for t in gone] == [(0.9, None)]
    assert not r.proven and "no samples for ok (states.result.events.ok2.conditions[0])" in r.why_not


def test_no_samples_why_not_names_the_templates(tmp_path):
    a = _setup(tmp_path, samples=False)
    r = a.verify("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT))
    assert "no samples for the templates this draft uses:" in r.why_not
    assert "go" in r.why_not.split(":")[1] and "ok" in r.why_not.split(":")[1]


def test_draft_that_crashes_on_a_frame_is_reported(tmp_path, monkeypatch):
    from playlikeme.authoring import verify as v
    a = _setup(tmp_path)
    draft = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT)
    live_version = a.load("toy", "live").version

    class Crashing(v.Runner):
        def step(self):
            if self.loaded.version != live_version:
                raise RuntimeError("boom")
            return super().step()
    monkeypatch.setattr(v, "Runner", Crashing)
    r = a.verify("toy", draft)
    assert r.frames_identified == 0 and len(r.changed) == 2
    assert all(c.draft == ("<error: RuntimeError>", []) and c.live[0] in ("list", "result")
               for c in r.changed)


def _png(img) -> bytes:
    ok, buf = cv2.imencode(".png", img)
    return buf.tobytes()


GO0_WHERE = "states.list.events.pick_row_0.conditions[2]"


def test_added_template_variant_counts_as_a_change(tmp_path):
    a = _setup(tmp_path, look_alike=False)
    crop = render("result")[OK.y:OK.y + OK.h, OK.x:OK.x + OK.w]  # the look-alike, cut as a variant
    r = a.verify("toy", a.propose("toy", {"templates/go.v2.png": _png(crop)}, "r", AGENT))
    assert not r.proven and f"no look-alikes for go ({GO0_WHERE})" in r.why_not


def test_replaced_template_image_counts_as_a_change(tmp_path):
    a = _setup(tmp_path, look_alike=False)
    crop = render("result")[OK.y:OK.y + OK.h, OK.x:OK.x + OK.w]
    r = a.verify("toy", a.propose("toy", {"templates/go.png": _png(crop)}, "r", AGENT))
    assert not r.proven and f"no look-alikes for go ({GO0_WHERE})" in r.why_not


def test_good_recut_with_look_alike_samples_stays_proven(tmp_path):
    a = _setup(tmp_path)
    crop = render("list")[BUTTONS["list"]["go1"].y:BUTTONS["list"]["go1"].y + GO0.h,
                          BUTTONS["list"]["go1"].x:BUTTONS["list"]["go1"].x + GO0.w]
    r = a.verify("toy", a.propose("toy", {"templates/go.v2.png": _png(crop)}, "r", AGENT))
    assert r.proven and r.why_not == "" and not r.look_alike_hits and not r.missed


# -- final review fixes -------------------------------------------------------

def test_change_outside_match_params_is_not_proven(tmp_path):
    a = _setup(tmp_path)

    def edit(d):
        for ev in d["states"]["list"]["events"]:
            ev["conditions"][1]["params"]["right"] = 99999
    r = a.verify("toy", a.propose("toy", {"toy.yaml": _doc_yaml(edit)}, "r", AGENT))
    assert not r.proven and "changes verify cannot check:" in r.why_not
    assert "states.list.events.pick_row_0.conditions[1].params.right" in r.why_not


def test_removed_match_ref_is_not_proven_and_named(tmp_path):
    a = _setup(tmp_path)
    r = a.verify("toy", a.propose("toy", {"toy.yaml": _doc_yaml(lambda d: d.update(global_events=[]))},
                                  "r", AGENT))
    assert not r.proven and "changes verify cannot check:" in r.why_not
    assert "removed global_events.close_popup.conditions[0]" in r.why_not


def test_glyph_file_change_is_not_proven(tmp_path):
    from fixtures.toy import ROW_BG, digit_exemplar
    a = _setup(tmp_path)
    img = digit_exemplar("5", 2, bg=ROW_BG)
    img[0:2, 0:2] = 255
    r = a.verify("toy", a.propose("toy", {"templates/digits/5.png": _png(img)}, "r", AGENT))
    assert not r.proven and "changes verify cannot check: templates/digits/5.png" in r.why_not


def test_frames_of_a_scenario_sharing_the_prefix_are_not_replayed(tmp_path):
    a = _setup(tmp_path)
    other = "toy-2-000001-y"
    _incident_json(a, other, "toy-2")
    write_image(incident_folder(a.ws, other) / "frames" / "000001.png", render("menu"))
    r = a.verify("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT))
    assert r.frames_checked == 2 and r.proven


def test_added_condition_can_be_proven(tmp_path):
    import copy
    for at in (None, 0):
        a = _setup(tmp_path / str(at))

        def edit(d):
            for ev in d["states"]["list"]["events"]:
                extra = {**copy.deepcopy(ev["conditions"][2]), "as": "go2"}
                ev["conditions"].insert(len(ev["conditions"]) if at is None else at, extra)
        r = a.verify("toy", a.propose("toy", {"toy.yaml": _doc_yaml(edit)}, "r", AGENT))
        assert r.proven is True, (at, r.why_not)
        assert "removed" not in r.why_not


def _count_go(d, k=1, before=0):
    """Wrap the go match in `count_true(checks: k go matches) as n` + `compare result.n >= 1`,
    with `before` extra plain conditions inserted ahead of it."""
    import copy
    for ev in d["states"]["list"]["events"]:
        m = ev["conditions"][2]
        chk = {"node": "core.match", "params": copy.deepcopy(m["params"])}
        ev["conditions"].insert(2, {"node": "core.count_true", "as": "n",
                                    "params": {"checks": [copy.deepcopy(chk) for _ in range(k)]}})
        ev["conditions"].insert(3, {"node": "core.compare", "params": {"left": "result.n", "op": ">=", "right": 1}})
        for _ in range(before):
            ev["conditions"].insert(0, {"node": "core.compare", "params": {"left": 1, "op": ">=", "right": 0}})


def test_added_match_inside_a_counting_node_is_not_proven(tmp_path):
    a = _setup(tmp_path)
    a.go_live("toy", a.propose("toy", {"toy.yaml": _doc_yaml(_count_go)}, "r", AGENT))
    r = a.verify("toy", a.propose("toy", {"toy.yaml": _doc_yaml(lambda d: _count_go(d, 2))}, "r", AGENT),
                 since=2)
    assert not r.proven and "changes verify cannot check:" in r.why_not
    assert "states.list.events.pick_row_0.conditions[2].params.checks" in r.why_not


def test_template_swap_in_place_is_not_a_removal(tmp_path):
    a = _setup(tmp_path)

    def swap(d):
        for ev in d["states"]["list"]["events"]:
            ev["conditions"][2]["params"]["template"] = "close"
    r = a.verify("toy", a.propose("toy", {"toy.yaml": _doc_yaml(swap)}, "r", AGENT))
    assert not r.proven and "removed" not in r.why_not
    assert "no samples for the templates this draft uses: close" in r.why_not


def test_inserting_before_a_counting_node_is_not_a_removal(tmp_path):
    a = _setup(tmp_path)
    a.go_live("toy", a.propose("toy", {"toy.yaml": _doc_yaml(_count_go)}, "r", AGENT))
    r = a.verify("toy", a.propose("toy", {"toy.yaml": _doc_yaml(lambda d: _count_go(d, before=1))},
                                  "r", AGENT), since=2)
    assert "removed" not in r.why_not


def test_archived_marks_are_not_checked(tmp_path):
    a = _setup(tmp_path)
    [_, alike] = [v.sample for v in a.marks("toy", "go")]
    a.archive_mark("toy", "go", alike.id, True)
    r = a.verify("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "r", AGENT))
    assert r.samples_checked == 1 * 3 and r.samples_passed == 3   # only the should-match one, on each go node
    a.archive_mark("toy", "go", alike.id, False)
    r = a.verify("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.84)}, "r", AGENT))
    assert r.samples_checked == 2 * 3
