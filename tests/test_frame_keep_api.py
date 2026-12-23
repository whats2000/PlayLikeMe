# PlayLikeMe - frame keeping settings, usage and clear now over the API
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json
import time

from fixtures.toy import render
from playlikeme.backends.replay import ReplayBackend
from playlikeme.clock import FakeClock
from playlikeme.store.frame_budget import CUT_FILE

from test_daemon_api import Api
from test_daemon_host import ended, wait_for


class _Alternating:
    """menu, list, menu, ... without end: each step is another state, so each saves a frame."""
    def __len__(self):
        return 10 ** 9

    def __getitem__(self, i):
        return render("menu" if i % 2 == 0 else "list")


def _alternating(target):
    return ReplayBackend(_Alternating(), FakeClock())


def _frames(api, rid):
    return {p.stem for p in (api.auth.ws.run_dir(rid) / "frames").glob("*.png")}


def _wait(cond, timeout=10.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if cond():
            return
        time.sleep(0.02)
    raise AssertionError("timed out")


def test_settings_round_trip_and_refuse_out_of_range(tmp_path):
    api = Api(tmp_path)
    try:
        r = api.get("/api/settings/frames")
        assert r.json() == {"keep_by": "time", "keep_minutes": 5, "keep_count": 300, "limit_gb": None,
                            "per_screen": 20, "runs_keep": 3, "inbox_keep_days": 7}
        r = api.client.put("/api/settings/frames", headers={"Authorization": "Bearer t0ken-for-tests"},
                           json={"keep_by": "count", "keep_count": 120, "limit_gb": 40})
        assert r.status_code == 200 and r.json()["keep_count"] == 120 and r.json()["limit_gb"] == 40
        assert api.get("/api/settings/frames").json()["keep_by"] == "count"
        r = api.client.put("/api/settings/frames", headers={"Authorization": "Bearer t0ken-for-tests"},
                           json={"keep_minutes": 0})
        assert r.status_code == 400 and r.json()["code"] == "range"
        assert api.get("/api/settings/frames").json()["keep_minutes"] == 5
        r = api.client.put("/api/settings/frames", headers={"Authorization": "Bearer t0ken-for-tests"},
                           json={"inbox_keep_days": 14})
        assert r.status_code == 200 and r.json()["inbox_keep_days"] == 14
        for bad in (0, 91):
            r = api.client.put("/api/settings/frames", headers={"Authorization": "Bearer t0ken-for-tests"},
                               json={"inbox_keep_days": bad})
            assert r.status_code == 400 and r.json()["code"] == "range"
        assert api.get("/api/settings/frames").json()["inbox_keep_days"] == 14
    finally:
        api.host.shutdown()


def test_usage_answers_bytes_and_the_rate(tmp_path):
    api = Api(tmp_path)
    try:
        u = api.get("/api/frames/usage").json()
        assert set(u) == {"used", "protected", "free", "total", "rate"}
        assert u["used"] == 0 and u["total"] > 0
    finally:
        api.host.shutdown()


def test_clear_now_while_a_run_is_live(tmp_path):
    api = Api(tmp_path, _alternating)
    sub = api.bus.subscribe()
    try:
        rid = api.post("/api/runs", {"scenario": "toy", "target": "tab", "mode": "observe"}).json()["run"]
        _wait(lambda: len(_frames(api, rid)) == 2)
        r = api.post("/api/frames/clear")
        assert r.status_code == 200 and r.json()["freed"] > 0
        wait_for(sub, lambda it: it["type"] == "frames.usage")
        # the run goes on, and its next frame is saved again
        _wait(lambda: len(_frames(api, rid)) >= 1)
        assert api.get(f"/api/ui/run?scenario=toy&run={rid}").json()["run"]["limit_cut"] is False
        api.post(f"/api/runs/{rid}/stop")
        wait_for(sub, ended(rid))
    finally:
        api.host.shutdown()


def test_cleared_steps_read_cleared_and_usage_equals_protected(tmp_path):
    api = Api(tmp_path, _alternating)
    sub = api.bus.subscribe()
    try:
        rid = api.post("/api/runs", {"scenario": "toy", "target": "tab", "mode": "observe"}).json()["run"]
        _wait(lambda: len(_frames(api, rid)) == 2)
        api.post(f"/api/runs/{rid}/stop")
        wait_for(sub, ended(rid))
        api.post("/api/frames/clear")
        doc = api.get(f"/api/ui/run?scenario=toy&run={rid}").json()["run"]
        assert doc["frame_ranges"] and all(r[2] is False for r in doc["frame_ranges"] if r[2] is not None)
        assert doc["limit_cut"] is False
        u = api.get("/api/frames/usage").json()
        assert u["used"] == u["protected"]
    finally:
        api.host.shutdown()


def test_a_run_the_limit_cut_says_so(tmp_path):
    api = Api(tmp_path, _alternating)
    sub = api.bus.subscribe()
    try:
        rid = api.post("/api/runs", {"scenario": "toy", "target": "tab", "mode": "observe"}).json()["run"]
        _wait(lambda: len(_frames(api, rid)) == 2)
        api.post(f"/api/runs/{rid}/stop")
        wait_for(sub, ended(rid))
        (api.auth.ws.run_dir(rid) / "frames" / CUT_FILE).write_text(json.dumps({"at": 1}), encoding="utf-8")
        assert api.get(f"/api/ui/run?scenario=toy&run={rid}").json()["run"]["limit_cut"] is True
        steps = api.get(f"/api/ui/steps?scenario=toy&run={rid}&seq=0&range_ms=1000").json()
        assert steps["limit_cut"] is True
    finally:
        api.host.shutdown()
