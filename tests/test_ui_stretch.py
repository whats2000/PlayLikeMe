# PlayLikeMe - a long run, read a stretch at a time
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json

import pytest
from fixtures.runs import write_run
from fixtures.workspace import incident_folder

from playlikeme.daemon import uidata
from playlikeme.engine.rundb import RunReader
from test_daemon_api import Api

N = 4000
S = 1000          # a step a second


def _step(i):
    state = ["menu", "list"][i // 50 % 2]
    return {"t_ms": i * S, "seq": i, "state": state, "fired": ["go"] if i % 50 == 49 else [], "refused": [],
            "status": "running", "pause": None, "frame": f"{i:016x}" if i % 50 == 0 else None,
            "decisions": [{"event_id": "go", "kind": "screen", "outcome": "fired" if i % 50 == 49 else "blocked",
                           "blocker": None, "conditions": []}],
            "acts": [], "swapped": False, "values": {"n": float(i // 1000)}, "version": None}


@pytest.fixture
def api(tmp_path):
    a = Api(tmp_path)
    d = a.auth.ws.run_dir("toy-0001")
    steps = [_step(i) for i in range(N)]
    steps[1000] = {**steps[1000], "refused": [["go", "busy"]]}
    steps[2010] = {**steps[2010], "state": None, "status": "paused", "pause": {"kind": "stuck", "reason": "x"}}
    write_run(d, steps)
    (d / "frames").mkdir()
    for i in (3000, 3050, 3950):
        (d / "frames" / f"{i:016x}.png").write_bytes(b"x")
    b = incident_folder(a.auth.ws, "toy-002010-stuck")
    (b / "incident.json").write_text(json.dumps({"kind": "stuck", "reason": "x", "run": "toy-0001", "trace": []}))
    yield a
    a.host.shutdown()


def run_of(api, query=""):
    r = api.get(f"/api/ui/run?scenario=toy&run=toy-0001{query}")
    assert r.status_code == 200, r.text
    return r.json()["run"]


def steps_of(api, query):
    r = api.get(f"/api/ui/steps?scenario=toy&run=toy-0001&{query}")
    assert r.status_code == 200, r.text
    return r.json()


def test_a_long_run_opens_on_its_newest_stretch_with_the_whole_runs_counts(api):
    whole, run = run_of(api), run_of(api, "&range_ms=300000")
    assert whole["stretch"]["whole"] is True and len(whole["steps"]) == N
    assert run["stretch"]["whole"] is False and run["steps_total"] == N
    # five minutes, and before them the step whose frame the first of them shows
    assert [s["seq"] for s in run["steps"]][0] == 3650 and run["steps"][-1]["seq"] == N - 1
    assert 300 <= len(run["steps"]) <= 351
    assert run["steps"][-1]["at"] == run["wall_end"] and run["wall_end"] - run["wall_start"] == (N - 1) * S
    assert run["wall_estimated"] is True
    for k in ("dwell_ms", "unknown_ms", "waiting_ms", "incidents", "start_ms", "end_ms", "moves", "landed", "status"):
        assert run[k] == whole[k], k
    assert run["moves"] == {"menu": {"list": 40}, "list": {"menu": 39}} and run["landed"] == {"go": ["list", "menu"]}
    assert run["before"]["fired"]["menu"]["go"] == 37 and whole["before"]["fired"] == {}
    assert run["before"]["dwell_ms"]["menu"] + run["before"]["dwell_ms"]["list"] \
        + run["before"]["waiting_ms"] + run["before"]["unknown_ms"] == 3650 * S


def test_a_run_not_much_longer_than_the_range_is_read_whole(api):
    assert run_of(api, f"&range_ms={N * S * 2 // 3 + 1000}")["stretch"]["whole"] is True


def test_a_stretch_by_time_by_step_and_what_came_since(api):
    start = run_of(api, "&range_ms=300000")["wall_start"]
    got = steps_of(api, f"from={start + 3010 * S}&to={start + 3060 * S}")
    assert [s["seq"] for s in got["steps"]] == [3000, *range(3010, 3061)]
    assert got["frame_ranges"] == [[0, 51, True]]
    assert got["stretch"]["from"] == start + 3010 * S and got["stretch"]["whole"] is False
    got = steps_of(api, "seq=2010&range_ms=60000")
    assert 2010 in [s["seq"] for s in got["steps"]] and got["steps"][-1]["seq"] == 2040
    got = steps_of(api, "after=3990&range_ms=300000")
    assert [s["seq"] for s in got["steps"]] == list(range(3991, N)) and got["more"] is False
    # further behind than the panel shows: the newest stretch instead
    got = steps_of(api, "after=10&range_ms=300000")
    assert got["steps"][0]["seq"] == 3650 and got["more"] is True


def test_the_ends_of_a_run_bound_a_stretch(api):
    start = run_of(api, "&range_ms=300000")["wall_start"]
    got = steps_of(api, f"from={start - 9 * S}&to={start + 10 * S}")
    assert [s["seq"] for s in got["steps"]] == list(range(11)) and got["stretch"]["from"] == start
    assert steps_of(api, f"from={start + N * 9 * S}&to={start + N * 10 * S}")["steps"][-1]["seq"] == N - 1


def test_a_stretch_is_never_more_than_the_limit(api, monkeypatch):
    monkeypatch.setattr(uidata, "MAX_STEPS", 90)
    run = run_of(api, "&range_ms=300000")
    assert len(run["steps"]) == 91 and run["steps"][-1]["seq"] == N - 1
    assert run["stretch"]["from"] == run["steps"][1]["at"]       # says what it really shows


def test_an_incident_says_when_where_and_whether_the_run_went_on(api):
    run = run_of(api, "&range_ms=300000")
    [inc] = run["incidents"]
    assert inc["seq"] == 2010 and inc["recovered"] is True and inc["back"] == 2011
    assert inc["near"] == "menu" and inc["at"] == run["wall_start"] + 2010 * S


def test_the_overview_counts_and_names_what_went_wrong(api):
    r = api.get("/api/ui/overview?scenario=toy&run=toy-0001&bucket_ms=3600000").json()
    assert sum(b["steps"] for b in r["buckets"]) == N
    assert [(e["seq"], e["level"], e["back"]) for e in r["events"]] == [(1000, "warn", None), (2010, "error", 2011)]


def test_the_overview_is_cut_at_the_midnight_it_is_told(api):
    url = "/api/ui/overview?scenario=toy&run=toy-0001&bucket_ms=86400000"
    for midnight in (0, 16 * 3600_000):
        bars = api.get(f"{url}&midnight={midnight}").json()["buckets"]
        assert {b["t"] % 86_400_000 for b in bars} == {midnight}


def test_steps_that_write_log_lines_are_paged_through_the_whole_run(api):
    url = "/api/ui/notable?scenario=toy&run=toy-0001"
    page = api.get(f"{url}&limit=50").json()
    assert len(page["steps"]) == 50 and page["steps"][-1]["seq"] == 3999 and page["next"] is not None
    seen = page["steps"]
    while page["next"] is not None:
        page = api.get(f"{url}&limit=50&before={page['next']}").json()
        seen = page["steps"] + seen
    seqs = [s["seq"] for s in seen]
    assert seqs == sorted(set(seqs)) and {0, 49, 50, 1000, 2010, 2011} <= set(seqs) and 51 not in seqs
    assert all(s["rules"] is None for s in seen)


def test_only_the_steps_with_a_warning_or_an_error_when_asked(api):
    url = "/api/ui/notable?scenario=toy&run=toy-0001&odd=1"
    page = api.get(url).json()
    assert [s["seq"] for s in page["steps"]] == [1000, 2010] and page["next"] is None
    last = api.get(f"{url}&limit=1").json()
    assert [s["seq"] for s in last["steps"]] == [2010] and last["next"] is not None
    assert [s["seq"] for s in api.get(f"{url}&limit=1&before={last['next']}").json()["steps"]] == [1000]


def test_a_stretch_that_begins_while_the_run_stood_still_has_the_step_it_waited_from(tmp_path):
    a = Api(tmp_path)
    late = 3600 * S
    steps = [_step(i) for i in range(600)]
    steps[299] = {**steps[299], "status": "paused", "fired": [], "pause": {"kind": "stuck", "reason": "x"}}
    for i in range(300, 600):
        steps[i]["t_ms"] += late
    write_run(a.auth.ws.run_dir("toy-0001"), steps)
    try:
        at = run_of(a)["wall_start"]
        r = steps_of(a, f"from={at + 300 * S + late - 60 * S}&to={at + 310 * S + late}")
        assert [s["seq"] for s in r["steps"]] == [250, *range(299, 311)]       # 250: the frame 299 shows
        assert r["steps"][1]["status"] == "paused"
        inside = steps_of(a, f"from={at + 1000 * S}&to={at + 1060 * S}")
        assert inside["steps"][-1]["seq"] == 299 and len(inside["steps"]) <= 2
    finally:
        a.host.shutdown()


def test_only_a_whole_run_has_its_rules_inline(tmp_path):
    a = Api(tmp_path)
    steps = [_step(i) for i in range(1000)]
    steps[949] = {**steps[949], "fired": []}        # an Observe run: it would have fired
    write_run(a.auth.ws.run_dir("toy-0001"), steps)
    try:
        assert any(s["rules"] for s in run_of(a)["steps"])
        part = {s["seq"]: s for s in run_of(a, "&range_ms=100000")["steps"]}
        assert part and all(s["rules"] is None for s in part.values())
        assert part[949]["matched"] == ["go"] and part[948]["matched"] == []
        assert a.get("/api/runs/toy-0001/steps/949").json()["rules"]
    finally:
        a.host.shutdown()


def test_a_stretch_reads_only_its_own_steps(api, monkeypatch):
    """What an answer costs depends on the stretch, not on the run."""
    read = []
    real = RunReader._whole

    def counted(self, rows, full):
        for ln in real(self, rows, full):
            read.append(ln["idx"])
            yield ln
    monkeypatch.setattr(RunReader, "_whole", counted)
    run_of(api, "&range_ms=60000")
    assert len(read) < 300


@pytest.mark.parametrize("query", ["range_ms=x", "from=1", "seq=1", "after=1", ""])
def test_a_request_that_makes_no_sense_is_refused(api, query):
    assert api.get(f"/api/ui/steps?scenario=toy&run=toy-0001&{query}").status_code == 400


def test_a_run_that_is_not_there(api):
    assert api.get("/api/ui/steps?scenario=toy&run=toy-0009&seq=1&range_ms=1000").status_code == 404
