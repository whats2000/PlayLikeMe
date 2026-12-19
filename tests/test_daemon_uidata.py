# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""GET /api/ui/run: one run in the shape the panel needs, checked against
docs/ui-data-contract.md; and --ui-dir, a local UI served behind the token."""
import json
import re
import time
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
from playlikeme.engine.runlog import RunLog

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



# -- fix round 1 ---------------------------------------------------------------

def rich_api(tmp_path) -> Api:
    a = Api(tmp_path / "a")
    a.auth = Authoring(toy_workspace(tmp_path / "b", rich_doc()), FakeClock())
    a.host = RunnerHost(a.auth, a.bus, FakeClock, a.host.backend_factory)
    a.client = TestClient(create_app(a.auth, TOKEN, PORT, a.host, a.bus), base_url=BASE)
    return a


def _replay_until_paused(a: Api, frames_dir) -> str:
    sub = a.bus.subscribe(maxsize=10_000)
    rid = a.post("/api/runs/replay", {"scenario": "toy", "frames_dir": str(frames_dir)}).json()["run"]
    wait_for(sub, lambda it: it["type"] == "run" and it["run"] == rid and it["status"] == "paused")
    assert a.post(f"/api/runs/{rid}/stop").status_code == 200
    wait_for(sub, ended(rid))
    return rid


def test_incidents_match_their_own_run(tmp_path):
    """Every replay's clock starts at 0: two replays that pause on the same seq and kind
    would look alike by time. The bundle records its run, so each run lists its own."""
    a = rich_api(tmp_path)
    blank4 = ("blank",) * 4
    try:
        one = _replay_until_paused(a, frames(tmp_path, 8, "f1", ("menu", "list", "result") + blank4 + ("menu",)))
        two = _replay_until_paused(a, frames(tmp_path, 8, "f2", ("list", "result", "menu") + blank4 + ("list",)))
        first = a.get(f"/api/ui/run?scenario=toy&run={one}").json()["run"]["incidents"]
        second = a.get(f"/api/ui/run?scenario=toy&run={two}").json()["run"]["incidents"]
        assert len(first) == 1 and len(second) == 1 and first[0]["id"] != second[0]["id"]
        assert first[0]["seq"] == second[0]["seq"] and first[0]["kind"] == second[0]["kind"]
        info = a.auth.ws.incidents_dir / second[0]["id"] / "incident.json"
        assert json.loads(info.read_text(encoding="utf-8"))["run"] == two
        # A bundle written before runs were recorded still matches by its pause line.
        old = json.loads(info.read_text(encoding="utf-8"))
        del old["run"]
        info.write_text(json.dumps(old), encoding="utf-8")
        again = a.get(f"/api/ui/run?scenario=toy&run={two}").json()["run"]["incidents"]
        assert [i["id"] for i in again] == [second[0]["id"]]
    finally:
        a.host.shutdown()


N_STEPS = 9000


def _decisions() -> list[dict]:
    cond = {"node": "core.match", "as": "x", "check": "false", "value": "None", "score": 0.41,
            "bar": 0.8, "region": [10, 20, 30, 40]}
    return [{"event_id": f"event_{e}", "kind": "screen", "outcome": "blocked", "blocker": 0,
             "conditions": [dict(cond, index=i) for i in range(3)]} for e in range(10)]


def _long_run(auth: Authoring) -> str:
    """A 9000-step log, as a long real run writes it: mostly steps where nothing happens."""
    rid = "toy-0001"
    d = auth.ws.runs_dir / rid
    d.mkdir(parents=True)
    decisions = _decisions()
    states = ("menu", "list", "result")
    with (d / "log.jsonl").open("w", encoding="utf-8") as f:
        for i in range(N_STEPS):
            state = states[(i // 100) % 3]
            fired = ["event_0"] if i % 250 == 0 else []
            f.write(json.dumps({"t_ms": 100 * i, "seq": i, "state": state, "fired": fired, "refused": [],
                                "status": "running", "pause": None, "frame": None, "decisions": decisions,
                                "swapped": False, "values": {}, "version": None}) + "\n")
    for k in range(30):   # a full incidents folder, none of them this run's
        b = auth.ws.incidents_dir / f"toy-{k:06d}-stuck"
        b.mkdir(parents=True)
        (b / "incident.json").write_text(json.dumps({
            "kind": "stuck", "reason": "r", "mode": "observe", "scenario_id": "toy", "run": "toy-0099",
            "trace": [{"t_ms": 0, "seq": k, "kind": "pause"}]}), encoding="utf-8")
    return rid


def test_long_run_is_compact_and_read_once(api, monkeypatch):
    rid = _long_run(api.auth)
    reads = []
    for name in ("read", "read_brief"):
        def counting(path, *a, real=getattr(RunLog, name), **k):
            reads.append(path)
            return real(path, *a, **k)
        monkeypatch.setattr(RunLog, name, staticmethod(counting))
    started = time.perf_counter()
    r = api.get(f"/api/ui/run?scenario=toy&run={rid}")
    took = time.perf_counter() - started
    assert r.status_code == 200, r.text
    assert len(r.content) < 5_000_000, len(r.content)
    assert took < 3, took
    assert len(reads) == 1
    run = r.json()["run"]
    assert len(run["steps"]) == N_STEPS and run["incidents"] == []
    # Full rules only where something happened; the rest come from /api/runs/{run}/steps/{seq}.
    eventful = [s["seq"] for s in run["steps"] if s["rules"] is not None]
    assert 0 in eventful and 100 in eventful and 250 in eventful and 1 not in eventful
    assert all(s["swapped"] is False for s in run["steps"])
    # Not hosted here, and its log does not end stopped: not shown as running.
    assert run["status"] is None and run["reason"] == "not running in this daemon"


def test_daemon_paths_ignore_case_in_ui_dir(tmp_path):
    client = TestClient(_ui_app(tmp_path), base_url=BASE)
    for path in ("/API/other", "/Api/status", "/FRAMES/x", "/MCP"):
        r = client.get(path, headers=AUTH)
        assert r.status_code == 404 and r.json() == {"error": "not found"}, path


def _run_with(auth: Authoring, rid: str, steps: list[tuple[str | None, str | None, bool]]) -> None:
    """A run log of (state, frame id, keep the frame file) steps."""
    from fixtures.toy import render
    from playlikeme.imageio import write_image
    d = auth.ws.runs_dir / rid
    (d / "frames").mkdir(parents=True)
    with (d / "log.jsonl").open("w", encoding="utf-8") as f:
        for i, (state, fid, keep) in enumerate(steps):
            f.write(json.dumps({"t_ms": 100 * i, "seq": i, "state": state, "fired": [], "refused": [],
                                "status": "running", "pause": None, "frame": fid, "decisions": [],
                                "swapped": False, "values": {}, "version": None}) + "\n")
            if fid and keep:
                write_image(d / "frames" / f"{fid}.png", render("menu"))


def test_state_frames_name_each_states_latest_kept_frame(api):
    _run_with(api.auth, "toy-0001", [("menu", "aaaaaaaaaaaaaaa1", True), ("list", "aaaaaaaaaaaaaaa2", True),
                                     ("result", "aaaaaaaaaaaaaaa3", True)])
    _run_with(api.auth, "toy-0002", [("list", "bbbbbbbbbbbbbbb1", True), ("list", None, False),
                                     ("result", "bbbbbbbbbbbbbbb2", False), (None, "bbbbbbbbbbbbbbb3", True)])
    r = api.get("/api/scenarios/toy/state-frames")
    assert r.status_code == 200, r.text
    got = r.json()
    # The newest run wins; a frame whose file is gone does not count; unknown screens are not a state.
    assert got == {
        "menu": {"frame": "run/toy-0001/aaaaaaaaaaaaaaa1", "run": "toy-0001", "seq": 0},
        "list": {"frame": "run/toy-0002/bbbbbbbbbbbbbbb1", "run": "toy-0002", "seq": 0},
        "result": {"frame": "run/toy-0001/aaaaaaaaaaaaaaa3", "run": "toy-0001", "seq": 2},
    }
    assert api.get(f"/frames/{got['list']['frame']}").status_code == 200
    assert api.get("/api/scenarios/nope/state-frames").status_code == 404


def test_state_frames_empty_without_runs(api):
    assert api.get("/api/scenarios/toy/state-frames").json() == {}


def test_a_logged_stop_shows_its_reason_without_the_host(api):
    _run_with(api.auth, "toy-0001", [("menu", None, False)])
    f = api.auth.ws.runs_dir / "toy-0001" / "log.jsonl"
    last = json.loads(f.read_text(encoding="utf-8").splitlines()[-1])
    f.write_text(f.read_text(encoding="utf-8") + json.dumps(
        {**last, "seq": 1, "status": "stopped", "stop": "the daily count is used up"}) + "\n", encoding="utf-8")
    run = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]
    assert run["status"] == "stopped" and run["reason"] == "the daily count is used up"


def test_ui_files_are_never_cached(tmp_path):
    client = TestClient(_ui_app(tmp_path), base_url=BASE)
    for path in ("/", "/app.js"):
        r = client.get(path, headers=AUTH)
        assert r.status_code == 200 and r.headers["cache-control"] == "no-cache", path


def test_a_changed_ui_folder_is_announced_once_it_settles(tmp_path):
    from playlikeme.daemon.bus import Bus
    ui = tmp_path / "ui"
    ui.mkdir()
    (ui / "index.html").write_text("<p>v1</p>", encoding="utf-8")
    bus = Bus()
    app = create_app(Authoring(toy_workspace(tmp_path), FakeClock()), TOKEN, PORT, bus=bus, ui_dir=ui,
                     ui_poll_s=0.05, ui_settle_s=0.3)
    sub = bus.subscribe(maxsize=100)
    with TestClient(app, base_url=BASE):
        time.sleep(0.3)
        assert all(sub.get(timeout=0.05) is None for _ in range(3))   # nothing changed yet
        for i in range(4):                                         # a burst of edits
            (ui / "app.js").write_text(f"console.log({i})", encoding="utf-8")
            time.sleep(0.08)
        seen, deadline = [], time.monotonic() + 5
        while time.monotonic() < deadline:
            item = sub.get(timeout=0.1)
            if item is not None:
                seen.append(item)
        assert [i for i in seen if i.get("type") == "ui_changed"] == [{"type": "ui_changed"}]


def _ranges_file(auth, rid):
    return auth.ws.runs_dir / rid / "frames" / "ranges.json"


def test_ui_run_serves_the_ranges_of_steps_that_still_show_a_frame(api):
    # step 2 has no frame of its own and follows a deleted one; step 3 shows its own kept frame
    _run_with(api.auth, "toy-0001", [("menu", "aaaaaaaaaaaaaaa1", True), ("list", "aaaaaaaaaaaaaaa2", False),
                                     ("list", None, False), ("result", "aaaaaaaaaaaaaaa3", True),
                                     ("result", None, False)])
    run = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]
    assert run["frame_ranges"] == [[0, 0, True], [1, 2, False], [3, 4, True]]
    assert "frame_kept" not in run["steps"][0]
    assert api.get(f"/frames/{run['steps'][0]['frame']}").status_code == 200
    assert api.get(f"/frames/{run['steps'][1]['frame']}").status_code == 404
    assert _ranges_file(api.auth, "toy-0001").is_file()        # rebuilt from the log and written for next time


def test_steps_before_the_first_frame_are_cleared(api):
    _run_with(api.auth, "toy-0001", [(None, None, False), ("menu", None, False), ("menu", "aaaaaaaaaaaaaaa1", True)])
    run = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]
    assert run["frame_ranges"] == [[0, 1, None], [2, 2, True]]    # null: the run had no frame yet, nothing was cleared


def test_a_run_with_no_frames_at_all_has_none_throughout(api):
    _run_with(api.auth, "toy-0001", [("menu", None, False), ("list", None, False)])
    run = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]
    assert run["frame_ranges"] == [[0, 1, None]]


def test_an_index_written_before_the_third_state_is_rebuilt(api):
    _run_with(api.auth, "toy-0001", [(None, None, False), ("menu", "aaaaaaaaaaaaaaa1", True)])
    f = _ranges_file(api.auth, "toy-0001")
    f.write_text(json.dumps({"n": 2, "ranges": [[0, 0, False], [1, 1, True]]}), encoding="utf-8")   # no "v": the old rule
    run = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]
    assert run["frame_ranges"] == [[0, 0, None], [1, 1, True]]
    assert json.loads(f.read_text(encoding="utf-8"))["v"] == 2


def test_a_stored_index_is_used_and_a_live_runs_new_steps_extend_it(api):
    _run_with(api.auth, "toy-0001", [("menu", "aaaaaaaaaaaaaaa1", True), ("menu", None, False),
                                     ("list", "aaaaaaaaaaaaaaa2", True), ("list", None, False)])
    f = _ranges_file(api.auth, "toy-0001")
    f.write_text(json.dumps({"v": 2, "n": 2, "ranges": [[0, 1, True]]}), encoding="utf-8")   # written two steps ago
    run = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]
    assert run["frame_ranges"] == [[0, 3, True]]
    f.write_text(json.dumps({"v": 2, "n": 2, "ranges": [[0, 1, False]]}), encoding="utf-8")   # what it says, it says
    run = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]
    assert run["frame_ranges"] == [[0, 1, False], [2, 3, True]]


def test_a_long_run_is_served_without_a_stat_per_step(api, monkeypatch):
    lines = [(None, "%016x" % i if i % 61 == 0 else None, False) for i in range(21387)]
    _run_with(api.auth, "toy-0001", lines)
    calls = []
    real = Path.is_file
    monkeypatch.setattr(Path, "is_file", lambda self: (calls.append(self), real(self))[1])
    run = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]
    assert run["frame_ranges"] == [[0, 21386, False]]
    assert len([c for c in calls if "runs" in c.parts]) < 5


def _paused_line(auth: Authoring, rid: str, pause: dict) -> None:
    _run_with(auth, rid, [("menu", None, False)])
    f = auth.ws.runs_dir / rid / "log.jsonl"
    last = json.loads(f.read_text(encoding="utf-8").splitlines()[-1])
    f.write_text(f.read_text(encoding="utf-8") + json.dumps(
        {**last, "seq": 1, "status": "paused", "pause": pause}) + "\n", encoding="utf-8")


def test_a_paused_step_says_why_in_every_language(api):
    from playlikeme.i18n import LANGS, t
    _paused_line(api.auth, "toy-0001", {"kind": "unknown_state", "reason": "english",
                                         "key": "pause.unknown_after_recovery", "args": {"count": 8}})
    step = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]["steps"][1]
    reasons = step["pause"]["reasons"]
    assert set(reasons) == set(LANGS)
    assert reasons["en"] == t("pause.unknown_after_recovery", "en").format(count=8)
    assert "8" in reasons["zh-TW"] and reasons["zh-TW"] != reasons["en"]
    assert step["pause"]["reason"] == "english"


def test_a_pause_with_a_bad_template_keeps_its_key_and_an_older_log_has_no_reasons(api):
    _paused_line(api.auth, "toy-0001", {"kind": "stuck", "reason": "x", "key": "pause.stuck", "args": {}})
    _paused_line(api.auth, "toy-0002", {"kind": "stuck", "reason": "x"})
    bad = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]["steps"][1]["pause"]["reasons"]
    assert set(bad.values()) == {"pause.stuck"}
    old = api.get("/api/ui/run?scenario=toy&run=toy-0002").json()["run"]["steps"][1]["pause"]
    assert "reasons" not in old and old["reason"] == "x"


def test_the_run_document_reads_the_store_a_fixed_number_of_times(api, monkeypatch):
    """Each git call is a process, about 20 ms: every draft used to add four of them to opening the panel."""
    from playlikeme.store.git import Git
    calls = []
    real = Git.run
    monkeypatch.setattr(Git, "run", lambda self, repo, *a, **k: calls.append(a[0]) or real(self, repo, *a, **k))

    def opened() -> int:
        assert api.get("/api/ui/run?scenario=toy").status_code == 200
        calls.clear()
        assert api.get("/api/ui/run?scenario=toy").status_code == 200
        return len(calls)

    before = opened()
    for i in range(3):
        api.propose(0.8 + i / 100)
    assert opened() == before


def test_a_step_serves_the_inputs_it_sent_and_null_when_the_log_is_older(api):
    _run_with(api.auth, "toy-0001", [("menu", None, False)] * 3)
    f = api.auth.ws.runs_dir / "toy-0001" / "log.jsonl"
    lines = [json.loads(x) for x in f.read_text(encoding="utf-8").splitlines()]
    act = {"event": "go", "index": 0, "kind": "drag", "at": [10, 20], "to": [110, 25]}
    lines[1]["acts"], lines[2]["acts"] = [act], []
    lines[2]["would"] = [act]
    f.write_text("".join(json.dumps(x) + "\n" for x in lines), encoding="utf-8")
    steps = api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]["steps"]
    assert [x["acts"] for x in steps] == [None, [act], []]
    assert [x["would"] for x in steps] == [None, None, [act]]


def test_a_run_no_longer_hosted_keeps_the_mode_its_log_recorded(api):
    _run_with(api.auth, "toy-0001", [("menu", None, False)] * 2)
    get = lambda: api.get("/api/ui/run?scenario=toy&run=toy-0001").json()["run"]["mode"]   # noqa: E731
    assert get() is None          # an older log
    f = api.auth.ws.runs_dir / "toy-0001" / "log.jsonl"
    lines = [{**json.loads(x), "mode": "observe"} for x in f.read_text(encoding="utf-8").splitlines()]
    f.write_text("".join(json.dumps(x) + "\n" for x in lines), encoding="utf-8")
    assert get() == "observe"
