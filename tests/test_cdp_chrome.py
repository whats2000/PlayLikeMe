# PlayLikeMe - tests for the Chrome launcher and target finder
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import http.server
import json
import socket
import threading

import pytest

from playlikeme.backends.cdp.chrome import (BACKGROUND_FLAGS, chrome_args, list_targets,
                                           old_profile, pick_target, profile_in)
from playlikeme.backends.cdp.transport import CdpError


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def http_answer():
    servers = []

    def serve(status, body):
        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(status)
                self.end_headers()
                self.wfile.write(json.dumps(body).encode())

            def log_message(self, *a):
                pass
        srv = http.server.HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        servers.append(srv)
        return srv.server_address[1]
    yield serve
    for s in servers:
        s.shutdown()


def page(title, url, type="page"):
    return {"type": type, "title": title, "url": url, "webSocketDebuggerUrl": f"ws://x/{title}"}


def test_chrome_args_have_background_flags(tmp_path):
    args = chrome_args(9333, tmp_path, "http://localhost/x")
    for flag in BACKGROUND_FLAGS:
        assert flag in args
    assert "--remote-debugging-port=9333" in args
    assert args[-1] == "http://localhost/x"
    assert "--headless=new" not in args
    assert "--headless=new" in chrome_args(9333, tmp_path, None, headless=True)


def test_chrome_args_never_use_default_profile(tmp_path):
    assert f"--user-data-dir={tmp_path}" in chrome_args(9333, tmp_path, None)


def test_the_profile_is_in_the_workspace(tmp_path):
    assert profile_in(tmp_path / "workspace") == tmp_path / "workspace" / "chrome-profile"


def test_list_targets_no_listener():
    with pytest.raises(CdpError, match="no Chrome on debug port .*playlikeme chrome"):
        list_targets(free_port())


def test_list_targets_wrong_listener(http_answer):
    port = http_answer(404, {})
    with pytest.raises(CdpError, match="held by something that is not a debug Chrome"):
        list_targets(port)


def test_list_targets_reads_json(http_answer):
    port = http_answer(200, [page("A", "http://a")])
    assert list_targets(port)[0]["title"] == "A"


def test_pick_target_one_match():
    t = pick_target([page("Game", "http://example.test/play"), page("Docs", "http://d")], "example.test")
    assert t["title"] == "Game"


def test_pick_target_matches_title_case_insensitive():
    assert pick_target([page("My Game", "http://g")], "my game")["title"] == "My Game"


def test_pick_target_none_lists_tabs():
    with pytest.raises(CdpError, match="no tab matches 'zzz'.*'Docs'"):
        pick_target([page("Docs", "http://d")], "zzz")


def test_pick_target_two_matches_refused():
    with pytest.raises(CdpError, match="2 tabs match 'game': 'Game one', 'Game two'"):
        pick_target([page("Game one", "http://a"), page("Game two", "http://b")], "game")


def test_pick_target_takes_the_tab_id_the_panel_sends():
    # the panel's start box lists /api/targets and sends the chosen tab's id
    tabs = [dict(page("Game", "http://g"), id="848B8CBA"), dict(page("Docs", "http://d"), id="11AA")]
    assert pick_target(tabs, "848B8CBA")["title"] == "Game"


def test_pick_target_id_wins_over_a_text_match():
    tabs = [dict(page("ABC", "http://a"), id="X1"), dict(page("other", "http://b"), id="ABC")]
    assert pick_target(tabs, "ABC")["id"] == "ABC"


def test_pick_target_ignores_non_pages():
    t = pick_target([page("Game", "http://g", type="service_worker"), page("Game", "http://g")], "game")
    assert t["type"] == "page"



def test_the_old_profile_was_in_the_local_app_data_on_windows(monkeypatch, tmp_path):
    import sys
    if sys.platform != "win32":
        pytest.skip("Windows layout")
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    assert old_profile() == tmp_path / "PlayLikeMe" / "chrome-profile"
