# PlayLikeMe - the daemon's inbox: routes, the bus item and the long-poll
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import base64
import threading
import time

from starlette.testclient import TestClient

from playlikeme.daemon.app import create_app

from test_authoring_drafts import yaml_with
from test_daemon_api import BASE, PORT, TOKEN, Api, api  # noqa: F401 (api: a fixture)
from test_handoff_pictures import _pic
from test_store_handoffs import AGENT


def _send(api, note="look", **more):
    r = api.post("/api/handoffs", {"note": note, "scenario": "toy", **more})
    assert r.status_code == 200, r.text
    return r.json()


def _inbox_items(sub):
    out = []
    while (it := sub.get(0.05)) is not None:
        if it.get("type") == "inbox":
            out.append(it)
    return out


def test_inbox_lists_waiting_first_then_newest_and_reads_nothing(api):
    one = _send(api, "one")["id"]
    two = _send(api, "two")["id"]
    three = _send(api, "three")["id"]
    api.auth.close_item(three)
    api.auth.read_item(one)
    r = api.get("/api/inbox")
    assert r.status_code == 200
    body = r.json()
    assert [x["id"] for x in body["items"]] == [two, one, three]
    assert (body["waiting"], body["unread"], body["listening"]) == (2, 1, False)
    x = body["items"][0]
    assert {k: x[k] for k in ("id", "kind", "state", "note", "scenario", "replaces", "follows",
                              "replaced_by", "made", "made_in", "made_kept", "returned")} == \
        {"id": two, "kind": "handoff", "state": "new", "note": "two", "scenario": "toy", "replaces": None,
         "follows": None, "replaced_by": None, "made": None, "made_in": None, "made_kept": False, "returned": None}
    assert "reply" not in x
    assert api.get(f"/api/inbox/{two}").json()["state"] == "new"        # never marks read
    assert api.get("/api/inbox/99").status_code == 404


def test_a_drafted_item_says_whether_its_draft_is_kept(api):
    i = _send(api)["id"]
    api.auth.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)},
                     "fix", AGENT, item=i)
    x = api.get(f"/api/inbox/{i}").json()
    assert (x["state"], x["made"], x["made_in"], x["made_kept"]) == ("drafted", "draft/1", "toy", True)


def test_inbox_pic(api):
    i = _send(api, pictures=[{"n": 2, "png": base64.b64encode(_pic(4, 4)).decode()}])["id"]
    r = api.get(f"/api/inbox/{i}/pics/2")
    assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.content == _pic(4, 4)
    assert api.get(f"/api/inbox/{i}/pics/1").status_code == 404


def test_withdraw_unwithdraw_and_their_refusals(api):
    i = _send(api)["id"]
    assert api.post(f"/api/inbox/{i}/withdraw").json() == {"ok": True}
    assert api.get(f"/api/inbox/{i}").json()["state"] == "withdrawn"
    r = api.post(f"/api/inbox/{i}/withdraw")
    assert (r.status_code, r.json()["code"]) == (409, "not_waiting")
    assert api.post(f"/api/inbox/{i}/unwithdraw").json() == {"ok": True}
    assert api.get(f"/api/inbox/{i}").json()["state"] == "new"
    r = api.post(f"/api/inbox/{i}/unwithdraw")
    assert (r.status_code, r.json()["code"]) == (409, "not_waiting")
    assert api.post("/api/inbox/99/withdraw").status_code == 404


def test_send_with_rewrites_replaces(api):
    n = _send(api, "first")["id"]
    ans = _send(api, "second", rewrites=n)
    assert ans == {"id": ans["id"], "replaces": n}
    old = api.get(f"/api/inbox/{n}").json()
    assert (old["state"], old["replaced_by"]) == ("withdrawn", ans["id"])
    assert api.post(f"/api/inbox/{ans['id']}/undo").json() == {"ok": True}
    assert api.get(f"/api/inbox/{n}").json()["state"] == "new"
    api.auth.close_item(n)
    after = _send(api, "third", rewrites=n)
    assert "replaces" not in after and api.get(f"/api/inbox/{after['id']}").json()["follows"] == n
    r = api.post("/api/handoffs", {"note": "x", "scenario": "toy", "rewrites": 99})
    assert r.status_code == 404


def test_old_handoffs_route_keeps_its_words(api):
    a, b, c, d = (_send(api, w)["id"] for w in "abcd")
    api.auth.read_item(a)
    api.auth.close_item(b)
    api.auth.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)},
                     "fix", AGENT, item=c)
    states = {h["id"]: h["state"] for h in api.get("/api/handoffs").json()}
    assert states == {a: "seen", b: "answered", c: "answered", d: "new"}
    assert api.post(f"/api/handoffs/{d}/withdraw").json() == {"ok": True}
    assert {h["id"]: h["state"] for h in api.get("/api/handoffs").json()}[d] == "withdrawn"
    assert api.post("/api/handoffs/99/withdraw").status_code == 404


def test_wait_returns_at_once_when_waiting(api):
    one = _send(api, "coins are not read")["id"]
    two = _send(api, "second")["id"]
    t0 = time.monotonic()
    r = api.get(f"/api/inbox/wait?after={one}&timeout=5")
    assert time.monotonic() - t0 < 2
    assert r.json() == {"items": [{"id": two, "kind": "handoff", "subject": "second", "replaces": None}], "top": two,
                        "withdrawn": [], "open": [one, two]}
    assert api.get("/api/inbox/wait?after=0&timeout=1").json()["top"] == two


def test_wait_blocks_then_wakes_on_add(api):
    def later():
        time.sleep(0.3)
        api.auth.handoff(None, "late words", [], scenario="toy")
    threading.Thread(target=later).start()
    t0 = time.monotonic()
    r = api.get("/api/inbox/wait?after=0&timeout=10")
    took = time.monotonic() - t0
    assert 0.25 < took < 1.5, took
    assert [x["subject"] for x in r.json()["items"]] == ["late words"]


def test_wait_times_out_empty(api):
    t0 = time.monotonic()
    r = api.get("/api/inbox/wait?after=0&timeout=1")
    assert 0.9 < time.monotonic() - t0 < 3
    assert r.json() == {"items": [], "top": 0, "withdrawn": [], "open": []}
    assert api.get("/api/inbox/wait?timeout=x").status_code == 400


def test_listening_is_published_and_lingers(api):
    api.client.app.state.listeners.linger_s = 0.3
    sub = api.bus.subscribe()
    api.get("/api/inbox/wait?after=0&timeout=1")
    assert api.get("/api/inbox").json()["listening"] is True      # within the linger
    time.sleep(0.6)
    assert api.get("/api/inbox").json()["listening"] is False
    seen = [it["listening"] for it in _inbox_items(sub)]
    assert seen == [True, False]


def test_inbox_item_on_every_change(api):
    sub = api.bus.subscribe()
    i = _send(api)["id"]
    assert _inbox_items(sub) == [{"type": "inbox", "waiting": 1, "unread": 1, "new": i, "listening": False}]
    ref = api.propose(0.8)
    api.post(f"/api/scenarios/toy/drafts/{ref.split('/')[1]}/reject", {"note": "no"})
    [it] = _inbox_items(sub)
    assert it["new"] == i + 1 and it["waiting"] == 2
    for path in (f"/api/inbox/{i}/withdraw", f"/api/inbox/{i}/unwithdraw", f"/api/inbox/{i}/undo"):
        assert api.post(path).status_code == 200
        assert len(_inbox_items(sub)) == 1, path


def test_snapshot_has_inbox_counts(tmp_path):
    a = Api(tmp_path)
    try:
        _send(a)
        client = TestClient(create_app(a.auth, TOKEN, PORT, a.host, a.bus), base_url=BASE)
        with client.websocket_connect(f"/ws?token={TOKEN}", headers={"Host": f"127.0.0.1:{PORT}"}) as ws:
            snap = ws.receive_json()
        assert snap["inbox"] == {"waiting": 1, "unread": 1, "listening": False}
    finally:
        a.host.shutdown()


def test_a_mailbox_that_goes_away_stops_listening(api):
    """A watcher killed mid-wait: its long-poll ends when the engine sees the connection gone, not
    at its timeout, so the panel stops saying "Agent 正在聽" a linger after."""
    import anyio
    api.client.app.state.listeners.linger_s = 0.2
    scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "GET", "scheme": "http",
             "path": "/api/inbox/wait", "raw_path": b"/api/inbox/wait", "root_path": "", "query_string": b"after=0&timeout=20",
             "headers": [(b"host", f"127.0.0.1:{PORT}".encode()), (b"authorization", f"Bearer {TOKEN}".encode())],
             "client": ("127.0.0.1", 50000), "server": ("127.0.0.1", PORT)}
    asked = []

    async def receive():
        asked.append(1)
        if len(asked) == 1:
            return {"type": "http.request", "body": b"", "more_body": False}
        await anyio.sleep(0.3)   # the client goes away a moment after asking
        return {"type": "http.disconnect"}

    async def send(_message):
        pass

    async def call():
        with anyio.fail_after(5):
            await api.client.app(scope, receive, send)
    t0 = time.monotonic()
    anyio.run(call)
    assert time.monotonic() - t0 < 4
    time.sleep(0.5)
    assert api.get("/api/inbox").json()["listening"] is False


DAY_MS = 24 * 3600 * 1000


def _later(act, after=0.3):
    def run():
        time.sleep(after)
        act()
    threading.Thread(target=run).start()


def _held(api, url):
    t0 = time.monotonic()
    r = api.get(url)
    took = time.monotonic() - t0
    assert r.status_code == 200, r.text
    return r.json(), took


def test_wait_wakes_on_a_withdraw(api):
    one = _send(api, "first")["id"]
    _later(lambda: api.post(f"/api/inbox/{one}/withdraw"))
    body, took = _held(api, f"/api/inbox/wait?after={one}&timeout=10")
    assert 0.25 < took < 2, took
    assert body == {"items": [], "top": one, "withdrawn": [{"id": one, "replaced_by": None}], "open": []}


def test_wait_wakes_on_a_replace(api):
    one = _send(api, "first")["id"]
    holder = {}
    _later(lambda: holder.setdefault("two", api.auth.handoff(None, "better words", [], scenario="toy", rewrites=one)))
    body, took = _held(api, f"/api/inbox/wait?after={one}&timeout=10")
    assert 0.25 < took < 2, took
    two = holder["two"]
    assert body["withdrawn"] == [{"id": one, "replaced_by": two}]
    assert body["items"] == [{"id": two, "kind": "handoff", "subject": "better words", "replaces": one}]
    assert (body["top"], body["open"]) == (two, [two])


def test_wait_wakes_on_a_restore_as_a_waiting_item(api):
    one = _send(api, "first")["id"]
    api.post(f"/api/inbox/{one}/withdraw")
    _later(lambda: api.post(f"/api/inbox/{one}/unwithdraw"))
    body, took = _held(api, f"/api/inbox/wait?after={one}&timeout=10")
    assert 0.25 < took < 2, took
    assert body == {"items": [{"id": one, "kind": "handoff", "subject": "first", "replaces": None}], "top": one,
                    "withdrawn": [], "open": [one]}


def test_wait_with_known_items_tells_a_withdraw_that_came_between_two_waits(api):
    a = _send(api, "a")["id"]
    b = _send(api, "b")["id"]
    api.post(f"/api/inbox/{a}/withdraw")               # while no wait was held
    body, took = _held(api, f"/api/inbox/wait?after={b}&known={a},{b}&timeout=5")
    assert took < 2
    assert body == {"items": [], "top": b, "withdrawn": [{"id": a, "replaced_by": None}], "open": [b]}
    body, took = _held(api, f"/api/inbox/wait?after={b}&known={b}&timeout=1")   # told once
    assert took > 0.9 and body["withdrawn"] == [] and body["items"] == []
    body, _ = _held(api, f"/api/inbox/wait?after={b}&timeout=1")   # without known: only what happens while held
    assert body["withdrawn"] == []
    assert api.get("/api/inbox/wait?known=x").status_code == 400


def test_a_read_does_not_end_the_wait(api):
    one = _send(api, "first")["id"]
    _later(lambda: api.auth.read_item(one))
    body, took = _held(api, f"/api/inbox/wait?after={one}&timeout=1")
    assert took > 0.9 and body["items"] == [] and body["withdrawn"] == []


def test_a_settings_change_cleans_up_the_inbox(api):
    i = _send(api)["id"]
    api.auth.close_item(i)
    api.auth.clock.advance(3 * DAY_MS)
    assert api.auth.item(i) is not None                  # 7 days by default
    sub = api.bus.subscribe()
    r = api.put("/api/settings/frames", {"inbox_keep_days": 3})
    assert r.status_code == 200 and r.json()["inbox_keep_days"] == 3
    assert r.json()["inbox_cleared"] == 1                 # how many the change cleared
    assert api.auth.item(i) is None
    assert [x["id"] for x in api.get("/api/inbox").json()["items"]] == []
    assert _inbox_items(sub)                              # the panels are told the list changed
    assert api.put("/api/settings/frames", {"inbox_keep_days": 2}).json()["inbox_cleared"] == 0
    assert "inbox_cleared" not in api.get("/api/settings/frames").json()   # not a setting
