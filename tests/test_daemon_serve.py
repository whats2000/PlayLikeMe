# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""`playlikeme serve`: the lock file, the start-up lines and a clean stop."""
import http.server
import json
import os
import socket
import subprocess
import sys
import threading
import time

import httpx
import pytest

from fixtures.workspace import toy_workspace
from playlikeme.cli import main
from playlikeme.daemon import serve

WAIT_S = 10


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def dead_pid() -> int:
    p = subprocess.Popen([sys.executable, "-c", "pass"])
    p.wait()
    return p.pid


class StubDaemon:
    """Answers /api/ping like a live daemon, for the recorded token only."""
    def __init__(self, port: int, token: str):
        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                ok = self.path == "/api/ping" and self.headers.get("Authorization") == f"Bearer {token}"
                self.send_response(200 if ok else 401)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *a):
                pass
        self.server = http.server.HTTPServer(("127.0.0.1", port), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *a):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(WAIT_S)


def test_second_serve_refuses(tmp_path, capsys):
    port = free_port()
    first = serve.lock(tmp_path, port)
    with StubDaemon(port, first.token):
        with pytest.raises(serve.AlreadyRunning) as e:
            serve.lock(tmp_path, port)
        assert f"http://127.0.0.1:{port}/" in str(e.value)
        assert main(["serve", "--workspace", str(tmp_path), "--port", str(port)]) == 1
    out = capsys.readouterr().out.strip().splitlines()
    assert len(out) == 1 and f"http://127.0.0.1:{port}/" in out[0]
    assert json.loads((tmp_path / "daemon.json").read_text())["token"] == first.token


def test_stale_lock_is_replaced(tmp_path):
    port = free_port()
    (tmp_path / "daemon.json").write_text(json.dumps(
        {"port": port, "pid": dead_pid(), "token": "old", "started": "x"}))
    new = serve.lock(tmp_path, port)
    assert new.token != "old"
    assert json.loads((tmp_path / "daemon.json").read_text())["token"] == new.token


def test_live_pid_but_silent_port_is_replaced(tmp_path):
    port = free_port()
    (tmp_path / "daemon.json").write_text(json.dumps(
        {"port": port, "pid": os.getpid(), "token": "old", "started": "x"}))
    assert serve.lock(tmp_path, port).token != "old"


def test_garbled_lock_is_replaced(tmp_path):
    (tmp_path / "daemon.json").write_text("{not json")
    assert serve.lock(tmp_path, free_port()).token


def test_release_removes_only_our_file(tmp_path):
    mine = serve.lock(tmp_path, free_port())
    (tmp_path / "daemon.json").write_text(json.dumps(
        {"port": 1, "pid": os.getpid(), "token": "someone else", "started": "x"}))
    mine.release()
    assert (tmp_path / "daemon.json").exists()
    other = serve.lock(tmp_path, free_port())
    other.release()
    assert not (tmp_path / "daemon.json").exists()


@pytest.mark.skipif(sys.platform == "win32", reason="no POSIX file modes")
def test_token_file_mode(tmp_path):
    serve.lock(tmp_path, free_port())
    assert (tmp_path / "daemon.json").stat().st_mode & 0o777 == 0o600


def run_serve(workspace, port, out):
    box = {}
    server_ready = threading.Event()

    def started(server):
        box["server"] = server
        server_ready.set()

    def target():
        box["rc"] = serve.run(workspace, port, 1, out=out.append, started=started)
    t = threading.Thread(target=target)
    t.start()
    return t, box, server_ready


def test_serve_starts_and_stops(tmp_path):
    ws = toy_workspace(tmp_path)
    port = free_port()
    out: list[str] = []
    t, box, ready = run_serve(ws, port, out)
    try:
        assert ready.wait(WAIT_S)
        lock = json.loads((ws / "daemon.json").read_text())
        token = lock["token"]
        assert lock["port"] == port and lock["pid"] == os.getpid()
        deadline = time.monotonic() + WAIT_S
        while True:
            try:
                r = httpx.get(f"http://127.0.0.1:{port}/api/ping",
                              headers={"Authorization": f"Bearer {token}"}, timeout=2)
                break
            except httpx.TransportError:
                assert time.monotonic() < deadline
                time.sleep(0.05)
        assert r.status_code == 200
        page = httpx.get(f"http://127.0.0.1:{port}/", headers={"Authorization": f"Bearer {token}"})
        assert page.status_code == 200 and "PlayLikeMe is running" in page.text
        handoff = httpx.get(f"http://127.0.0.1:{port}/?token={token}")
        assert handoff.status_code == 303
    finally:
        if "server" in box:
            box["server"].should_exit = True
        t.join(WAIT_S)
    assert not t.is_alive() and box["rc"] == 0
    assert not (ws / "daemon.json").exists()
    assert out == [f"PlayLikeMe at http://127.0.0.1:{port}/?token={token}",
                   f"MCP at http://127.0.0.1:{port}/mcp (bearer token in {ws / 'daemon.json'})"]
    assert (ws / "daemon.log").exists()


def test_serve_refuses_without_git(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(serve.shutil, "which", lambda exe: None)
    ws = toy_workspace(tmp_path)
    assert main(["serve", "--workspace", str(ws), "--port", str(free_port())]) == 1
    assert capsys.readouterr().out.strip() == (
        "PlayLikeMe needs git to keep scenario versions; install git and restart")
    assert not (ws / "daemon.json").exists()


def test_busy_port_is_one_sentence_and_leaves_no_lock(tmp_path, capsys):
    ws = toy_workspace(tmp_path)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        s.listen()
        port = s.getsockname()[1]
        assert main(["serve", "--workspace", str(ws), "--port", str(port)]) == 1
    assert f"port {port}" in capsys.readouterr().out
    assert not (ws / "daemon.json").exists()


class FileBackedStub:
    """Answers /api/ping for whichever token daemon.json currently records for its port."""
    def __init__(self, workspace, port):
        path = workspace / "daemon.json"

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                try:
                    held = json.loads(path.read_text())
                    ok = (held["port"] == port and self.path == "/api/ping"
                          and self.headers.get("Authorization") == f"Bearer {held['token']}")
                except (OSError, ValueError, KeyError):
                    ok = False
                self.send_response(200 if ok else 401)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *a):
                pass
        self.server = http.server.HTTPServer(("127.0.0.1", port), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *a):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(WAIT_S)


@pytest.mark.parametrize("same_port", [False, True])
def test_concurrent_locks_have_exactly_one_winner(tmp_path, same_port):
    p1 = free_port()
    p2 = p1 if same_port else free_port()
    results, barrier = [], threading.Barrier(2)

    def attempt(port):
        barrier.wait()
        try:
            results.append(serve.lock(tmp_path, port))
        except serve.AlreadyRunning as e:
            results.append(e)

    ports = [p1] if same_port else [p1, p2]
    stubs = [FileBackedStub(tmp_path, p) for p in ports]
    for s in stubs:
        s.__enter__()
    try:
        ts = [threading.Thread(target=attempt, args=(p,)) for p in (p1, p2)]
        for t in ts:
            t.start()
        for t in ts:
            t.join(WAIT_S)
    finally:
        for s in stubs:
            s.__exit__()
    winners = [r for r in results if isinstance(r, serve.Lock)]
    losers = [r for r in results if isinstance(r, serve.AlreadyRunning)]
    assert len(winners) == 1 and len(losers) == 1
    held = json.loads((tmp_path / "daemon.json").read_text())
    assert held["token"] == winners[0].token and held["port"] == winners[0].port
    assert not (tmp_path / "daemon.lock").exists()


def test_failed_write_leaves_no_temp_file(tmp_path, monkeypatch):
    def boom(*a):
        raise OSError("disk full")
    monkeypatch.setattr(serve.os, "replace", boom)
    with pytest.raises(OSError):
        serve.lock(tmp_path, free_port())
    assert list(tmp_path.iterdir()) == []


def test_failing_log_open_still_releases_lock_and_port(tmp_path, monkeypatch):
    ws = toy_workspace(tmp_path)
    port = free_port()

    def boom(workspace):
        raise OSError("no log")
    monkeypatch.setattr(serve, "_log_to", boom)
    with pytest.raises(OSError):
        serve.run(ws, port, 1, out=lambda s: None)
    assert not (ws / "daemon.json").exists()
    with socket.socket() as s:
        s.bind(("127.0.0.1", port))


def test_log_reaches_uvicorn_loggers(tmp_path):
    import logging
    undo = serve._log_to(tmp_path)
    try:
        logging.getLogger("uvicorn.error").error("server broke")
        for h in logging.getLogger("uvicorn.error").handlers:
            h.flush()
    finally:
        undo()
    assert "server broke" in (tmp_path / "daemon.log").read_text(encoding="utf-8")
    assert not logging.getLogger("uvicorn.error").handlers
