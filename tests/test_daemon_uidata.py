# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""GET /api/ui/run: one run in the shape the panel needs, checked against
docs/ui-data-contract.md; and --ui-dir, a local UI served behind the token."""
import re
from pathlib import Path

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from fixtures.toy import CLOSE, MARKER, toy_doc
from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.cli import build_parser
from playlikeme.clock import FakeClock
from playlikeme.daemon.app import create_app
from playlikeme.daemon.host import RunnerHost

from test_daemon_api import Api, AUTH, BASE, PORT, TOKEN
from test_daemon_host import ended, frames, wait_for

DOC = Path(__file__).resolve().parents[1] / "docs" / "ui-data-contract.md"


def contract_fields() -> set[str]:
    text = DOC.read_text(encoding="utf-8")
    section = text.split("\n## Fields\n", 1)[1].split("\n## ", 1)[0]
    return set(re.findall(r"^\| `([^`]+)` \|", section, re.MULTILINE))


def served_fields(obj, declared: set[str], prefix: str = "") -> set[str]:
    """The document's paths, in the contract's notation: `[]` for a list,
    `{}` for a map the contract declares (its keys are data)."""
    out = set()
    for key, value in obj.items():
        name = f"{prefix}.{key}" if prefix else key
        if f"{name}{{}}" in declared:
            out.add(f"{name}{{}}")
        elif isinstance(value, list) or (value is None and f"{name}[]" in declared):
            out.add(f"{name}[]")
            for item in value or []:
                if isinstance(item, dict):
                    out |= served_fields(item, declared, f"{name}[]")
        else:
            out.add(name)
            if isinstance(value, dict):
                out |= served_fields(value, declared, name)
    return out


def rich_doc() -> dict:
    """The toy scenario with every part the contract describes: memory, a perceive
    node, a recovery event, and an unknown-screen grace short enough to pause."""
    doc = toy_doc()
    doc["counters"] = [{"name": "rounds", "default": 2}]
    doc["flags"] = [{"name": "seen", "default": True}]
    doc["collections"] = [{"name": "picked"}]
    doc["limits"] = {"unknown_grace_ms": 200}
    marker = {"x": MARKER.x - 10, "y": MARKER.y - 10, "w": MARKER.w + 20, "h": MARKER.h + 20}
    doc["states"]["menu"]["perceive"] = [
        {"node": "core.match", "as": "here", "params": {"template": "menu_marker", "region": marker}}]
    close = {"x": CLOSE.x - 10, "y": CLOSE.y - 10, "w": CLOSE.w + 20, "h": CLOSE.h + 20}
    doc["on_unknown"] = [{"id": "recover", "conditions": [
        {"node": "core.match", "as": "x", "params": {"template": "close", "region": close}}],
        "actions": [{"node": "core.click", "params": {"at": "result.x"}}],
        "expect": {"state": "menu", "on_timeout": "continue"}}]
    doc["global_events"][0]["expect"] = {"state": "menu", "timeout_ms": 1000, "on_timeout": "continue"}
    return doc


@pytest.fixture
def api(tmp_path):
    a = Api(tmp_path)
    yield a
    a.host.shutdown()


def test_ui_run_for_toy_replay(api):
    sub = api.bus.subscribe(maxsize=10_000)
    n = 7
    rid = api.post("/api/runs/replay", {"scenario": "toy",
                                        "frames_dir": str(frames(api.tmp_path, n))}).json()["run"]
    wait_for(sub, ended(rid))
    r = api.get("/api/ui/run?scenario=toy&run=latest")
    assert r.status_code == 200, r.text
    doc = r.json()
    run = doc["run"]
    assert run["id"] == rid and run["scenario"] == "toy"
    assert len(run["steps"]) == n
    assert [s["id"] for s in doc["scenario"]["states"]] == list(toy_doc()["states"])
    assert sum(run["dwell_ms"].values()) + run["unknown_ms"] == run["duration_ms"] > 0
    assert run["unknown_ms"] == 0
    assert set(run["dwell_ms"]) == {"menu", "list", "result"}
    # A replay's clock is fake: its times are synthetic, and the log has no wall time.
    assert run["kind"] == "replay" and run["clock"] == "synthetic" and run["wall_start"] is None
    assert run["status"] == "stopped" and run["reason"] == "end of frames"
    assert doc["runs"] == [rid]
    assert doc["versions"] == {**doc["versions"], "live": 1, "going_live": None, "pinned": None,
                               "pending": 0}
    assert doc["scenario"]["version"] == 1 and doc["scenario"]["ref"] == "v1"
    step = run["steps"][0]
    assert step["frame"] == f"run/{rid}/" + step["frame"].rsplit("/", 1)[1]
    assert api.get(f"/frames/{step['frame']}").status_code == 200
    # The same run by id; every contract field is there, present or null.
    assert api.get(f"/api/ui/run?scenario=toy&run={rid}").json() == doc
    declared = contract_fields()
    missing = {f for f in declared if f.count("[]") == 0 and not f.endswith("{}")} - served_fields(doc, declared)
    assert not missing, missing


def test_ui_run_contract_keys_match_doc(tmp_path):
    a = Api(tmp_path / "a")
    try:
        # A richer toy: memory, perceive, recovery; blank frames pause the run on an unknown screen.
        a.auth = Authoring(toy_workspace(tmp_path / "b", rich_doc()), FakeClock())
        a.host = RunnerHost(a.auth, a.bus, FakeClock, a.host.backend_factory)
        a.client = TestClient(create_app(a.auth, TOKEN, PORT, a.host, a.bus), base_url=BASE)
        sub = a.bus.subscribe(maxsize=10_000)
        rid = a.post("/api/runs/replay", {"scenario": "toy", "frames_dir": str(
            frames(tmp_path, 8, screens=("menu", "list", "result", "blank", "blank", "blank", "blank",
                                         "menu")))}).json()["run"]
        wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid and it["status"] == "paused")
        doc = a.get("/api/ui/run?scenario=toy").json()
    finally:
        a.host.shutdown()
    declared = contract_fields()
    served = served_fields(doc, declared)
    assert served - declared == set(), "served but not in the contract"
    assert declared - served == set(), "in the contract but not served"
    run = doc["run"]
    assert run["incidents"] and run["incidents"][0]["kind"] == "unknown_state"
    assert run["incidents"][0]["recovered"] is False
    assert run["unknown_ms"] > 0
    names = {m["key"]: m for m in doc["memory_names"]}
    assert set(names) == {"rounds", "flag.seen", "collection.picked.count"}
    assert names["rounds"]["default"] == 2 and names["flag.seen"]["default"] == 1
    assert set(run["steps"][0]["memory"]) == set(names)


def test_ui_run_refusals(api):
    assert api.get("/api/ui/run?scenario=toy").json()["run"] is None   # no runs yet
    assert api.get("/api/ui/run?scenario=nope").status_code == 404
    assert api.get("/api/ui/run?scenario=toy&run=toy-0042").status_code == 404
    assert api.get("/api/ui/run?scenario=toy&run=..%2Fx").status_code == 404
    assert api.get("/api/ui/run").status_code == 400
    assert api.client.get("/api/ui/run?scenario=toy").status_code == 401


def _ui_app(tmp_path):
    ui = tmp_path / "ui"
    (ui / "api").mkdir(parents=True)
    (ui / "index.html").write_text("<!doctype html><p>local ui</p>", encoding="utf-8")
    (ui / "app.js").write_text("console.log(1)", encoding="utf-8")
    (ui / "api" / "status").write_text("not the api", encoding="utf-8")
    (ui / "api" / "other").write_text("not the api", encoding="utf-8")
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    return create_app(auth, TOKEN, PORT, ui_dir=ui)


def test_ui_dir_served_behind_token(tmp_path):
    client = TestClient(_ui_app(tmp_path), base_url=BASE)
    page = client.get("/", headers=AUTH)
    assert page.status_code == 200 and "local ui" in page.text
    assert client.get("/app.js", headers=AUTH).status_code == 200
    assert client.get("/").status_code == 401
    assert client.get("/app.js").status_code == 401
    assert client.get("/", headers={**AUTH, "Host": f"evil.test:{PORT}"}).status_code == 421
    # The token in the URL becomes the page's cookie, which then opens the files and the API.
    handoff = client.get(f"/?token={TOKEN}", follow_redirects=False)
    assert handoff.status_code == 303
    assert client.get("/").status_code == 200
    assert client.get("/app.js").status_code == 200
    # /api keeps priority over the folder's files; a missing file is the JSON 404.
    assert client.get("/api/status").headers["content-type"].startswith("application/json")
    missing = client.get("/nope.js")
    assert missing.status_code == 404 and missing.json() == {"error": "not found"}
    shadow = client.get("/api/other")   # a file in the folder's api/ is never served
    assert shadow.status_code == 404 and shadow.json() == {"error": "not found"}
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/app.js") as sock:
            sock.receive_text()


def test_ui_dir_flag_parses():
    args = build_parser().parse_args(["serve", "--ui-dir", "somewhere"])
    assert args.ui_dir == Path("somewhere")
    assert build_parser().parse_args(["serve"]).ui_dir is None


def test_serve_refuses_a_missing_ui_dir(tmp_path):
    from playlikeme.daemon import serve
    out = []
    assert serve.run(tmp_path / "ws", 0, 0, out=out.append, ui_dir=tmp_path / "nope") == 1
    assert out == [f"no folder {tmp_path / 'nope'}"]
    assert not (tmp_path / "ws" / "daemon.json").exists()

