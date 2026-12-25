# PlayLikeMe - tests for the panel's "open the game's page" API
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""GET /api/scenarios/{id}/launch and POST /api/launch, with the launcher replaced: no Chrome is
started here (tests/test_cdp_launch.py does that, headless)."""
import threading

import pytest
import yaml
from starlette.testclient import TestClient

from fixtures.toy import toy_doc
from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.backends.cdp import chrome, launch
from playlikeme.backends.cdp.launch import LaunchError, Opened
from playlikeme.clock import FakeClock
from playlikeme.daemon.app import create_app
from playlikeme.store.workspace import Workspace

PORT = 47616
TOKEN = "t0ken-for-tests"
BASE = f"http://127.0.0.1:{PORT}"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
TABS = [{"id": "T1", "type": "page", "title": "Example", "url": "https://example.test/play"},
        {"id": "W1", "type": "service_worker", "title": "sw", "url": "https://example.test/sw.js"}]


class Fake:
    """The launcher: records what it was asked and answers (or fails) as told."""

    def __init__(self, monkeypatch):
        self.calls = []
        self.answer = None   # an Opened, or an exception to raise; default: the port asked for
        self.gate = None     # an Event the launch waits for
        self.inside = threading.Event()
        monkeypatch.setattr(launch, "open_chrome", self.open)
        monkeypatch.setattr(chrome, "list_targets", lambda port: list(TABS))

    def open(self, url, window, port, profile=None, headless=False, wait_s=15):
        self.calls.append(dict(url=url, window=window, port=port, profile=profile, headless=headless))
        self.inside.set()
        if self.gate is not None:
            assert self.gate.wait(10)
        if isinstance(self.answer, BaseException):
            raise self.answer
        return self.answer or Opened(port, "T1")


@pytest.fixture
def fake(monkeypatch):
    return Fake(monkeypatch)


def make(tmp_path, doc=None, port=9444):
    ws = toy_workspace(tmp_path, doc)
    return ws, TestClient(create_app(Authoring(ws, FakeClock()), TOKEN, PORT, chrome_port=port), base_url=BASE)


def post(client, body):
    return client.post("/api/launch", headers=AUTH, json=body)


def declaring(**launch_decl):
    doc = toy_doc()
    doc["launch"] = {"kind": "chrome", **launch_decl}
    return doc


# -- what a launch would open -----------------------------------------------------------------

def test_a_scenario_that_declares_nothing_opens_a_blank_tab_at_its_recorded_view(tmp_path):
    _, c = make(tmp_path)
    r = c.get("/api/scenarios/toy/launch", headers=AUTH)
    assert r.status_code == 200 and r.json() == {
        "kind": "chrome", "url": None, "window": [640, 360], "default": {"url": None, "window": [640, 360]}}


def test_the_declared_page_and_window_are_served(tmp_path):
    _, c = make(tmp_path, declaring(url="https://example.test/play", window=[540, 830]))
    assert c.get("/api/scenarios/toy/launch", headers=AUTH).json() == {
        "kind": "chrome", "url": "https://example.test/play", "window": [540, 830],
        "default": {"url": "https://example.test/play", "window": [540, 830]}}


def test_the_live_version_decides_not_a_waiting_draft(tmp_path):
    ws, c = make(tmp_path, declaring(url="https://example.test/live"))
    draft = declaring(url="https://example.test/draft")
    r = c.post("/api/scenarios/toy/drafts", headers=AUTH, json={
        "patch": {"toy.yaml": {"text": yaml.safe_dump(draft, sort_keys=False)}}, "reason": "move the page"})
    assert r.status_code == 200, r.text
    assert c.get("/api/scenarios/toy/launch", headers=AUTH).json()["url"] == "https://example.test/live"
    assert c.post("/api/scenarios/toy/go-live", headers=AUTH, json={"ref": r.json()["ref"]}).status_code == 200
    assert c.get("/api/scenarios/toy/launch", headers=AUTH).json()["url"] == "https://example.test/draft"


def test_an_unknown_scenario_is_404_and_the_token_is_needed(tmp_path):
    _, c = make(tmp_path)
    assert c.get("/api/scenarios/nope/launch", headers=AUTH).status_code == 404
    assert c.get("/api/scenarios/toy/launch").status_code in (401, 403)


# -- opening it ------------------------------------------------------------------------------------

def test_a_launch_opens_the_declared_page_and_answers_the_port_the_tabs_and_the_tab(tmp_path, fake):
    ws, c = make(tmp_path, declaring(url="https://example.test/play", window=[540, 830]))
    r = post(c, {"scenario": "toy", "port": 9555})
    assert r.status_code == 200, r.text
    assert r.json() == {"port": 9555, "remembered": True, "tab": "T1",
                        "targets": [{"id": "T1", "title": "Example", "url": "https://example.test/play"}]}
    (call,) = fake.calls
    assert (call["url"], tuple(call["window"]), call["port"]) == ("https://example.test/play", (540, 830), 9555)
    assert call["profile"] == ws / "chrome-profile" and call["headless"] is False   # PlayLikeMe's own profile, a visible window
    assert Workspace(ws).chrome_port == 9555
    assert c.get("/api/chrome-port", headers=AUTH).json() == {"port": 9555, "remembered": True}


def test_a_scenario_that_declares_nothing_launches_a_blank_tab(tmp_path, fake):
    _, c = make(tmp_path)
    assert post(c, {"scenario": "toy", "port": 9555}).status_code == 200
    assert (fake.calls[0]["url"], tuple(fake.calls[0]["window"])) == (None, (640, 360))


def test_the_port_the_profile_was_found_on_is_the_one_answered_and_kept(tmp_path, fake):
    ws, c = make(tmp_path)
    fake.answer = Opened(9777, "T1")
    r = post(c, {"scenario": "toy", "port": 9555})
    assert r.json()["port"] == 9777 and r.json()["remembered"] is True
    assert Workspace(ws).chrome_port == 9777
    assert c.get("/api/chrome-port", headers=AUTH).json()["port"] == 9777


@pytest.mark.parametrize("bad", [80, 1023, 65536, "9555", None, True, 9555.5, [9555]])
def test_a_port_out_of_range_is_bad_port_and_nothing_starts(tmp_path, fake, bad):
    ws, c = make(tmp_path)
    r = post(c, {"scenario": "toy", "port": bad})
    assert r.status_code == 400 and r.json()["code"] == "bad_port" and "1024" in r.json()["error"]
    assert fake.calls == [] and not (ws / "workspace.json").exists()


def test_a_missing_scenario_field_or_an_unknown_scenario_is_refused(tmp_path, fake):
    _, c = make(tmp_path)
    assert post(c, {"port": 9555}).status_code == 400
    assert post(c, {"scenario": "nope", "port": 9555}).status_code == 404
    assert fake.calls == []


@pytest.mark.parametrize("code,status", [("no_chrome", 503), ("port_busy", 409), ("profile_open", 409), ("timeout", 504)])
def test_every_way_a_launch_fails_has_its_own_code(tmp_path, fake, code, status):
    ws, c = make(tmp_path)
    fake.answer = LaunchError(code, f"{code} in words")
    r = post(c, {"scenario": "toy", "port": 9555})
    assert r.status_code == status and r.json() == {"error": f"{code} in words", "code": code}
    assert not (ws / "workspace.json").exists()   # a port that opened nothing is not kept
    assert c.get("/api/chrome-port", headers=AUTH).json() == {"port": 9444, "remembered": False}


def test_an_error_without_a_code_has_no_code_key(tmp_path):
    _, c = make(tmp_path)
    r = c.get("/api/scenarios/nope/launch", headers=AUTH)
    assert r.status_code == 404 and set(r.json()) == {"error"}


def test_launching_needs_the_token(tmp_path, fake):
    _, c = make(tmp_path)
    assert c.post("/api/launch", json={"scenario": "toy", "port": 9555}).status_code in (401, 403)
    assert fake.calls == []


def test_a_launch_starts_no_run(tmp_path, fake):
    _, c = make(tmp_path)
    post(c, {"scenario": "toy", "port": 9555})
    assert c.get("/api/status", headers=AUTH).json()[0]["run"] is None


# -- one at a time -----------------------------------------------------------------------------------

def run_two(tmp_path, fake, second):
    """The first launch is held open inside the launcher; `second` is sent meanwhile."""
    _, c = make(tmp_path)
    fake.gate = threading.Event()
    out = {}
    first = threading.Thread(target=lambda: out.update(first=post(c, {"scenario": "toy", "port": 9555})))
    first.start()
    assert fake.inside.wait(10)
    other = threading.Thread(target=lambda: out.update(second=post(c, second)))
    other.start()
    other.join(0.5)   # a joiner waits; a refused one is already done
    fake.gate.set()
    first.join(10)
    other.join(10)
    return out


def test_a_second_request_for_the_same_launch_joins_the_one_running(tmp_path, fake):
    out = run_two(tmp_path, fake, {"scenario": "toy", "port": 9555})
    assert out["first"].status_code == out["second"].status_code == 200
    assert out["first"].json() == out["second"].json()
    assert len(fake.calls) == 1   # one Chrome


def test_a_different_launch_meanwhile_is_refused_not_mixed_in(tmp_path, fake):
    out = run_two(tmp_path, fake, {"scenario": "toy", "port": 9666})
    assert out["first"].status_code == 200
    assert out["second"].status_code == 409 and out["second"].json()["code"] == "launching"
    assert len(fake.calls) == 1


def test_the_launcher_is_free_again_after_a_failure(tmp_path, fake):
    _, c = make(tmp_path)
    fake.answer = LaunchError("timeout", "slow")
    assert post(c, {"scenario": "toy", "port": 9555}).status_code == 504
    fake.answer = None
    assert post(c, {"scenario": "toy", "port": 9555}).status_code == 200
    assert len(fake.calls) == 2


def test_the_panel_opens_chrome_on_the_workspaces_own_profile(tmp_path, fake):
    ws, client = make(tmp_path)
    r = post(client, {"scenario": "toy", "port": 9444})
    assert r.status_code == 200, r.text
    assert fake.calls[-1]["profile"] == ws / "chrome-profile"
