# PlayLikeMe - draft change list tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import copy

import cv2
import numpy as np
import pytest

from fixtures.toy import toy_doc, write_toy_scenario
from playlikeme.authoring import changes as ch
from playlikeme.authoring.changes import diff_scenarios
from playlikeme.authoring.verify import _thresholds
from playlikeme.i18n import LANGS, strings, t
from playlikeme.scenario.load import load_scenario
from playlikeme.scenario.schema import Scenario


def _png(v: int) -> bytes:
    img = np.random.default_rng(v).integers(0, 255, (22, 14, 3), dtype=np.uint8)
    ok, buf = cv2.imencode(".png", img)
    return buf.tobytes()


def _scn(tmp_path, name, edit=None, files=None, drop=()):
    doc = toy_doc()
    if edit:
        edit(doc)
    path = write_toy_scenario(tmp_path / name, doc)
    for rel, data in (files or {}).items():
        (path.parent / rel).parent.mkdir(parents=True, exist_ok=True)
        (path.parent / rel).write_bytes(data)
    for rel in drop:
        (path.parent / rel).unlink()
    return load_scenario(path)


def _pair(tmp_path, before=None, after=None, **kw):
    return (_scn(tmp_path, "before", before, **{k[7:]: v for k, v in kw.items() if k.startswith("before_")}),
            _scn(tmp_path, "after", after, **{k[6:]: v for k, v in kw.items() if k.startswith("after_")}))


def _go(doc, **params):
    """The go-button match of the first pick event."""
    doc["states"]["list"]["events"][0]["conditions"][2]["params"].update(params)


def _diff(tmp_path, before=None, after=None, lang="en", **kw):
    b, a = _pair(tmp_path, before, after, **kw)
    return diff_scenarios(b, a, lang)


# -- structure and shape -------------------------------------------------------

def test_identical_trees_have_no_changes(tmp_path):
    assert _diff(tmp_path) == []


def test_threshold_change_is_one_changed_node_with_before_after(tmp_path):
    (c,) = _diff(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85))
    assert (c.n, c.kind, c.scope, c.lane, c.state, c.event) == (1, "changed", "node", "state", "list", "pick_row_0")
    assert c.node == {"list": "conditions", "index": 2, "type": "core.match", "as": "go"}
    assert c.path == "states.list.events.pick_row_0.conditions[2]"
    assert c.fields == [{"name": "threshold", "label": t("node.core.match.param.threshold", "en"),
                         "before": "0.9", "after": "0.85"}]
    assert (c.before, c.after) == ("0.9", "0.85")


def test_node_with_two_params_changed_is_one_change_with_two_fields(tmp_path):
    (c,) = _diff(tmp_path, lambda d: _go(d, threshold=0.9, min_margin=0.1),
                 lambda d: _go(d, threshold=0.8, min_margin=0.2))
    assert [f["name"] for f in c.fields] == ["threshold", "min_margin"]
    assert c.before is None and c.after is None  # only a single field fills the shortcut


def test_new_event_in_a_state(tmp_path):
    def add(d):
        d["states"]["menu"]["events"].append(copy.deepcopy(d["states"]["menu"]["events"][0]) | {"id": "again"})
    (c,) = _diff(tmp_path, None, add)
    assert (c.kind, c.scope, c.lane, c.state, c.event, c.node) == ("new", "event", "state", "menu", "again", None)
    assert c.path == "states.menu.events.again"


def test_removed_event(tmp_path):
    def drop(d):
        del d["states"]["list"]["events"][2]
    (c,) = _diff(tmp_path, None, drop)
    assert (c.kind, c.scope, c.state, c.event) == ("removed", "event", "list", "pick_row_2")


def test_event_priority_reorder_is_one_change(tmp_path):
    def swap(d):
        ev = d["states"]["list"]["events"]
        ev[0], ev[1] = ev[1], ev[0]
    (c,) = _diff(tmp_path, None, swap)
    assert (c.kind, c.scope, c.state, c.event) == ("changed", "event", "list", None)
    assert [f["name"] for f in c.fields] == ["priority"] and c.path == "states.list.events"
    assert c.fields[0]["before"].startswith("pick_row_0") and c.fields[0]["after"].startswith("pick_row_1")


def test_global_event_and_on_unknown_scopes(tmp_path):
    def edit(d):
        d["global_events"][0]["actions"][0]["params"]["jitter_px"] = 4
        d["on_unknown"] = [{"id": "recover", "conditions": [d["global_events"][0]["conditions"][0]],
                            "actions": [d["global_events"][0]["actions"][0]]}]
    a, b = _diff(tmp_path, None, edit)
    assert (a.lane, a.scope, a.kind, a.state, a.event, a.path) == \
        ("global", "node", "changed", None, "close_popup", "global_events.close_popup.actions[0]")
    assert (b.lane, b.scope, b.kind, b.event, b.path) == ("unknown", "event", "new", "recover", "on_unknown.recover")


def test_state_added_and_removed(tmp_path):
    def add(d):
        d["states"]["extra"] = {"identify": [copy.deepcopy(d["states"]["menu"]["identify"][0])]}
    (n,) = _diff(tmp_path, None, add)
    assert (n.kind, n.scope, n.state, n.path, n.lane) == ("new", "state", "extra", "states.extra", "state")
    (r,) = _diff(tmp_path, add, None)
    assert (r.kind, r.scope, r.state) == ("removed", "state", "extra")


def test_identify_node_change_has_scope_state_node(tmp_path):
    def ident(d, v):
        d["states"]["menu"]["identify"][0]["params"]["threshold"] = v
    (c,) = _diff(tmp_path, lambda d: ident(d, 0.9), lambda d: ident(d, 0.8))
    assert (c.scope, c.lane, c.state, c.event, c.path) == ("node", "state", "menu", None, "states.menu.identify[0]")
    assert c.node["list"] == "identify" and c.node["index"] == 0


def test_inserted_condition_does_not_shift_the_following_ones(tmp_path):
    def insert(d):
        d["states"]["list"]["events"][0]["conditions"].insert(0, copy.deepcopy(d["states"]["menu"]["identify"][0]))
    (c,) = _diff(tmp_path, None, insert)
    assert (c.kind, c.scope, c.node["list"], c.node["index"], c.event) == ("new", "node", "conditions", 0, "pick_row_0")


def test_value_moved_to_default_is_still_reported(tmp_path):
    (c,) = _diff(tmp_path, lambda d: d.update(limits={"unknown_grace_ms": 8000}), None)
    assert (c.scope, c.kind, c.path, c.before, c.after) == ("scenario", "changed", "limits.unknown_grace_ms", "8000", "3000")


def test_scenario_wide_settings_are_one_change_per_leaf(tmp_path):
    def edit(d):
        d["limits"] = {"unknown_grace_ms": 60000}
        d["settings"] = {"humanize": {"jitter_px": 5}}
    cs = _diff(tmp_path, None, edit)
    assert [(c.scope, c.path, c.before, c.after) for c in cs] == [
        ("scenario", "limits.unknown_grace_ms", "3000", "60000"),
        ("scenario", "settings.humanize.jitter_px", "3", "5")]
    assert all(c.lane is None and c.state is None and c.event is None for c in cs)


def test_counters_flags_collections_are_keyed_by_name(tmp_path):
    def before(d):
        d.update(counters=[{"name": "tries", "default": 1}], flags=[{"name": "seen"}])

    def after(d):
        d.update(counters=[{"name": "tries", "default": 2}, {"name": "extra"}], collections=[{"name": "bag"}])
    cs = _diff(tmp_path, before, after)
    got = {(c.path, c.kind) for c in cs}
    assert got == {("counters.tries", "changed"), ("counters.extra", "new"), ("collections.bag", "new"), ("flags.seen", "removed")}
    tries = next(c for c in cs if c.path == "counters.tries")
    assert (tries.before, tries.after) == ("1", "2")


def test_changes_follow_file_order_scenario_last(tmp_path):
    def edit(d):
        d["limits"] = {"unknown_grace_ms": 60000}
        d["global_events"][0]["actions"][0]["params"]["jitter_px"] = 4
        _go(d, threshold=0.7)
    cs = _diff(tmp_path, None, edit)
    assert [c.n for c in cs] == [1, 2, 3]
    assert [c.scope for c in cs] == ["node", "node", "scenario"]
    assert cs[0].lane == "state" and cs[1].lane == "global"


def test_where_paths_match_verify_naming(tmp_path):
    b, a = _pair(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85))
    (c,) = diff_scenarios(b, a, "en")
    assert c.path == _thresholds(b, a)[0].where


def test_raw_lines_are_minus_plus_of_the_owner(tmp_path):
    (c,) = _diff(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85))
    assert c.raw["path"] == c.path and c.raw["truncated"] is False
    lines = [[m, x.strip()] for m, x in c.raw["lines"]]
    assert ["-", "threshold: 0.9"] in lines and ["+", "threshold: 0.85"] in lines
    assert all(m in (" ", "-", "+") for m, _ in c.raw["lines"])


def test_long_raw_snippet_is_truncated_and_flagged(tmp_path):
    def add(d):
        click = d["global_events"][0]["actions"][0]
        d["states"]["menu"]["events"].append({"id": "long", "conditions": [d["global_events"][0]["conditions"][0]],
                                              "actions": [copy.deepcopy(click) for _ in range(40)]})
    (c,) = _diff(tmp_path, None, add)
    assert c.raw["truncated"] is True and len(c.raw["lines"]) == ch.RAW_MAX_LINES


def test_to_json_is_plain_data(tmp_path):
    import json
    (c,) = _diff(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85))
    j = json.loads(json.dumps(c.to_json()))
    assert j["n"] == 1 and j["summary"]["key"] == "change.node.changed" and j["hits"] is None
    assert set(j) >= {"n", "kind", "scope", "lane", "state", "event", "node", "path", "fields", "before", "after",
                      "summary", "raw", "files", "hits"}


# -- summaries and languages -----------------------------------------------------

def test_summary_text_in_all_four_languages(tmp_path):
    b, a = _pair(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85))
    texts = {lang: diff_scenarios(b, a, lang)[0].summary["text"] for lang in LANGS}
    assert len(set(texts.values())) == 4 and all("0.85" in x and "0.9" in x for x in texts.values())
    assert all("change." not in x for x in texts.values())


def test_every_change_key_exists_in_every_locale():
    assert ch.CHANGE_KEYS
    for lang in LANGS:
        missing = [k for k in ch.CHANGE_KEYS if k not in strings(lang)]
        assert not missing, (lang, missing)


def test_unknown_language_is_refused(tmp_path):
    b, a = _pair(tmp_path)
    with pytest.raises(ValueError, match="unsupported language"):
        diff_scenarios(b, a, "xx")


def test_param_label_comes_from_the_node_locale_keys(tmp_path):
    b, a = _pair(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85))
    for lang in LANGS:
        (c,) = diff_scenarios(b, a, lang)
        assert c.fields[0]["label"] == t("node.core.match.param.threshold", lang)


def test_threshold_up_says_stricter_down_says_looser(tmp_path):
    up = _diff(tmp_path, lambda d: _go(d, threshold=0.8), lambda d: _go(d, threshold=0.9))[0]
    down = _diff(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.8))[0]
    assert up.summary["consequence"] == "stricter" and down.summary["consequence"] == "looser"
    assert t("change.consequence.stricter", "en") in up.summary["text"]
    assert t("change.consequence.looser", "en") in down.summary["text"]


def test_no_consequence_sentence_for_other_params(tmp_path):
    (c,) = _diff(tmp_path, lambda d: _go(d, region={"x": 1, "y": 1, "w": 9, "h": 9}),
                 lambda d: _go(d, region={"x": 2, "y": 1, "w": 9, "h": 9}))
    assert c.summary["consequence"] is None
    assert "change.consequence" not in c.summary["text"] and t("change.consequence.stricter", "en") not in c.summary["text"]


def _setting_paths(model, prefix=""):
    from pydantic import BaseModel
    for name, f in model.model_fields.items():
        path = f"{prefix}{name}"
        ann = f.annotation
        if isinstance(ann, type) and issubclass(ann, BaseModel):
            yield from _setting_paths(ann, path + ".")
        elif not prefix and name in ("states", "global_events", "on_unknown"):
            continue
        else:
            yield path


def test_every_scenario_field_has_a_setting_label():
    paths = list(_setting_paths(Scenario))
    assert "limits.unknown_grace_ms" in paths and "settings.humanize.jitter_px" in paths and "settings.samples.keep" in paths
    assert set(paths) == set(ch.setting_paths())
    for lang in LANGS:
        missing = [p for p in paths if f"setting.{p}" not in strings(lang)]
        assert not missing, (lang, missing)


# -- template files ------------------------------------------------------------------

def test_added_template_variant_is_a_new_template_change(tmp_path):
    cs = _diff(tmp_path, None, None, after_files={"templates/go.v2.png": _png(10)})
    (c,) = cs
    assert (c.scope, c.kind, c.path) == ("template", "new", "templates/go.v2.png")
    assert c.files == [{"path": "templates/go.v2.png", "kind": "new"}] and c.glyph is False


def test_recut_file_is_changed(tmp_path):
    (c,) = _diff(tmp_path, None, None, after_files={"templates/go.png": _png(200)})
    assert (c.scope, c.kind, c.path) == ("template", "changed", "templates/go.png")


def test_removed_file(tmp_path):
    (c,) = _diff(tmp_path, None, None, before_files={"templates/go.v2.png": _png(10)})
    assert (c.scope, c.kind) == ("template", "removed") and c.files[0]["kind"] == "removed"


def test_node_using_a_changed_template_lists_the_file(tmp_path):
    node, tpl = _diff(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85),
                      after_files={"templates/go.png": _png(200)})
    assert node.files == [{"path": "templates/go.png", "kind": "changed"}]
    # the template change names the nodes that use it, so the panel can mark them
    paths = {u["path"] for u in tpl.uses}
    assert "states.list.events.pick_row_0.conditions[2]" in paths and len(paths) == 3
    assert all(u["node"]["type"] == "core.match" for u in tpl.uses)


def test_unrelated_file_listed_under_template_scope(tmp_path):
    (c,) = _diff(tmp_path, None, None, after_files={"templates/notes/readme.png": _png(1)})
    assert c.scope == "template" and c.uses == [] and c.glyph is True


def test_glyph_folder_file_is_flagged(tmp_path):
    (c,) = _diff(tmp_path, None, None, after_files={"templates/digits/0.png": _png(77)})
    assert (c.scope, c.kind, c.glyph) == ("template", "changed", True)
    assert {u["node"]["type"] for u in c.uses} == {"core.read_glyphs"}


# -- which kept frames decide differently ---------------------------------------------------

import json  # noqa: E402

from fixtures.workspace import toy_workspace  # noqa: E402
from playlikeme.authoring import Authoring  # noqa: E402
from playlikeme.authoring.drafts import Author  # noqa: E402
from playlikeme.clock import FakeClock  # noqa: E402
from playlikeme.store.git import StoreError  # noqa: E402
from test_authoring_drafts import yaml_with  # noqa: E402

AGENT = Author("agent", "bot")


def _run_log(a, run, lines):
    d = a.ws.runs_dir / run
    d.mkdir(parents=True, exist_ok=True)
    (d / "log.jsonl").write_text("".join(json.dumps(x) + "\n" for x in lines), encoding="utf-8")


def _verify(*changed, checked=10, identified=9):
    return {"frames_checked": checked, "frames_identified": identified, "proven": False, "why_not": "x",
            "changed": [{"frame": f, "live": [ls, lf], "draft": [ds, df]} for f, ls, lf, ds, df in changed]}


def _attributed(tmp_path, before, after, verify, run_lines=()):
    a = Authoring(toy_workspace(tmp_path / "ws"), FakeClock())
    if run_lines:
        _run_log(a, "toy-0001", run_lines)
    b, af = _pair(tmp_path, before, after)
    cs = diff_scenarios(b, af, "en")
    unattributed = ch.attribute(cs, verify, a, "toy")
    return cs, unattributed


def test_changed_frame_is_attributed_to_the_event_whose_id_differs(tmp_path):
    v = _verify(("run/toy-0001/ab12", "list", [], "list", ["pick_row_0"]))
    cs, un = _attributed(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85), v,
                         [{"seq": 12, "frame": "ab12"}])
    assert cs[0].hits == [{"frame": "run/toy-0001/ab12", "run": "toy-0001", "seq": 12}] and un == []


def test_state_change_is_attributed_to_the_identify_change(tmp_path):
    def ident(d, x):
        d["states"]["menu"]["identify"][0]["params"]["threshold"] = x
    v = _verify(("run/toy-0001/c1", "menu", [], None, []))
    cs, un = _attributed(tmp_path, lambda d: ident(d, 0.9), lambda d: ident(d, 0.99), v, [{"seq": 3, "frame": "c1"}])
    assert [h["seq"] for h in cs[0].hits] == [3] and un == []


def test_unexplained_frame_goes_to_unattributed(tmp_path):
    v = _verify(("run/toy-0001/zz", "list", [], "list", ["pick_row_2"]))
    cs, un = _attributed(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85), v,
                         [{"seq": 4, "frame": "zz"}])
    assert cs[0].hits == [] and un == [{"frame": "run/toy-0001/zz", "run": "toy-0001", "seq": 4}]


def test_run_frame_resolves_to_run_and_seq(tmp_path):
    v = _verify(("run/toy-0001/f2", "list", [], "list", ["pick_row_0"]), ("run/toy-0001/f9", "list", ["pick_row_0"], "list", []))
    cs, _ = _attributed(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85), v,
                        [{"seq": 2, "frame": "f2"}, {"seq": 9, "frame": "f9"}, {"seq": 10, "frame": None}])
    assert [(h["run"], h["seq"]) for h in cs[0].hits] == [("toy-0001", 2), ("toy-0001", 9)]


def test_incident_frame_has_no_seq_jump(tmp_path):
    v = _verify(("incident/toy-000001-x/4", "list", [], "list", ["pick_row_0"]))
    cs, _ = _attributed(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85), v)
    assert cs[0].hits == [{"frame": "incident/toy-000001-x/4", "incident": "toy-000001-x", "seq": 4}]
    assert "run" not in cs[0].hits[0]


def test_never_verified_draft_has_null_hits(tmp_path):
    cs, un = _attributed(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85), None)
    assert cs[0].hits is None and un == []


def test_verified_without_difference_has_empty_hits(tmp_path):
    cs, un = _attributed(tmp_path, lambda d: _go(d, threshold=0.9), lambda d: _go(d, threshold=0.85), _verify())
    assert cs[0].hits == [] and un == []


# -- the document the panel reads -------------------------------------------------------------

def _auth(tmp_path):
    return Authoring(toy_workspace(tmp_path), FakeClock())


def test_draft_changes_compares_against_live_not_base(tmp_path):
    a = _auth(tmp_path)
    a.go_live("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.85)}, "first", AGENT))
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "second\nbecause it misses", AGENT)
    doc = a.draft_changes("toy", ref, "en")
    assert doc["draft"] == 2 and doc["ref"] == "draft/2" and doc["author"] == {"kind": "agent", "name": "bot"}
    assert (doc["title"], doc["why"]) == ("second", "because it misses")
    assert doc["against"] == {"ref": "live", "version": 2} and doc["base_version"] == 2 and doc["stale"] is False
    assert [(c["before"], c["after"]) for c in doc["changes"]] == [("0.85", "0.8")] * 3
    assert doc["places"] == ["list"] and doc["verify"] is None and doc["unattributed"] == []


def test_title_without_a_second_line_has_no_why(tmp_path):
    a = _auth(tmp_path)
    doc = a.draft_changes("toy", a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "one line", AGENT), "en")
    assert (doc["title"], doc["why"]) == ("one line", None)


def test_stale_draft_flags_stale_and_shows_reversal(tmp_path):
    a = _auth(tmp_path)
    old = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "old", AGENT)
    newer = toy_doc()
    newer["limits"] = {"unknown_grace_ms": 60000}
    import yaml
    a.go_live("toy", a.propose("toy", {"toy.yaml": yaml.safe_dump(newer, sort_keys=False)}, "newer", AGENT))
    doc = a.draft_changes("toy", old, "en")
    assert doc["stale"] is True and doc["base_version"] == 1 and doc["against"]["version"] == 2
    assert ("limits.unknown_grace_ms", "60000", "3000") in [(c["path"], c["before"], c["after"]) for c in doc["changes"]]
    assert doc["places"] == ["list", "scenario"]


def test_changes_are_cached_per_commit_pair(tmp_path, monkeypatch):
    a = _auth(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT)
    calls = []
    real = a.load
    monkeypatch.setattr(a, "load", lambda *x: calls.append(x) or real(*x))
    first = a.draft_changes("toy", ref, "en")
    n = len(calls)
    assert n >= 1 and a.draft_changes("toy", ref, "en") == first and len(calls) == n
    a.draft_changes("toy", ref, "ja")
    assert len(calls) > n  # another language is another entry


def test_verified_draft_carries_hits(tmp_path):
    a = _auth(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT)
    a.verify("toy", ref)
    doc = a.draft_changes("toy", ref, "en")
    assert doc["verify"]["checked"] == 0 and doc["verify"]["changed"] == 0 and doc["verify"]["proven"] is False
    assert all(c["hits"] == [] for c in doc["changes"])


def test_unknown_draft_is_a_store_error(tmp_path):
    with pytest.raises(StoreError):
        _auth(tmp_path).draft_changes("toy", "draft/9", "en")


def test_restore_rejected_draft(tmp_path):
    a = _auth(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT)
    a.reject("toy", ref, "")
    assert a.draft("toy", ref).state == "rejected"
    a.restore("toy", ref)
    assert a.draft("toy", ref).state == "pending" and a.draft("toy", ref).reject is None


def test_restore_superseded_draft_after_rollback(tmp_path):
    a = _auth(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT)
    a.go_live("toy", ref)
    a.go_live("toy", "v1")
    assert a.draft("toy", ref).state == "superseded"
    a.restore("toy", ref)
    assert a.draft("toy", ref).state == "pending"


def test_restore_refuses_pending_live_and_going_live(tmp_path):
    a = _auth(tmp_path)
    ref = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "r", AGENT)
    with pytest.raises(StoreError, match="pending"):
        a.restore("toy", ref)
    a.go_live("toy", ref)
    with pytest.raises(StoreError, match="live"):
        a.restore("toy", ref)
    other = a.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.7)}, "o", AGENT)
    from playlikeme.authoring.live import _Pending
    a._set_draft_state("toy", 2, "going_live")
    a._runtime("toy").pending = _Pending(3, 2, None)
    with pytest.raises(StoreError, match="going_live"):
        a.restore("toy", other)
