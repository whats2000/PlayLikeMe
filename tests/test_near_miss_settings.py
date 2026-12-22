# PlayLikeMe - a scenario's old near-miss and incident settings still load, and keep nothing
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""docs/design.md, What the engine stores: the near-miss crop folder (`settings.samples.dir`)
went, as nobody could see it, and incidents have no limit of their own (they go with their run).
A scenario that still names either loads, and the setting does nothing."""
import numpy as np

from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.imageio import read_image, write_image
from playlikeme.scenario.load import load_scenario


def near_miss_doc(samples_dir):
    doc = toy_doc()
    doc["settings"] = {"samples": {"dir": str(samples_dir), "near_miss": 0.15, "keep": 2, "per_node_ms": 0},
                       "incidents_keep": 1}
    doc["states"]["menu"]["events"].insert(0, {
        "id": "dim", "conditions": [{"node": "core.match", "params": {"template": "start_dim", "threshold": 0.999}}]})
    return doc


def make(tmp_path, doc, **kw):
    path = write_toy_scenario(tmp_path / "s", doc)
    start = read_image(tmp_path / "s" / "templates" / "start.png").astype(np.int16)
    noise = np.random.default_rng(5).integers(-25, 25, start.shape)
    write_image(tmp_path / "s" / "templates" / "start_dim.png", np.clip(start + noise, 0, 255).astype(np.uint8))
    clock = FakeClock()
    return Runner(load_scenario(path), ToyBackend(clock, **kw), clock, mode=Mode.OBSERVE)


def test_a_scenario_naming_a_crop_folder_loads_and_saves_no_crop(tmp_path):
    runner = make(tmp_path, near_miss_doc(tmp_path / "samples"))
    s = runner.scenario.settings
    assert s.samples.dir is not None and s.samples.near_miss == 0.15   # still read: a near miss is still one
    for _ in range(5):
        runner.step()
    assert not (tmp_path / "samples").exists()
    assert not (tmp_path / "s" / "samples").exists()


def test_incidents_keep_is_read_and_caps_nothing(tmp_path):
    doc = toy_doc()
    doc["settings"] = {"incidents_keep": 1}
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path / "s", doc)), ToyBackend(clock, start="blank"),
                    clock, mode=Mode.LIVE, incidents_dir=tmp_path / "incidents")
    for _ in range(3):
        runner.run(100)
        runner.resume()
    assert len([d for d in (tmp_path / "incidents").iterdir() if d.is_dir()]) == 3


def test_evidence_carries_its_bar(list_world):
    r = list_world.run("core.match", template="title", threshold=0.8)
    assert r.evidence[0].bar == 0.8
