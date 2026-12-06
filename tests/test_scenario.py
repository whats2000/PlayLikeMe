# PlayLikeMe - tests for the scenario schema and loader
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import textwrap

import numpy as np
import pytest

from playlikeme.imageio import write_image
from playlikeme.scenario.load import ScenarioError, load_scenario

MINIMAL = """
schema_version: 1
id: demo
name: Demo
viewport: [640, 360]
counters:
  - name: tries
states:
  menu:
    identify:
      - node: core.match
        params: {template: title}
    events:
      - id: start
        conditions:
          - node: core.match
            as: btn
            params: {template: start}
        actions:
          - node: core.click
            params: {at: result.btn}
          - node: core.counter
            params: {name: tries, op: add, value: 1}
        expect: {state: menu, timeout_ms: 2000}
"""


def write(dir, text=MINIMAL, templates=("title", "start"), flat=False):
    rng = np.random.default_rng(0)
    for name in templates:
        img = np.full((8, 8, 3), 50, np.uint8) if flat else rng.integers(0, 255, (8, 8, 3), dtype=np.uint8)
        write_image(dir / "templates" / f"{name}.png", img)
    path = dir / "demo.yaml"
    path.write_text(textwrap.dedent(text), encoding="utf-8")
    return path


def fails(tmp_path, text, match, templates=("title", "start")):
    with pytest.raises(ScenarioError, match=match):
        load_scenario(write(tmp_path, text, templates))


def test_loads_minimal(tmp_path):
    loaded = load_scenario(write(tmp_path))
    assert loaded.scenario.id == "demo"
    assert len(loaded.version) == 12 and int(loaded.version, 16) >= 0
    event = loaded.scenario.states["menu"].events[0]
    assert loaded.params_for(event.conditions[0]).template == "start"
    assert event.conditions[0].as_ == "btn"


def test_newer_schema_refused(tmp_path):
    fails(tmp_path, "schema_version: 2\nrequires: '0.4'\nid: x\n", r"needs PlayLikeMe 0\.4 or later")
    fails(tmp_path, "schema_version: 2\nid: x\n", "needs a newer PlayLikeMe")


def test_unknown_node(tmp_path):
    fails(tmp_path, MINIMAL.replace("node: core.match\n        params: {template: title}",
                                    "node: core.nope\n        params: {}"),
          r"states\.menu\.identify\[0\]: unknown node core\.nope \(major 1\)")


def test_bad_param(tmp_path):
    fails(tmp_path, MINIMAL.replace("{template: title}", "{template: title, threshold: high}"),
          r"states\.menu\.identify\[0\]: invalid params")


def test_undeclared_counter(tmp_path):
    fails(tmp_path, MINIMAL.replace("name: tries, op", "name: lives, op"),
          "counter lives is not declared")
    fails(tmp_path, MINIMAL.replace("value: 1}", "value: counter.gold}"),
          "counter gold is not declared")


def test_result_must_be_defined_earlier(tmp_path):
    fails(tmp_path, MINIMAL.replace("at: result.btn", "at: result.nope"),
          r"states\.menu\.events\[0\]\.actions\[0\]: result\.nope is not defined earlier")


def test_wrong_kind_in_slot(tmp_path):
    fails(tmp_path, MINIMAL.replace("node: core.click", "node: core.compare"),
          r"actions\[0\]: core\.compare is a condition, not an action")


def test_trigger_cannot_read_screen(tmp_path):
    fails(tmp_path, MINIMAL.replace("- id: start\n", "- id: start\n        type: trigger\n"),
          "trigger events cannot read the screen")


def test_expect_unknown_state(tmp_path):
    fails(tmp_path, MINIMAL.replace("state: menu,", "state: nowhere,"),
          "expects unknown state nowhere")


def test_duplicate_event_ids(tmp_path):
    doubled = MINIMAL + textwrap.indent(textwrap.dedent("""\
        global_events:
          - id: start
            conditions:
              - node: core.match
                params: {template: start}
        """), "")
    fails(tmp_path, doubled, "duplicate event id start")


def test_missing_template(tmp_path):
    fails(tmp_path, MINIMAL, "template start not found", templates=("title",))


def test_unknown_field_refused(tmp_path):
    fails(tmp_path, MINIMAL.replace("name: Demo", "name: Demo\nbogus: 1"), "bogus")


def test_bad_yaml(tmp_path):
    fails(tmp_path, "schema_version: [1\n", "not valid YAML")


def test_version_changes_with_template(tmp_path):
    path = write(tmp_path)
    before = load_scenario(path).version
    write_image(tmp_path / "templates" / "start.png", np.random.default_rng(9).integers(0, 255, (8, 8, 3), dtype=np.uint8))
    assert load_scenario(path).version != before


def test_loads_from_non_ascii_dir(tmp_path):
    d = tmp_path / "腳本"
    d.mkdir()
    assert load_scenario(write(d)).scenario.name == "Demo"


def test_disabled_event_loads(tmp_path):
    loaded = load_scenario(write(tmp_path, MINIMAL.replace("- id: start\n", "- id: start\n        enabled: false\n")))
    assert loaded.scenario.states["menu"].events[0].enabled is False


def test_corrupt_template_refused(tmp_path):
    path = write(tmp_path)
    (tmp_path / "templates" / "start.png").write_bytes(b"not a png")
    with pytest.raises(ScenarioError, match="template start cannot be read"):
        load_scenario(path)


def test_flat_template_refused(tmp_path):
    path = write(tmp_path, flat=True)
    with pytest.raises(ScenarioError, match="template title has no detail"):
        load_scenario(path)


def test_identify_needs_a_screen_reading_condition(tmp_path):
    fails(tmp_path, MINIMAL.replace("node: core.match\n        params: {template: title}",
                                    "node: core.compare\n        params: {left: 1, op: '<', right: 2}"),
          r"states\.menu\.identify: needs at least one condition that reads the screen")


def test_duplicate_yaml_key_refused(tmp_path):
    fails(tmp_path, MINIMAL + "global_events: []\nglobal_events: []\n", "duplicate key global_events")


@pytest.mark.parametrize("version", ["'2'", "2.0", "0", "-1", "'1'"])
def test_schema_version_must_be_a_positive_integer(tmp_path, version):
    fails(tmp_path, MINIMAL.replace("schema_version: 1", f"schema_version: {version}"),
          "schema_version")


@pytest.mark.parametrize("size", ["[0, 360]", "[640, -1]"])
def test_viewport_must_be_positive(tmp_path, size):
    fails(tmp_path, MINIMAL.replace("viewport: [640, 360]", f"viewport: {size}"), "viewport")


def test_duplicate_as_refused(tmp_path):
    fails(tmp_path, MINIMAL.replace("""          - node: core.click
            params: {at: result.btn}""", """          - node: core.click
            as: btn
            params: {at: result.btn}"""),
          r"actions\[0\]: btn is already defined")


@pytest.mark.parametrize("name", ["../start", "sub/../../start", "/abs/start", "C:/abs/start"])
def test_template_name_cannot_leave_folder(tmp_path, name):
    fails(tmp_path, MINIMAL.replace("{template: start}", "{template: '%s'}" % name),
          "leaves the templates folder")


def test_templates_folder_cannot_leave_scenario(tmp_path):
    fails(tmp_path, MINIMAL.replace("name: Demo", "name: Demo\ntemplates: ../elsewhere"),
          "leaves the scenario folder")


def test_template_subfolder_allowed(tmp_path):
    path = write(tmp_path)
    write_image(tmp_path / "templates" / "ui" / "start.png",
                np.random.default_rng(3).integers(0, 255, (8, 8, 3), dtype=np.uint8))
    path.write_text(path.read_text(encoding="utf-8").replace("{template: start}", "{template: ui/start}"),
                    encoding="utf-8")
    assert load_scenario(path)


def test_template_store_refuses_escape(tmp_path):
    from playlikeme.nodes.templates import TemplateStore
    with pytest.raises(ValueError, match="leaves"):
        TemplateStore(tmp_path / "t").get("../x")
