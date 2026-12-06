# PlayLikeMe - the reference decision corpus
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Engine changes must not silently change decisions (design.md, Compatibility).

Each run below is replayed and every step's decision compared with
tests/corpus/toy.decisions.json. After an intended change, regenerate with

    UPDATE_CORPUS=1 uv run pytest tests/test_corpus.py

and review the diff of the JSON file before committing it.
"""
import json
import os
from pathlib import Path

from fixtures.toy import ToyBackend, write_toy_scenario
from playlikeme.clock import FakeClock
from playlikeme.engine.runner import Mode, Runner
from playlikeme.scenario.load import load_scenario

CORPUS = Path(__file__).parent / "corpus" / "toy.decisions.json"
RUNS = {
    "happy": (Mode.LIVE, {}, 6),
    "popup": (Mode.LIVE, {"popup_at_seq": 2}, 10),
    "safe": (Mode.SAFE, {}, 6),
}


def decisions(tmp_path) -> dict:
    loaded = load_scenario(write_toy_scenario(tmp_path))
    out = {}
    for name, (mode, kw, steps) in RUNS.items():
        clock = FakeClock()
        runner = Runner(loaded, ToyBackend(clock, **kw), clock, mode=mode, seed=1)
        out[name] = [[r.seq, r.state, r.fired, [list(x) for x in r.refused], str(r.status)]
                     for r in runner.run(steps)]
    return out


def test_corpus_unchanged(tmp_path):
    got = decisions(tmp_path)
    if os.environ.get("UPDATE_CORPUS"):
        CORPUS.write_text(json.dumps(got, indent=1) + "\n", encoding="utf-8", newline="\n")
    want = json.loads(CORPUS.read_text(encoding="utf-8"))
    for name in want:
        for i, (g, w) in enumerate(zip(got[name], want[name])):
            assert g == w, f"run {name}, step {i}: got {g}, stored {w}"
        assert len(got[name]) == len(want[name]), f"run {name}: step count changed"
    assert sorted(got) == sorted(want)
