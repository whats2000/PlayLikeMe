# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The JSON API over the authoring core and the runner host."""
import base64
import json
import logging
import re
import threading

import pytest
from starlette.testclient import TestClient

from fixtures.toy import BUTTONS, render
from fixtures.workspace import incident_folder, toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon.app import create_app
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.host import RunnerHost
from playlikeme.frame import Frame
from playlikeme.imageio import write_image

from test_authoring_drafts import yaml_with
from test_daemon_host import FailingBackend, endless_backend, ended, frames, wait_for

PORT = 47615
TOKEN = "t0ken-for-tests"
BASE = f"http://127.0.0.1:{PORT}"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
GO0 = BUTTONS["list"]["go0"]
BOX = [GO0.x, GO0.y, GO0.w, GO0.h]
SHA = re.compile(r"[0-9a-f]{40}")


class Api:
    def __init__(self, tmp_path, backend_factory=endless_backend):
        self.tmp_path = tmp_path
        self.auth = Authoring(toy_workspace(tmp_path), FakeClock())
        self.bus = Bus()
        self.host = RunnerHost(self.auth, self.bus, FakeClock, backend_factory)
        self.client = TestClient(create_app(self.auth, TOKEN, PORT, self.host, self.bus), base_url=BASE)

    def get(self, path):
        return self.client.get(path, headers=AUTH)

    def post(self, path, body=None):
        return self.client.post(path, headers=AUTH, json={} if body is None else body)

    def put(self, path, body):
        return self.client.put(path, headers=AUTH, json=body)

    def propose(self, threshold=0.85):
        r = self.post("/api/scenarios/toy/drafts",
                      {"patch": {"toy.yaml": {"text": yaml_with(go_threshold=threshold)}}, "reason": "tune"})
        assert r.status_code == 200, r.text
        return r.json()["ref"]

    def bundle(self, name="toy-000001-stuck"):
        d = incident_folder(self.auth.ws, name)
        (d / "incident.json").write_text(json.dumps({"scenario_id": "toy"}), encoding="utf-8")
        write_image(d / "frames" / "000003.png", render("list"))
        return f"incident/{name}/3"


@pytest.fixture
def api(tmp_path):
    a = Api(tmp_path)
    yield a
    a.host.shutdown()


def test_status_lists_toy_scenario(api):
    r = api.get("/api/status")
    assert r.status_code == 200
    [s] = r.json()
    assert s["id"] == "toy"
    assert s["live"] == {"live": 1, "going_live": None, "pinned": None}
    assert (s["run"], s["run_status"], s["reason"], s["summary"]) == (None, None, None, None)


def test_status_shows_the_host_run_error(tmp_path):
    release = threading.Event()
    release.set()
    api = Api(tmp_path, lambda target: FailingBackend(release))
    sub = api.bus.subscribe()
    rid = api.post("/api/runs", {"scenario": "toy", "target": "tab", "mode": "observe"}).json()["run"]
    wait_for(sub, ended(rid))
    [s] = api.get("/api/status").json()
    assert (s["run"], s["run_status"], s["reason"]) == (rid, "error", "capture broke on frame 3")
    api.host.shutdown()


def test_status_and_run_items_name_the_hosted_runs_mode(tmp_path):
    api = Api(tmp_path)
    sub = api.bus.subscribe()
    assert api.get("/api/status").json()[0]["mode"] is None
    rid = api.post("/api/runs", {"scenario": "toy", "target": "tab", "mode": "safe"}).json()["run"]
    item, _ = wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid)
    assert item["mode"] == "safe"
    [s] = api.get("/api/status").json()
    assert (s["run"], s["mode"]) == (rid, "safe")
    api.host.shutdown()


def test_status_and_run_serve_a_paused_runs_reason_in_every_language(tmp_path):
    from test_daemon_host import StallingBackend
    api = Api(tmp_path, lambda target: StallingBackend())
    sub = api.bus.subscribe()
    rid = api.post("/api/runs", {"scenario": "toy", "target": "tab", "mode": "observe"}).json()["run"]
    item, _ = wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid and it["status"] == "paused")
    assert set(item["reasons"]) == {"en", "zh-TW", "zh-CN", "ja", "ko"}
    [s] = api.get("/api/status").json()
    assert s["reason"] == item["reason"] and s["reasons"] == item["reasons"]
    assert api.get(f"/api/ui/run?scenario=toy&run={rid}").json()["run"]["reasons"] == item["reasons"]
    api.host.shutdown()


def test_status_has_no_reasons_without_a_hosted_run(api):
    assert api.get("/api/status").json()[0]["reasons"] is None


def test_propose_verify_go_live_round_trip(api):
    sub = api.bus.subscribe()
    ref = api.propose()
    assert ref == "draft/1"
    assert wait_for(sub, lambda it: it["type"] == "pending")[0] == {"type": "pending", "count": 1}
    [p] = api.get("/api/pending").json()
    assert p["scenario"] == "toy" and p["draft"]["n"] == 1 and p["draft"]["state"] == "pending"
    v = api.post("/api/scenarios/toy/drafts/1/verify")
    assert v.status_code == 200, v.text
    assert v.json()["draft"] == "draft/1" and v.json()["thresholds"][0]["after"] == 0.85
    r = api.post("/api/scenarios/toy/go-live", {"ref": "draft/1"})
    assert r.status_code == 200, r.text
    assert r.json() == {"live": 2, "going_live": None, "pinned": None}
    assert wait_for(sub, lambda it: it["type"] == "live")[0] == \
        {"type": "live", "scenario": "toy", "live": 2, "going_live": None, "pinned": None}
    assert wait_for(sub, lambda it: it["type"] == "pending" and it["count"] == 0)
    versions = api.get("/api/scenarios/toy/versions").json()
    assert [v["n"] for v in versions] == [1, 2] and versions[1]["draft"] == 1
    assert set(versions[1]) == {"n", "author", "reason", "draft", "at", "same_as"}
    assert versions[1]["same_as"] is None
    assert versions[1]["author"] == {"kind": "author", "name": "panel"} and versions[1]["at"]
    [d] = api.get("/api/scenarios/toy/drafts").json()
    assert (d["n"], d["state"], d["author"]) == (1, "live", {"kind": "author", "name": "panel"})
    assert d["verify"]["draft"] == "draft/1"


def test_patch_bytes_travel_as_text_base64_or_null(api):
    ref = api.post("/api/scenarios/toy/drafts", {"patch": {
        "notes/a.txt": {"base64": base64.b64encode(b"\x00\x01").decode()}}, "reason": "add"}).json()["ref"]
    assert ref == "draft/1"
    r = api.post("/api/scenarios/toy/drafts", {"patch": {"toy.yaml": {"hex": "00"}}, "reason": "x"})
    assert r.status_code == 400 and set(r.json()) == {"error"}
    r = api.post("/api/scenarios/toy/drafts", {"patch": {"toy.yaml": None}, "reason": "drop"})
    assert r.status_code == 400 and set(r.json()) == {"error"}  # the scenario no longer loads


def test_store_error_is_a_sentence(api):
    r = api.post("/api/scenarios/toy/go-live", {"ref": "draft/9"})
    assert 400 <= r.status_code < 500
    body = r.json()
    assert set(body) == {"error"} and body["error"] and "\n" not in body["error"]
    for word in ("Traceback", "git", "commit", "refs/"):
        assert word not in body["error"]


def test_store_plumbing_failure_is_generic_and_logged(api, monkeypatch, caplog):
    from playlikeme.store.git import StoreBroken

    def broken(*a, **kw):
        raise StoreBroken("git rev-list failed: fatal: bad object " + "a" * 40)
    monkeypatch.setattr(api.auth, "versions", broken)
    with caplog.at_level(logging.ERROR, logger="playlikeme.daemon.api"):
        r = api.get("/api/scenarios/toy/versions")
    assert r.status_code == 500 and r.json() == {"error": "the scenario store failed"}
    rec = next(rec for rec in caplog.records if rec.name == "playlikeme.daemon.api")
    assert rec.exc_info and "bad object" in str(rec.exc_info[1])


def test_store_wrapper_raises_store_broken(tmp_path):
    from playlikeme.store.git import Git, StoreBroken
    with pytest.raises(StoreBroken):
        Git().run(tmp_path, "rev-parse", "refs/heads/nope")


def test_user_errors_with_store_words_stay_sentences(api):
    r = api.post("/api/scenarios/toy/go-live", {"ref": "commit"})
    assert r.status_code == 400 and r.json() == {"error": "cannot go live with commit"}
    r = api.post("/api/scenarios/toy/drafts", {"patch": {"../commit.txt": {"text": "x"}}, "reason": "x"})
    assert r.status_code == 400 and r.json() == {"error": "not a path inside the scenario: ../commit.txt"}
    r = api.get("/api/scenarios/branchy/versions")
    assert r.status_code == 404 and r.json() == {"error": "no scenario branchy"}


def test_git_missing_says_how_to_fix_it(api, monkeypatch):
    from playlikeme.store.git import GitMissing

    def missing(*a, **kw):
        raise GitMissing("git is not installed or not on PATH")
    monkeypatch.setattr(api.auth, "versions", missing)
    r = api.get("/api/scenarios/toy/versions")
    assert r.status_code == 503
    assert r.json() == {"error": "PlayLikeMe needs git to keep scenario versions; install git and restart"}


def test_run_mode_is_required(api):
    r = api.post("/api/runs", {"scenario": "toy", "target": "tab"})
    assert r.status_code == 400 and r.json() == {"error": "mode is required: observe, safe or live"}
    assert api.host.runs() == []


def test_missing_draft_is_404(api):
    assert api.post("/api/scenarios/toy/drafts/9/verify").status_code == 404
    r = api.post("/api/scenarios/toy/drafts/9/reject", {"note": "no", "marks": []})
    assert r.status_code == 404 and r.json() == {"error": "toy has no draft/9"}


class BrokenBus(Bus):
    def publish(self, item):
        raise RuntimeError("bus is down")


def test_publish_failure_does_not_fail_the_change(tmp_path, caplog):
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    client = TestClient(create_app(auth, TOKEN, PORT, None, BrokenBus()), base_url=BASE)
    with caplog.at_level(logging.ERROR, logger="playlikeme.daemon.api"):
        r = client.post("/api/scenarios/toy/pin", headers=AUTH, json={"version": 1})
    assert r.status_code == 200 and r.json()["pinned"] == 1
    assert auth.pinned("toy") == 1
    assert any("bus is down" in str(rec.exc_info[1]) for rec in caplog.records if rec.exc_info)


def test_bad_body_is_a_sentence(api):
    r = api.client.post("/api/scenarios/toy/go-live", headers=AUTH, content=b"not json")
    assert r.status_code == 400 and set(r.json()) == {"error"}
    r = api.post("/api/scenarios/toy/go-live", {})
    assert r.status_code == 400 and r.json() == {"error": "missing field ref"}


def _clean(text, what):
    assert not SHA.search(text), what
    assert '"commit"' not in text, what


def test_no_commit_ids_in_api(api):
    sub = api.bus.subscribe(maxsize=10_000)
    frame = api.bundle()
    posts = [("/api/scenarios/toy/drafts", {"patch": {"toy.yaml": {"text": yaml_with(go_threshold=0.85)}},
                                            "reason": "tune"}),
             ("/api/scenarios/toy/drafts/1/verify", {}),
             ("/api/scenarios/toy/go-live", {"ref": "draft/1"}),
             ("/api/scenarios/toy/pin", {"version": 2}),
             ("/api/scenarios/toy/unpin", {}),
             ("/api/scenarios/toy/drafts", {"patch": {"toy.yaml": {"text": yaml_with(go_threshold=0.8)}},
                                            "reason": "tune"}),
             ("/api/marks", {"scenario": "toy", "frame": frame, "box": BOX,
                             "label": "should_match", "template": "go"}),
             ("/api/handoffs", {"incident": "toy-000001-stuck", "note": "n", "marks": []})]
    for path, body in posts:
        r = api.post(path, body)
        assert r.status_code == 200, (path, r.text)
        _clean(r.text, path)
    rid = api.post("/api/runs/replay", {"scenario": "toy",
                                        "frames_dir": str(frames(api.tmp_path, 3))}).json()["run"]
    _, seen = wait_for(sub, ended(rid))
    assert {it["type"] for it in seen} >= {"pending", "live", "run", "step"}
    for item in seen:
        _clean(json.dumps(item), item)
    paths = ["/api/status", "/api/scenarios/toy?ref=live", "/api/scenarios/toy?ref=v1",
             "/api/scenarios/toy?ref=draft/2", "/api/scenarios/toy/versions", "/api/scenarios/toy/drafts",
             f"/api/runs/{rid}/steps/0", "/api/incidents/toy-000001-stuck", "/api/scenarios/toy/samples/go",
             "/api/pending", "/api/handoffs", "/api/ui/run?scenario=toy"]
    for path in paths:
        r = api.get(path)
        assert r.status_code == 200, (path, r.text)
        assert r.json(), path
        _clean(r.text, path)


def test_replay_route_starts_a_run(api):
    sub = api.bus.subscribe()
    r = api.post("/api/runs/replay", {"scenario": "toy", "frames_dir": str(frames(api.tmp_path, 4))})
    assert r.status_code == 200, r.text
    rid = r.json()["run"]
    end, _ = wait_for(sub, ended(rid))
    assert end["status"] == "stopped"
    step = api.get(f"/api/runs/{rid}/steps/3")
    assert step.status_code == 200 and step.json()["run"] == rid and step.json()["seq"] == 3
    assert api.get(f"/api/runs/{rid}/steps/99").status_code == 404
    assert api.post(f"/api/runs/{rid}/hold").status_code == 200  # an ended run is left as it is
    assert api.post("/api/runs/nope/stop").status_code == 404


def test_run_control_routes(api):
    sub = api.bus.subscribe()
    rid = api.post("/api/runs", {"scenario": "toy", "target": "tab", "mode": "observe"}).json()["run"]
    assert api.post(f"/api/runs/{rid}/hold").status_code == 200
    wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid and it["status"] == "held")
    assert api.post(f"/api/runs/{rid}/resume").status_code == 200
    assert api.post(f"/api/runs/{rid}/stop").status_code == 200
    assert wait_for(sub, ended(rid))[0]["status"] == "stopped"


def test_pin_unpin_and_reject_publish(api):
    sub = api.bus.subscribe()
    r = api.post("/api/scenarios/toy/pin", {"version": 1})
    assert r.status_code == 200 and r.json()["pinned"] == 1
    assert wait_for(sub, lambda it: it["type"] == "live")[0]["pinned"] == 1
    assert api.post("/api/scenarios/toy/unpin").json()["pinned"] is None
    assert wait_for(sub, lambda it: it["type"] == "live")[0]["pinned"] is None
    api.propose()
    r = api.post("/api/scenarios/toy/drafts/1/reject", {"note": "no", "marks": []})
    assert r.status_code == 200, r.text
    wait_for(sub, lambda it: it["type"] == "pending" and it["count"] == 0)
    assert api.get("/api/pending").json() == []


def test_handoff_route_records_scenario_and_bounds_context(api):
    frame = api.bundle()
    mark = {"frame": frame, "box": BOX, "label": "should_match", "template": "go"}
    r = api.post("/api/handoffs", {"note": "look", "marks": [mark], "scenario": "toy",
                                   "context": {"view": "graph"}, "prompt": "p"})
    assert r.status_code == 200 and r.json() == {"id": 1}
    [h] = api.get("/api/handoffs").json()
    assert (h["scenario"], h["incident"], h["context"], h["prompt"]) == ("toy", None, {"view": "graph"}, "p")
    assert h["marks"] == [mark] and h["state"] == "new"
    r = api.post("/api/handoffs", {"note": "n", "marks": [], "context": {"blob": "x" * (256 * 1024)}})
    assert r.status_code == 400 and r.json() == {"error": "the context is over 256 KB"}
    r = api.post("/api/handoffs", {"incident": "toy-000001-stuck", "note": "n", "marks": [], "scenario": "other"})
    assert r.status_code == 400 and r.json() == {"error": "incident toy-000001-stuck is about toy, not other"}
    r = api.post("/api/handoffs", {"note": "n", "marks": [{**mark, "label": "maybe"}], "scenario": "toy"})
    assert r.status_code == 400 and set(r.json()) == {"error"}


def test_samples_route_lists_marked_samples(api):
    frame = api.bundle()
    r = api.post("/api/marks", {"scenario": "toy", "frame": frame, "box": BOX,
                                "label": "should_match", "template": "go"})
    assert r.status_code == 200, r.text
    assert set(r.json()) == {"id", "label", "box", "source", "added", "origin"}
    [s] = api.get("/api/scenarios/toy/samples/go").json()
    assert s["sample"]["origin"] == frame and s["sample"]["box"] == BOX and s["score"] > 0.5


def test_unknown_scenario_404(api):
    for path in ("/api/scenarios/nope", "/api/scenarios/nope/versions", "/api/scenarios/nope/drafts",
                 "/api/scenarios/nope/samples/go", "/api/incidents/nope", "/api/runs/toy-0099/steps/0",
                 "/api/no-such-route"):
        r = api.get(path)
        assert r.status_code == 404 and set(r.json()) == {"error"}, path
    assert api.post("/api/scenarios/nope/go-live", {"ref": "v1"}).status_code == 404


def test_path_escape_refused(api):
    for path in ("/api/scenarios/..%2Fx", "/api/scenarios/..%2F..%2Fws", "/api/scenarios/toy/samples/..%2F..",
                 "/api/incidents/..%2Fx"):
        r = api.get(path)
        assert r.status_code == 404 and set(r.json()) == {"error"}, path


# -- debug Chrome tabs ---------------------------------------------------------

def _targets(monkeypatch, result):
    """Fake the debug Chrome's tab listing; record the port it was asked about."""
    from playlikeme.backends.cdp import chrome
    asked = []

    def listing(port):
        asked.append(port)
        if isinstance(result, Exception):
            raise result
        return result
    monkeypatch.setattr(chrome, "list_targets", listing)
    return asked


def test_targets_lists_page_tabs_on_the_daemons_chrome_port(tmp_path, monkeypatch):
    asked = _targets(monkeypatch, [
        {"id": "A1", "type": "page", "title": "Example Game", "url": "https://example.test/play",
         "webSocketDebuggerUrl": "ws://127.0.0.1:9444/devtools/page/A1"},
        {"id": "W1", "type": "service_worker", "title": "sw", "url": "https://example.test/sw.js"},
        {"id": "B2", "type": "page", "title": "New Tab", "url": "chrome://newtab/"},
    ])
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    client = TestClient(create_app(auth, TOKEN, PORT, chrome_port=9444), base_url=BASE)
    r = client.get("/api/targets", headers=AUTH)
    assert r.status_code == 200, r.text
    assert r.json() == [{"id": "A1", "title": "Example Game", "url": "https://example.test/play"},
                        {"id": "B2", "title": "New Tab", "url": "chrome://newtab/"}]
    assert asked == [9444]


def test_targets_default_to_the_cli_chrome_port(api, monkeypatch):
    from playlikeme.backends.cdp import chrome
    asked = _targets(monkeypatch, [])
    assert api.get("/api/targets").json() == []
    assert asked == [chrome.DEFAULT_PORT]


def test_targets_without_a_debug_chrome_is_a_sentence(api, monkeypatch):
    from playlikeme.backends.cdp.transport import CdpError
    _targets(monkeypatch, CdpError("no Chrome on debug port 9333; start one with: playlikeme chrome "
                                   "(connection refused)"))
    r = api.get("/api/targets")
    assert r.status_code == 503
    assert r.json() == {"error": "no Chrome on debug port 9333; start one with: playlikeme chrome "
                                 "(connection refused)"}


def test_targets_need_the_token(api, monkeypatch):
    asked = _targets(monkeypatch, [])
    r = api.client.get("/api/targets")
    assert r.status_code in (401, 403)
    assert asked == []


def test_changes_route_shape_matches_the_contract(api):
    ref = api.propose(0.8)
    r = api.get("/api/scenarios/toy/drafts/1/changes?lang=zh-TW")
    assert r.status_code == 200, r.text
    doc = r.json()
    assert (doc["draft"], doc["ref"], doc["stale"], doc["against"]) == (1, ref, False, {"ref": "live", "version": 1})
    assert doc["title"] == "tune" and doc["why"] is None and doc["verify"] is None and doc["places"] == ["list"]
    c = doc["changes"][0]
    assert c["n"] == 1 and c["kind"] == "changed" and c["scope"] == "node" and c["hits"] is None
    assert c["fields"][0]["label"] == "比對門檻" and "0.8" in c["summary"]["text"]


def test_changes_route_404_for_unknown_draft_and_400_for_language(api):
    api.propose()
    assert api.get("/api/scenarios/toy/drafts/9/changes").status_code == 404
    r = api.get("/api/scenarios/toy/drafts/1/changes?lang=xx")
    assert r.status_code == 400 and "language" in r.json()["error"]
    assert api.get("/api/scenarios/toy/drafts/1/changes").json()["changes"][0]["summary"]["text"].startswith("Image visible")


def test_changes_route_needs_the_token(api):
    api.propose()
    assert api.client.get("/api/scenarios/toy/drafts/1/changes").status_code == 401
    assert api.client.post("/api/scenarios/toy/drafts/1/restore", json={}).status_code == 401


def test_restore_route_returns_ok_and_publishes_pending(api):
    api.propose()
    sub = api.bus.subscribe()
    assert api.post("/api/scenarios/toy/drafts/1/reject", {"note": ""}).status_code == 200
    wait_for(sub, lambda it: it["type"] == "pending" and it["count"] == 0)
    r = api.post("/api/scenarios/toy/drafts/1/restore")
    assert r.status_code == 200 and r.json() == {"ok": True}
    wait_for(sub, lambda it: it["type"] == "pending" and it["count"] == 1)
    assert [d["state"] for d in api.get("/api/scenarios/toy/drafts").json()] == ["pending"]


def test_restore_route_refuses_a_pending_draft_and_unknown_draft(api):
    api.propose()
    r = api.post("/api/scenarios/toy/drafts/1/restore")
    assert r.status_code >= 400 and "pending" in r.json()["error"]
    assert api.post("/api/scenarios/toy/drafts/7/restore").status_code == 404


def test_go_live_then_rollback_then_restore_flow(api):
    api.propose()
    assert api.post("/api/scenarios/toy/go-live", {"ref": "draft/1"}).status_code == 200
    assert api.post("/api/scenarios/toy/go-live", {"ref": "v1"}).status_code == 200
    states = lambda: [d["state"] for d in api.get("/api/scenarios/toy/drafts").json()]  # noqa: E731
    assert states() == ["superseded"]
    assert api.post("/api/scenarios/toy/drafts/1/restore").status_code == 200
    assert states() == ["pending"]
    vs = api.get("/api/scenarios/toy/versions").json()
    assert len(vs) == 3  # history only grows
    assert vs[2]["same_as"] == 1   # the rollback names the version it repeats


def test_health_reports_running_and_disk_version(api):
    r = api.get("/api/health")
    assert r.status_code == 200, r.text
    assert r.json() == {"version": "0.1.0", "disk_version": "0.1.0"}


def test_health_sees_a_newer_disk_version(api, tmp_path, monkeypatch):
    from playlikeme.daemon import api as daemon_api
    src = tmp_path / "newer_init.py"
    src.write_text('"""x"""\n\n__version__ = "0.2.0"\n', encoding="utf-8")
    monkeypatch.setattr(daemon_api, "VERSION_FILE", src)
    assert api.get("/api/health").json() == {"version": "0.1.0", "disk_version": "0.2.0"}


def test_health_disk_version_is_null_when_unreadable(api, tmp_path, monkeypatch):
    from playlikeme.daemon import api as daemon_api
    monkeypatch.setattr(daemon_api, "VERSION_FILE", tmp_path / "missing.py")
    assert api.get("/api/health").json() == {"version": "0.1.0", "disk_version": None}


def test_health_needs_the_token(api):
    assert api.client.get("/api/health").status_code == 401


def test_frames_a_draft_references_are_kept_with_their_run(api):
    run = api.auth.ws.new_run("toy")
    fid = run.frames.put(Frame(image=render("list"), t_ms=0, seq=1))
    run.log.close()
    r = api.post("/api/frames/keep", {"refs": [f"run/{run.id}/{fid}", "incident/toy-000001-stuck/3", f"run/{run.id}/{'0' * 16}"]})
    assert r.status_code == 200, r.text
    assert r.json() == {"kept": 1}
    held = json.loads((run.dir / "frames" / "held.json").read_text(encoding="utf-8"))["held"]
    assert held == [fid]
    assert api.post("/api/frames/keep", {"refs": "run/x"}).status_code == 400
    assert api.post("/api/frames/keep", {"refs": [3]}).status_code == 400


def _a_mark(api, frame=None, label="should_match"):
    frame = frame or api.bundle()
    r = api.post("/api/marks", {"scenario": "toy", "frame": frame, "box": BOX, "label": label, "template": "go"})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_marks_route_lists_a_templates_marks_flat(api):
    mid = _a_mark(api)
    [m] = api.get("/api/scenarios/toy/marks/go").json()
    assert set(m) == {"id", "label", "frame", "origin", "box", "source", "from", "at", "score", "bar",
                      "archived", "archived_at", "relabelled_at"}
    assert m["id"] == mid and m["from"] == {"kind": "author", "handoff": None, "draft": None}
    assert m["frame"] == f"mark/toy/go/{mid.rpartition('-')[0]}" and m["bar"] == 0.9 and m["score"] > 0.5
    assert m["archived"] is False
    png = api.get("/frames/" + m["frame"])
    assert png.status_code == 200 and png.headers["content-type"] == "image/png"
    assert api.get("/api/scenarios/toy/marks/ok").json() == []
    assert api.get("/api/scenarios/toy/marks/..%2F..").status_code == 404


def test_marks_relabel_archive_take_back_and_delete(api):
    mid = _a_mark(api)
    one = lambda: api.get("/api/scenarios/toy/marks/go").json()[0]  # noqa: E731
    assert api.put("/api/scenarios/toy/marks", {"template": "go", "mark": mid, "label": "look_alike"}).json() == {"ok": True}
    assert one()["label"] == "look_alike" and one()["relabelled_at"]
    r = api.post("/api/scenarios/toy/marks/delete", {"template": "go", "mark": mid})
    assert r.status_code == 400 and "not archived" in r.json()["error"]
    assert api.put("/api/scenarios/toy/marks", {"template": "go", "mark": mid, "archived": True}).json() == {"ok": True}
    assert one()["archived"] is True and one()["archived_at"]
    assert api.put("/api/scenarios/toy/marks", {"template": "go", "mark": mid, "archived": False}).json() == {"ok": True}
    assert one()["archived"] is False
    api.put("/api/scenarios/toy/marks", {"template": "go", "mark": mid, "archived": True})
    frame = one()["frame"]
    assert api.post("/api/scenarios/toy/marks/delete", {"template": "go", "mark": mid}).json() == {"ok": True}
    assert api.get("/api/scenarios/toy/marks/go").json() == []
    assert api.get("/frames/" + frame).status_code == 404


def test_marks_routes_refuse_what_is_not_there(api):
    mid = _a_mark(api)
    for body, code in [({"template": "go", "mark": "nope-0", "archived": True}, 404),
                       ({"template": "go", "mark": mid, "label": "maybe"}, 400),
                       ({"template": "../go", "mark": mid, "archived": True}, 400),
                       ({"template": "go", "mark": mid}, 400),
                       ({"template": "go", "mark": mid, "archived": "yes"}, 400)]:
        r = api.put("/api/scenarios/toy/marks", body)
        assert r.status_code == code and set(r.json()) == {"error"}, body
    assert api.post("/api/scenarios/toy/marks/delete", {"template": "go", "mark": "nope-0"}).status_code == 404
    assert api.put("/api/scenarios/nope/marks", {"template": "go", "mark": mid, "archived": True}).status_code == 404


def test_a_box_marked_again_comes_back_from_the_archive(api):
    frame = api.bundle()
    mid = _a_mark(api, frame)
    api.put("/api/scenarios/toy/marks", {"template": "go", "mark": mid, "archived": True})
    r = api.post("/api/handoffs", {"note": "look", "scenario": "toy", "marks": [
        {"frame": frame, "box": BOX, "label": "look_alike", "template": "go"}]})
    assert r.status_code == 200, r.text
    [m] = api.get("/api/scenarios/toy/marks/go").json()
    assert m["id"] == mid and m["archived"] is False and m["archived_at"] is None
    assert m["label"] == "look_alike" and m["from"] == {"kind": "handoff", "handoff": r.json()["id"], "draft": None}


def test_each_change_to_a_templates_marks_is_told_to_every_panel(api):
    sub = api.bus.subscribe()
    told = {"type": "marks", "scenario": "toy", "template": "go"}
    is_marks = lambda it: it["type"] == "marks"  # noqa: E731
    frame = api.bundle()
    mid = _a_mark(api, frame)
    assert wait_for(sub, is_marks)[0] == told
    api.put("/api/scenarios/toy/marks", {"template": "go", "mark": mid, "archived": True})
    assert wait_for(sub, is_marks)[0] == told
    api.post("/api/handoffs", {"note": "look", "scenario": "toy", "marks": [
        {"frame": frame, "box": BOX, "label": "look_alike", "template": "go"}]})
    assert wait_for(sub, is_marks)[0] == told
    api.post("/api/handoffs", {"note": "no marks", "scenario": "toy"})
    api.put("/api/scenarios/toy/marks", {"template": "go", "mark": mid, "archived": True})
    item, seen = wait_for(sub, is_marks)
    assert item == told and sum(map(is_marks, seen)) == 1   # a handoff without marks tells nothing
    api.post("/api/scenarios/toy/marks/delete", {"template": "go", "mark": mid})
    assert wait_for(sub, is_marks)[0] == told
    api.propose()
    api.post("/api/scenarios/toy/drafts/1/reject", {"note": "no", "marks": [
        {"frame": frame, "box": BOX, "label": "look_alike", "template": "go"}]})
    assert wait_for(sub, is_marks)[0] == told
