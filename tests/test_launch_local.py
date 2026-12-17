# PlayLikeMe - tests for the page and window this computer opens instead of the declared ones
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""PUT /api/scenarios/{id}/launch: the author's own page and window (a mirror near them, a smaller
screen), kept in this workspace and never in the scenario, whose declaration stays the default."""
import json

import pytest

from playlikeme.store.workspace import Workspace
from test_launch_api import AUTH, declaring, fake, make, post  # noqa: F401 - `fake` is a fixture

URL, MIRROR = "https://example.test/play", "https://mirror.example.test/play?lang=en"
DECLARED = {"url": URL, "window": [540, 830]}


def put(c, body, sid="toy"):
    return c.put(f"/api/scenarios/{sid}/launch", headers=AUTH, json=body)


def test_the_declared_page_is_the_default_and_nothing_is_changed_at_first(tmp_path):
    _, c = make(tmp_path, declaring(**DECLARED))
    assert c.get("/api/scenarios/toy/launch", headers=AUTH).json() == {
        "kind": "chrome", **DECLARED, "default": DECLARED}


def test_a_page_typed_here_is_kept_here_and_is_what_a_launch_opens(tmp_path, fake):  # noqa: F811
    ws, c = make(tmp_path, declaring(**DECLARED))
    before = sorted((p, p.read_bytes()) for p in (ws / "scenarios/toy").glob("*.yaml"))
    r = put(c, {"url": MIRROR})
    assert r.status_code == 200 and r.json() == {"kind": "chrome", "url": MIRROR, "window": [540, 830], "default": DECLARED}
    assert c.get("/api/scenarios/toy/launch", headers=AUTH).json() == r.json()
    assert sorted((p, p.read_bytes()) for p in (ws / "scenarios/toy").glob("*.yaml")) == before
    assert Workspace(ws).launch_choice("toy") == {"url": MIRROR}
    assert post(c, {"scenario": "toy", "port": 9555}).status_code == 200
    assert (fake.calls[0]["url"], tuple(fake.calls[0]["window"])) == (MIRROR, (540, 830))


def test_each_part_is_set_and_given_back_alone(tmp_path):
    ws, c = make(tmp_path, declaring(**DECLARED))
    put(c, {"url": MIRROR})
    assert put(c, {"window": [400, 600]}).json()["url"] == MIRROR
    r = put(c, {"url": None}).json()
    assert (r["url"], r["window"]) == (URL, [400, 600])
    assert put(c, {"window": None}).json()["window"] == [540, 830]
    assert Workspace(ws).launch_choice("toy") == {}


def test_typing_the_default_keeps_nothing_so_a_later_default_is_followed(tmp_path):
    ws, c = make(tmp_path, declaring(**DECLARED))
    put(c, {"url": MIRROR})
    put(c, {"url": URL, "window": [540, 830]})
    assert Workspace(ws).launch_choice("toy") == {}


def test_a_scenario_that_declares_nothing_can_still_be_given_a_page(tmp_path):
    _, c = make(tmp_path)
    r = put(c, {"url": MIRROR}).json()
    assert r["url"] == MIRROR and r["default"] == {"url": None, "window": [640, 360]}


@pytest.mark.parametrize("bad", ["file:///c:/x", "javascript:alert(1)", "example.test/play", "https://", "https://a b/", "", 5, ["x"]])
def test_only_a_web_address_is_taken(tmp_path, bad):
    ws, c = make(tmp_path, declaring(**DECLARED))
    r = put(c, {"url": bad})
    assert r.status_code == 400 and r.json()["code"] == "bad_url"
    assert Workspace(ws).launch_choice("toy") == {}


@pytest.mark.parametrize("bad", [[0, 600], [400], [400, 600, 1], ["400", 600], [400.5, 600], [True, 600], [99999, 600], "400x600"])
def test_only_two_whole_numbers_are_a_window(tmp_path, bad):
    ws, c = make(tmp_path, declaring(**DECLARED))
    r = put(c, {"window": bad, "url": MIRROR})
    assert r.status_code == 400 and r.json()["code"] == "bad_window"
    assert Workspace(ws).launch_choice("toy") == {}   # nothing of a refused change is kept


def test_the_other_settings_and_scenarios_stay(tmp_path):
    ws, c = make(tmp_path, declaring(**DECLARED))
    (ws / "workspace.json").write_text(json.dumps({"runs_keep": 2, "launch": {"other": {"url": URL}}}), encoding="utf-8")
    put(c, {"url": MIRROR})
    assert json.loads((ws / "workspace.json").read_text()) == {
        "runs_keep": 2, "launch": {"other": {"url": URL}, "toy": {"url": MIRROR}}}


@pytest.mark.parametrize("kept", [5, {"toy": 5}, {"toy": {"url": "file:///x"}}, {"toy": {"window": ["a", 1]}}])
def test_a_kept_choice_that_is_not_one_is_ignored(tmp_path, kept):
    ws, c = make(tmp_path, declaring(**DECLARED))
    (ws / "workspace.json").write_text(json.dumps({"launch": kept}), encoding="utf-8")
    assert c.get("/api/scenarios/toy/launch", headers=AUTH).json()["url"] == URL


def test_a_broken_settings_file_is_refused_and_left(tmp_path):
    ws, c = make(tmp_path, declaring(**DECLARED))
    (ws / "workspace.json").write_text("{oops", encoding="utf-8")
    assert put(c, {"url": MIRROR}).status_code == 500
    assert (ws / "workspace.json").read_text() == "{oops"


def test_an_unknown_scenario_is_404(tmp_path):
    _, c = make(tmp_path)
    assert put(c, {"url": MIRROR}, "nope").status_code == 404
