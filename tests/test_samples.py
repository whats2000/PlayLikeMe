# PlayLikeMe - tests for near-miss samples and evidence pruning
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import numpy as np

from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.imageio import read_image, write_image
from playlikeme.scenario.load import load_scenario


def sample_doc(samples_dir, keep=500, per_node_ms=1000):
    doc = toy_doc()
    doc["settings"] = {"samples": {"dir": str(samples_dir), "near_miss": 0.15, "keep": keep,
                                   "per_node_ms": per_node_ms}}
    doc["states"]["menu"]["events"].insert(0, {
        "id": "dim", "conditions": [{"node": "core.match", "params": {"template": "start_dim", "threshold": 0.999}}]})
    return doc


def make(tmp_path, doc, **kw):
    path = write_toy_scenario(tmp_path / "s", doc)
    start = read_image(tmp_path / "s" / "templates" / "start.png").astype(np.int16)
    noise = np.random.default_rng(5).integers(-25, 25, start.shape)
    write_image(tmp_path / "s" / "templates" / "start_dim.png", np.clip(start + noise, 0, 255).astype(np.uint8))
    clock = FakeClock()
    return Runner(load_scenario(path), ToyBackend(clock, **kw), clock, mode=Mode.OBSERVE, **({}))


def test_near_miss_crop_saved(tmp_path):
    runner = make(tmp_path, sample_doc(tmp_path / "samples"))
    runner.step()
    files = list((tmp_path / "samples").glob("*.png"))
    assert any(f.name.startswith("core.match_") for f in files)


def test_clear_hit_not_saved(tmp_path):
    doc = sample_doc(tmp_path / "samples")
    doc["states"]["menu"]["events"].pop(0)
    make(tmp_path, doc).step()
    assert not (tmp_path / "samples").exists() or not list((tmp_path / "samples").glob("*.png"))


def test_samples_pruned_to_keep(tmp_path):
    runner = make(tmp_path, sample_doc(tmp_path / "samples", keep=2, per_node_ms=0))
    for _ in range(5):
        runner.step()
    assert len(list((tmp_path / "samples").glob("*.png"))) == 2


def test_incidents_pruned_to_keep(tmp_path):
    doc = toy_doc()
    doc["settings"] = {"incidents_keep": 2}
    clock = FakeClock()
    runner = Runner(load_scenario(write_toy_scenario(tmp_path / "s", doc)), ToyBackend(clock, start="blank"),
                    clock, mode=Mode.LIVE, incidents_dir=tmp_path / "incidents")
    for _ in range(4):
        runner.run(100)
        runner.resume()
    assert len([d for d in (tmp_path / "incidents").iterdir() if d.is_dir()]) == 2


def test_evidence_carries_its_bar(list_world):
    r = list_world.run("core.match", template="title", threshold=0.8)
    assert r.evidence[0].bar == 0.8
