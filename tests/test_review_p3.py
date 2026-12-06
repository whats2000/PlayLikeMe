# PlayLikeMe - regression tests for the perception-patterns review findings
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import random

import cv2
import numpy as np
import pytest

from conftest import DictValues
from fixtures import nodes
from fixtures.toy_list import Card, ListBackend, list_doc, write_list_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.frame import Frame
from playlikeme.geometry import Rect
from playlikeme.imageio import read_image, write_image
from playlikeme.nodes.items import Item
from playlikeme.nodes.protocol import Evidence, NodeContext, Result, Verdict
from playlikeme.nodes.regions import Anchored
from playlikeme.nodes.registry import resolve
from playlikeme.scenario.load import ScenarioError, load_scenario
from test_regions import make_scene, scene_image

assert nodes.Value  # registers local.test_* nodes


@pytest.fixture
def scene(tmp_path):
    return make_scene(tmp_path)


# --- C1: near_last -----------------------------------------------------------

def test_near_last_respects_unknown_anchor(scene):
    memory = {}
    scene("core.match", scene_image(), memory=memory, template="title", near_last=40)
    r = scene("core.match", scene_image(), {"t": Result(Verdict.UNKNOWN)}, memory=memory, template="title",
              near_last=40, region={"anchor": "result.t", "box": [0, 0, 300, 200]})
    assert r.verdict is Verdict.UNKNOWN


def test_near_last_window_stays_inside_region(scene):
    memory = {}
    right = Rect(180, 0, 460, 360)
    scene("core.match", scene_image(), memory=memory, template="title", near_last=40, region=right)
    r = scene("core.match", scene_image(dx=-30), memory=memory, template="title", near_last=40, region=right)
    assert r.verdict is Verdict.UNKNOWN          # moved out of the region: not found in it


def test_absent_does_not_seed_memory(scene):
    memory = {}
    blank = np.random.default_rng(1).integers(70, 110, (360, 640, 3), dtype=np.uint8)
    assert scene("core.match", blank, memory=memory, template="title", near_last=40,
                 expect="absent").verdict is Verdict.TRUE
    assert "last" not in memory
    r = scene("core.match", scene_image(dx=200), memory=memory, template="title", near_last=40, expect="absent")
    assert r.verdict is Verdict.FALSE


def test_near_last_refused_inside_fields(tmp_path):
    doc = list_doc()
    fields = doc["states"]["list"]["events"][0]["conditions"][2]["params"]["fields"]
    fields["button"]["params"]["near_last"] = 10
    with pytest.raises(ScenarioError, match="near_last is not allowed inside core.each"):
        load_scenario(write_list_scenario(tmp_path, doc))


# --- C2: a perception FALSE continues only when a later condition reads it ---

def fixed(kind, verdict, tag, as_=None):
    ref = {"node": f"local.test_{kind}", "params": {"verdict": verdict, "tag": tag}}
    if as_:
        ref["as"] = as_
    return ref


def processor(tmp_path, conditions):
    import yaml
    from playlikeme.engine.processor import EventProcessor
    from playlikeme.engine.trace import Trace
    from playlikeme.engine.values import Values
    doc = {"schema_version": 1, "id": "t", "name": "t", "viewport": [10, 10],
           "states": {"s": {"identify": [{"node": "local.test_screen"}],
                            "events": [{"id": "e", "conditions": conditions}]}}}
    path = tmp_path / "t.yaml"
    path.write_text(yaml.safe_dump(doc), encoding="utf-8")
    loaded = load_scenario(path)
    p = EventProcessor(loaded, Values([]), FakeClock(), random.Random(0), Trace())
    return p, loaded.scenario.states["s"].events


FRAME = Frame(np.zeros((10, 10, 3), np.uint8), 0, 0)


def test_unread_perception_false_still_stops(tmp_path):
    nodes.CALLS.clear()
    p, events = processor(tmp_path, [fixed("value", "false", "a"), fixed("fixed", "true", "b")])
    assert p.select(events, FRAME) == []


def test_perception_false_read_by_a_later_condition_continues(tmp_path):
    p, events = processor(tmp_path, [fixed("value", "false", "a", as_="x"),
                                     {"node": "core.verdict_is", "params": {"result": "result.x", "verdict": "false"}}])
    assert [f.event_id for f in p.select(events, FRAME)] == ["e"]


def test_all_busy_grid_never_fires(tmp_path):
    loaded = load_scenario(write_list_scenario(tmp_path))
    clock = FakeClock()
    backend = ListBackend(clock, cards=[Card(160 - i, busy=True) for i in range(8)])
    backend.screen = "grid"
    reports = Runner(loaded, backend, clock, mode=Mode.LIVE).run(4)
    assert all(not r.fired and not r.refused for r in reports)


# --- C3: an empty list is not "no item qualifies" ----------------------------

def items_result(*items):
    return Result(Verdict.TRUE, value=tuple(items), confidence=1.0)


def pick(results, **params):
    cls = resolve("core.pick", 1)
    ctx = NodeContext(cls.spec, None, None, DictValues(), results)
    return cls().run(ctx, cls.spec.params(items="result.l", **params))


def test_pick_empty_list_is_unknown():
    assert pick({"l": items_result()}).verdict is Verdict.UNKNOWN
    assert pick({"l": items_result()}, min_items=0).verdict is Verdict.FALSE


def test_drifted_template_never_refreshes(tmp_path):
    path = write_list_scenario(tmp_path)
    header = tmp_path / "templates" / "row_header.png"
    write_image(header, cv2.dilate(read_image(header), np.ones((2, 2), np.uint8)))  # one pixel bolder
    clock = FakeClock()
    backend = ListBackend(clock)
    Runner(load_scenario(path), backend, clock, mode=Mode.LIVE).run(8)
    assert backend.refreshes == 0


# --- C4: evidence regions are always resolved --------------------------------

def test_incident_tolerates_any_region(tmp_path):
    from playlikeme.engine.incident import IncidentKind, Pause, write_incident
    from playlikeme.engine.runner import Mode as M
    loaded = load_scenario(write_list_scenario(tmp_path / "s"))
    out = write_incident(tmp_path / "inc", scenario=loaded, pause=Pause(IncidentKind.STUCK, "pause.stuck",
                         {"event": "e", "count": 5}), mode=M.LIVE, state="list", expected=None,
                         frames=[FRAME], trace=[], values={},
                         evidence=[Evidence("x", Anchored(anchor="item", box=(0, 0, 1, 1)), None, "n")])
    assert (out / "evidence.json").is_file()


def test_item_anchored_unknown_evidence_is_resolved(list_world):
    item = Item(Rect(40, 66, 200, 16), 1.0)
    r = list_world.run("core.read_glyphs", item=item, glyphs="digits",
                       region={"anchor": "item", "box": [400, 0, 410, 10]})
    assert r.verdict is Verdict.UNKNOWN
    assert all(e.region is None or isinstance(e.region, Rect) for e in r.evidence)


# --- I1: the guard counts items whose rules could not be read ----------------

def card(bonus, busy):
    return Item(Rect(0, 0, 10, 10), 1.0, {"bonus": Result(Verdict.TRUE, value=str(bonus)), "busy": busy})


def test_guard_refuses_when_a_better_item_has_an_unread_rule():
    unread = Result(Verdict.UNKNOWN)
    free = Result(Verdict.TRUE, value=0.0)
    r = pick({"l": items_result(card(160, unread), card(120, free))}, rank_by="bonus",
             refuse_when_unknown_below=160, where=[{"field": "busy", "op": "<", "value": 0.25}])
    assert r.verdict is Verdict.UNKNOWN


# --- I2: blank crops are not appearances -------------------------------------

def test_collect_skips_flat_crops(list_world):
    flat = Result(Verdict.TRUE, evidence=[Evidence("core.crop", None, None, "crop", np.full((20, 40, 3), 60, np.uint8))])
    flat2 = Result(Verdict.TRUE, evidence=[Evidence("core.crop", None, None, "crop", np.full((20, 40, 3), 200, np.uint8))])
    read = items_result(Item(Rect(0, 0, 1, 1), 1.0, {"name": flat}), Item(Rect(0, 5, 1, 1), 1.0, {"name": flat2}))
    list_world.run("core.collect", {"read": read}, name="rows", items="result.read", dedupe_by="name")
    assert list_world.values.collection("rows") == []


# --- I3: loader checks --------------------------------------------------------

def base_doc():
    return list_doc()


def load_doc(tmp_path, doc):
    return load_scenario(write_list_scenario(tmp_path, doc))


def test_item_anchor_in_top_level_count_true_refused(tmp_path):
    doc = base_doc()
    doc["states"]["list"]["identify"].append({"node": "core.count_true", "params": {"checks": [
        {"node": "core.match", "params": {"template": "title", "region": {"anchor": "item", "box": [0, 0, 9, 9]}}}]}})
    with pytest.raises(ScenarioError, match="anchor item is only allowed inside core.each"):
        load_doc(tmp_path, doc)


def test_pick_field_typo_refused(tmp_path):
    doc = base_doc()
    doc["states"]["grid"]["events"][0]["conditions"][3]["params"]["rank_by"] = "bonsu"
    with pytest.raises(ScenarioError, match="bonsu is not a field of result.read"):
        load_doc(tmp_path, doc)


def test_field_shadowing_an_outer_result_refused(tmp_path):
    doc = base_doc()
    fields = doc["states"]["list"]["events"][0]["conditions"][2]["params"]["fields"]
    fields["t"] = fields.pop("icon")
    with pytest.raises(ScenarioError, match="field t shadows an earlier result"):
        load_doc(tmp_path, doc)


def test_invalid_pattern_refused_at_load(tmp_path):
    doc = base_doc()
    fields = doc["states"]["grid"]["events"][0]["conditions"][2]["params"]["fields"]
    fields["bonus"]["params"]["pattern"] = "+(\\d+"
    with pytest.raises(ScenarioError, match="pattern"):
        load_doc(tmp_path, doc)


# --- minors -------------------------------------------------------------------

def test_monotonic_keeps_the_longest_consistent_run():
    l = items_result(*[Item(Rect(0, i, 1, 1), 1.0, {"v": Result(Verdict.TRUE, value=str(v))})
                       for i, v in enumerate([160, 15, 150, 140])])
    r = pick({"l": l}, rank_by="v", monotonic="desc", where=[{"field": "v", "op": "<", "value": 155}])
    assert r.value.fields["v"].value == "150"


def test_find_all_over_max_items_is_unknown(list_world):
    t = list_world.run("core.match", template="title")
    r = list_world.run("core.find_all", {"t": t}, template="row_header", max_items=2,
                       region={"anchor": "result.t", "box": [-10, 44, 460, 324]})
    assert r.verdict is Verdict.UNKNOWN and "more than 2" in r.evidence[-1].note


def test_guard_needs_rank_by():
    from pydantic import ValidationError
    with pytest.raises(ValidationError):
        resolve("core.pick", 1).spec.params(items="result.l", refuse_when_unknown_below=10)


def test_incident_lists_child_nodes_and_collections(tmp_path):
    import json
    loaded = load_scenario(write_list_scenario(tmp_path / "s"))
    clock = FakeClock()
    runner = Runner(loaded, ListBackend(clock), clock, mode=Mode.LIVE, incidents_dir=tmp_path / "inc")
    runner.backend.screen = "done"
    def frozen():
        clock.advance(100)
        return Frame(np.zeros((360, 640, 3), np.uint8), clock.now_ms(), 0)
    runner.backend.capture = frozen
    report = runner.run(200)[-1]
    data = json.loads((report.incident / "incident.json").read_text(encoding="utf-8"))
    assert "core.read_glyphs" in data["nodes"] and "core.classify" in data["nodes"]
    assert "collection.rows.count" in data["values"]


def test_region_outside_source_says_so(scene):
    pre = scene("core.preprocess", scene_image(), region=Rect(0, 0, 100, 100), ops=[{"op": "grayscale"}])
    r = scene("core.match", scene_image(), {"p": pre}, template="title", source="result.p",
              region={"anchor": "result.p", "box": [0, 0, 300, 300]})
    assert r.verdict is Verdict.UNKNOWN and r.evidence[0].note == "region outside source"
