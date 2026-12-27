# PlayLikeMe - tests for a run keeping the size it was launched at
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The size typed in the start box is a runtime value: above the scenario's, never written into it,
and what a run keeps to its end."""
import json

import numpy as np
import pytest

from fixtures.toy import ToyBackend, toy_doc, write_toy_scenario
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.host import RunnerHost
from playlikeme.daemon.uidata import ui_run
from playlikeme.engine.runner import Mode, Runner, RunStatus
from playlikeme.imageio import png_size, write_image
from playlikeme.mcp import tools
from playlikeme.scenario.launch import at_density, view_for
from playlikeme.scenario.load import load_scenario
from test_daemon_host import wait_for
from fixtures.workspace import toy_workspace


class Sized(ToyBackend):
    """A tab whose page takes whatever size it is locked to."""

    def __init__(self, clock, **kw):
        super().__init__(clock, **kw)
        self.locked = []

    def fix_view(self, width, height, scale=None):
        self.locked.append((width, height, scale))
        self.size = (width, height)
        return True


def loaded(folder, **over):
    return load_scenario(write_toy_scenario(folder, {**toy_doc(), **over}))


@pytest.mark.parametrize("scale, view", [(None, ((481, 643), None)), (1.25, ((601, 804), 1.25))])
def test_the_typed_size_is_above_the_scenarios(tmp_path, scale, view):
    s = loaded(tmp_path, **({"scale": scale} if scale else {})).scenario
    assert view_for(s, {"window": [481, 643]}) == view
    assert view_for(s, {}) is None and view_for(s, {"window": ["x", 1]}) is None
    assert view_for(s, {"window": [round(v / (scale or 1)) for v in s.viewport]}) is None      # the default itself


def test_a_run_keeps_its_size_through_another_version(tmp_path):
    clock = FakeClock()
    tab = Sized(clock, start="menu")
    runner = Runner(loaded(tmp_path / "a"), tab, clock, mode=Mode.OBSERVE, view=((481, 643), 1))
    first = runner.step()
    assert first.status is RunStatus.RUNNING and runner.latest.size == (481, 643)
    runner.request_swap(loaded(tmp_path / "b", viewport=[800, 450]))
    assert runner.step().swapped
    runner.run(5)
    assert tab.locked == [(481, 643, 1)] and runner.latest.size == (481, 643)
    assert runner.processor.viewport == (481, 643)


def test_without_one_it_is_the_scenarios(tmp_path):
    clock = FakeClock()
    tab = Sized(clock, start="menu")
    Runner(loaded(tmp_path, scale=1), tab, clock, mode=Mode.OBSERVE).step()
    assert tab.locked == [(640, 360, 1)]


def test_a_new_scenario_runs_at_the_typed_size_and_is_not_changed(tmp_path):
    ws = toy_workspace(tmp_path)
    auth = Authoring(ws, FakeClock())
    auth.adding.create("coins")
    (ws / "workspace.json").write_text(json.dumps({"launch": {"coins": {"window": [481, 643]}}}), encoding="utf-8")
    bus, tabs = Bus(), []

    def tab(target):
        tabs.append(Sized(FakeClock(), start="menu"))
        tabs[-1].dpr = 1.25       # the display's scaling
        return tabs[-1]
    host = RunnerHost(auth, bus, FakeClock, tab)
    sub = bus.subscribe()
    try:
        rid = host.start("coins", "tab", mode="observe")
        wait_for(sub, lambda it: it["type"] == "step" and it["run"] == rid)
        assert tabs[0].locked == [(601, 804, 1.25)]
        doc = ui_run(auth, "coins", rid, host.runs())
        assert doc["run"]["viewport"] == [601, 804] and doc["scenario"]["viewport"] == [1280, 720]
        assert len(auth.versions("coins")) == 1 and auth.ws.launch_choice("coins") == {"window": [481, 643]}
    finally:
        host.shutdown()
    assert ui_run(auth, "coins", rid, [])["run"]["viewport"] == [601, 804]     # ended: from its frames


def test_the_size_of_a_picture_is_read_from_its_header(tmp_path):
    write_image(tmp_path / "a.png", np.zeros((643, 481, 3), np.uint8))
    (tmp_path / "b.png").write_bytes(b"no picture")
    assert png_size(tmp_path / "a.png") == (481, 643)
    assert png_size(tmp_path / "b.png") is None and png_size(tmp_path / "c.png") is None


def test_the_agent_reads_what_is_set_here(tmp_path):
    ws = toy_workspace(tmp_path)
    auth = Authoring(ws, FakeClock())

    def said():
        return [tools.get_status(auth)[0]["text"], tools.get_scenario(auth, "toy")[0]["text"]]
    assert not any("set on this computer" in x for x in said())
    page = "https://mirror.example.test/play"
    (ws / "workspace.json").write_text(json.dumps({"launch": {"toy": {"window": [481, 643], "url": page}}}), encoding="utf-8")
    for text in said():
        [line] = [x for x in text.splitlines() if "set on this computer" in x]
        assert "481x643 CSS px" in line and "640x360" in line and page in line


def test_the_density_is_the_displays_where_none_is_declared(tmp_path):
    assert at_density(((481, 643), None), 1.25) == ((601, 804), 1.25)
    assert at_density(((601, 804), 1.25), 2) == ((601, 804), 1.25)
    assert at_density(((481, 643), None), None) == ((481, 643), None) and at_density(None, 1.25) is None
