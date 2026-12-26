# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The debug Chrome's port: held in one place, changed from the panel, remembered per workspace."""
import json
import threading

import pytest
from starlette.testclient import TestClient

from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.backends.cdp import chrome
from playlikeme.backends.cdp.transport import CdpError
from playlikeme.clock import FakeClock
from playlikeme.cli import build_parser
from playlikeme.daemon import serve
from playlikeme.daemon.app import create_app
from playlikeme.store.workspace import Workspace

from test_daemon_serve import WAIT_S, free_port

PORT = 47615
TOKEN = "t0ken-for-tests"
BASE = f"http://127.0.0.1:{PORT}"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
PAGE = {"id": "A1", "type": "page", "title": "Example", "url": "https://example.test/play"}


def fake_chrome(monkeypatch, live=(), tabs=(PAGE,)):
    """Debug Chromes exist on the ports in `live`; records every port asked about."""
    asked = []

    def listing(port):
        asked.append(port)
        if port not in live:
            raise CdpError(f"no Chrome on debug port {port}; start one with: playlikeme chrome (refused)")
        return list(tabs)
    monkeypatch.setattr(chrome, "list_targets", listing)
    return asked


@pytest.fixture
def ws(tmp_path):
    return toy_workspace(tmp_path)


def make(ws, port=9444):
    return TestClient(create_app(Authoring(ws, FakeClock()), TOKEN, PORT, chrome_port=port), base_url=BASE)


def put(client, body):
    return client.put("/api/chrome-port", headers=AUTH, json=body)


# -- the workspace remembers it --------------------------------------------------

def test_workspace_has_no_port_until_one_is_saved(tmp_path):
    w = Workspace(tmp_path)
    assert w.chrome_port is None
    w.save_chrome_port(9555)
    assert w.chrome_port == 9555
    assert json.loads((tmp_path / "workspace.json").read_text())["chrome_port"] == 9555


def test_saving_keeps_the_other_settings(tmp_path):
    (tmp_path / "workspace.json").write_text(json.dumps({"runs_keep": 2}), encoding="utf-8")
    w = Workspace(tmp_path)
    w.save_chrome_port(9555)
    assert json.loads((tmp_path / "workspace.json").read_text()) == {"runs_keep": 2, "chrome_port": 9555}
    assert w.runs_keep == 2


@pytest.mark.parametrize("bad", ["x", None, 2.5, True, 80, 70000, [9555]])
def test_a_saved_port_that_is_not_a_port_is_none(tmp_path, bad):
    (tmp_path / "workspace.json").write_text(json.dumps({"chrome_port": bad}), encoding="utf-8")
    assert Workspace(tmp_path).chrome_port is None


def test_a_broken_settings_file_is_not_overwritten(tmp_path):
    (tmp_path / "workspace.json").write_text("{broken", encoding="utf-8")
    w = Workspace(tmp_path)
    assert w.chrome_port is None
    with pytest.raises(Exception):
        w.save_chrome_port(9555)
    assert (tmp_path / "workspace.json").read_text() == "{broken"


# -- the API ---------------------------------------------------------------------

def test_the_current_port_is_reported(ws, monkeypatch):
    fake_chrome(monkeypatch)
    r = make(ws).get("/api/chrome-port", headers=AUTH)
    assert r.status_code == 200 and r.json() == {"port": 9444, "remembered": False}


def test_a_port_with_a_chrome_becomes_current_and_is_remembered(ws, monkeypatch):
    asked = fake_chrome(monkeypatch, live=(9555,))
    client = make(ws)
    r = put(client, {"port": 9555})
    assert r.status_code == 200, r.text
    assert r.json() == {"port": 9555, "remembered": True,
                        "targets": [{"id": "A1", "title": "Example", "url": "https://example.test/play"}]}
    assert Workspace(ws).chrome_port == 9555
    assert client.get("/api/chrome-port", headers=AUTH).json() == {"port": 9555, "remembered": True}
    asked.clear()
    assert client.get("/api/targets", headers=AUTH).status_code == 200
    assert asked == [9555]   # the listing follows the change


def test_a_port_with_no_chrome_changes_nothing_and_is_not_saved(ws, monkeypatch):
    fake_chrome(monkeypatch, live=(9444,))
    client = make(ws)
    r = put(client, {"port": 12345})
    assert r.status_code == 503
    assert r.json() == {"error": "no Chrome on debug port 12345; start one with: playlikeme chrome (refused)"}
    assert Workspace(ws).chrome_port is None
    assert not (ws / "workspace.json").exists()
    assert client.get("/api/chrome-port", headers=AUTH).json() == {"port": 9444, "remembered": False}


@pytest.mark.parametrize("bad", [80, 1023, 65536, 0, -1, "9555", "abc", 9555.5, True, None, [9555], {}])
def test_only_a_whole_port_from_1024_to_65535_is_taken(ws, monkeypatch, bad):
    asked = fake_chrome(monkeypatch, live=(9555,))
    client = make(ws)
    r = put(client, {} if bad == {} else {"port": bad})
    assert r.status_code == 400 and set(r.json()) == {"error"}
    assert asked == []   # nothing was connected to
    assert not (ws / "workspace.json").exists()


def test_the_bounds_are_taken(ws, monkeypatch):
    asked = fake_chrome(monkeypatch, live=(1024, 65535))
    client = make(ws)
    assert put(client, {"port": 1024}).status_code == 200
    assert put(client, {"port": 65535}).status_code == 200
    assert asked == [1024, 65535]


def test_there_is_no_host_to_give(ws, monkeypatch):
    """Only 127.0.0.1 is ever connected to: a host in the body is not a thing the API reads."""
    seen = []
    monkeypatch.setattr(chrome, "list_targets", lambda *a, **k: seen.append((a, k)) or [])
    r = put(make(ws), {"port": 9555, "host": "192.0.2.7"})
    assert r.status_code == 200
    assert seen == [((9555,), {})]


def test_changing_the_port_needs_the_token(ws, monkeypatch):
    asked = fake_chrome(monkeypatch, live=(9555,))
    client = make(ws)
    for r in (client.put("/api/chrome-port", json={"port": 9555}), client.get("/api/chrome-port")):
        assert r.status_code in (401, 403)
    assert asked == [] and not (ws / "workspace.json").exists()


def test_a_remembered_flag_is_true_only_for_the_saved_port(ws, monkeypatch):
    fake_chrome(monkeypatch, live=(9555,))
    Workspace(ws).save_chrome_port(9555)
    assert make(ws, port=9555).get("/api/chrome-port", headers=AUTH).json() == {"port": 9555, "remembered": True}
    assert make(ws, port=9666).get("/api/chrome-port", headers=AUTH).json() == {"port": 9666, "remembered": False}


def test_a_settings_file_that_cannot_be_kept_changes_nothing(ws, monkeypatch):
    fake_chrome(monkeypatch, live=(9555,))
    (ws / "workspace.json").write_text("[1]", encoding="utf-8")
    client = make(ws)
    r = put(client, {"port": 9555})
    assert r.status_code == 500 and r.json() == {"error": "workspace.json is not a JSON object"}
    assert client.get("/api/chrome-port", headers=AUTH).json()["port"] == 9444
    assert (ws / "workspace.json").read_text() == "[1]"


# -- start-up ----------------------------------------------------------------------

def test_the_serve_flag_has_no_default():
    args = build_parser().parse_args(["serve"])
    assert args.chrome_port is None
    assert build_parser().parse_args(["serve", "--chrome-port", "9777"]).chrome_port == 9777


def test_the_flag_wins_then_the_saved_port_then_the_default(tmp_path):
    w = Workspace(tmp_path)
    assert serve.resolve_chrome_port(None, w) == chrome.DEFAULT_PORT
    w.save_chrome_port(9555)
    assert serve.resolve_chrome_port(None, w) == 9555
    assert serve.resolve_chrome_port(9777, w) == 9777
    assert w.chrome_port == 9555   # the flag is for this start only: it does not overwrite


def test_a_run_started_after_a_change_attaches_to_the_new_port(monkeypatch):
    from playlikeme.backends.cdp import backend
    from playlikeme.daemon.chrome_port import ChromePort
    made = []
    monkeypatch.setattr(backend, "CdpBackend", lambda clock, port: made.append(port) or object())
    held = ChromePort(9444)
    factory = serve.cdp_backend_factory(held)
    factory("tab")
    held.set(9555)
    factory("tab")
    assert made == [9444, 9555]


def _serving(ws, chrome_port):
    box, ready = {}, threading.Event()

    def started(server):
        box["server"] = server
        ready.set()

    t = threading.Thread(target=lambda: box.update(
        rc=serve.run(ws, free_port(), chrome_port, out=lambda s: None, started=started)))
    t.start()
    assert ready.wait(WAIT_S)
    return t, box


def _stop(t, box):
    box["server"].should_exit = True
    t.join(WAIT_S)
    assert box["rc"] == 0


@pytest.mark.parametrize("flag, saved, want", [(None, None, chrome.DEFAULT_PORT), (None, 9555, 9555),
                                               (9777, 9555, 9777), (9777, None, 9777)])
def test_a_daemon_starts_on_the_port_the_rules_give(ws, flag, saved, want):
    if saved:
        Workspace(ws).save_chrome_port(saved)
    t, box = _serving(ws, flag)
    try:
        assert box["server"].config.app.state.chrome.value == want
    finally:
        _stop(t, box)
