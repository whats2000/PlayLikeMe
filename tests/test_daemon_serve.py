# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""`playlikeme serve`: the lock file, the start-up lines and a clean stop."""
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


def test_second_serve_refuses(tmp_path, capsys):
    port = free_port()
    first = serve.lock(tmp_path, port)  # bound and listening, never answers
    try:
        with pytest.raises(serve.AlreadyRunning) as e:
            serve.lock(tmp_path, port)
        assert f"http://127.0.0.1:{port}/" in str(e.value)
        assert main(["serve", "--workspace", str(tmp_path), "--port", str(port)]) == 1
        out = capsys.readouterr().out.strip().splitlines()
        assert len(out) == 1 and f"http://127.0.0.1:{port}/" in out[0]
        assert json.loads((tmp_path / "daemon.json").read_text())["token"] == first.token
    finally:
        first.release()


@pytest.mark.parametrize("same_port", [True, False])
def test_a_daemon_still_starting_is_not_stale(tmp_path, same_port):
    """A holds the port but has not answered for longer than the ping timeout."""
    pa = free_port()
    pb = pa if same_port else free_port()
    a = serve.lock(tmp_path, pa)
    try:
        time.sleep(serve.PING_TIMEOUT_S + 0.5)
        with pytest.raises(serve.AlreadyRunning) as e:
            serve.lock(tmp_path, pb)
        assert f"http://127.0.0.1:{pa}/" in str(e.value)
        assert json.loads((tmp_path / "daemon.json").read_text())["token"] == a.token
    finally:
        a.release()
    assert not (tmp_path / "daemon.json").exists()


def test_lock_holds_the_listening_socket(tmp_path):
    held = serve.lock(tmp_path, free_port())
    try:
        with socket.create_connection(("127.0.0.1", held.port), timeout=2):
            pass
    finally:
        held.release()


def test_busy_port_at_lock_leaves_no_file(tmp_path):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        s.listen()
        with pytest.raises(serve.PortBusy):
            serve.lock(tmp_path, s.getsockname()[1])
    assert not (tmp_path / "daemon.json").exists()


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


def run_serve(workspace, port, out, **options):
    box = {}
    server_ready = threading.Event()

    def started(server):
        box["server"] = server
        server_ready.set()

    def target():
        box["rc"] = serve.run(workspace, port, 1, out=out.append, started=started, **options)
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
    said = [line.strip("| ") for line in out]
    assert f"http://127.0.0.1:{port}/?token={token}" in said   # alone on its line: easy to copy
    assert [line.split(maxsplit=1) for line in said if line.startswith(("MCP", "Token", "Log"))] == [
        ["MCP", f"http://127.0.0.1:{port}/mcp"], ["Token", str(ws / "token")], ["Log", str(ws / "daemon.log")]]
    assert "".join(out).isascii() or not str(ws).isascii()   # not a terminal: no colours, no box characters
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

    ts = [threading.Thread(target=attempt, args=(p,)) for p in (p1, p2)]
    for t in ts:
        t.start()
    for t in ts:
        t.join(WAIT_S)
    winners = [r for r in results if isinstance(r, serve.Lock)]
    losers = [r for r in results if isinstance(r, serve.AlreadyRunning)]
    assert len(winners) == 1 and len(losers) == 1
    held = json.loads((tmp_path / "daemon.json").read_text())
    assert held["token"] == winners[0].token and held["port"] == winners[0].port
    assert not (tmp_path / "daemon.lock").exists()
    winners[0].release()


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
        logging.getLogger("playlikeme.x").error("ours")
    finally:
        undo()
    lines = (tmp_path / "daemon.log").read_text(encoding="utf-8").splitlines()
    assert [("server broke" in l) for l in lines].count(True) == 1
    assert [("ours" in l) for l in lines].count(True) == 1
    assert not logging.getLogger("uvicorn").handlers


def test_stale_mutex_is_cleared_without_touching_a_fresh_one(tmp_path):
    mutex = tmp_path / "daemon.lock"
    mutex.write_text("")
    old = time.time() - serve.MUTEX_STALE_S - 5
    os.utime(mutex, (old, old))
    held = serve.lock(tmp_path, free_port())
    held.release()
    assert not mutex.exists()


def test_release_waits_for_the_mutex(tmp_path):
    held = serve.lock(tmp_path, free_port())
    mutex = tmp_path / "daemon.lock"
    mutex.write_text("")  # another starter is mid-check
    t = threading.Thread(target=held.release)
    t.start()
    time.sleep(0.3)
    assert t.is_alive() and (tmp_path / "daemon.json").exists()
    mutex.unlink()
    t.join(WAIT_S)
    assert not t.is_alive() and not (tmp_path / "daemon.json").exists()


def test_serve_reads_scenarios_from_another_folder(tmp_path):
    """--scenarios: the scenarios live elsewhere; the token and the runs stay in the workspace."""
    elsewhere = tmp_path / "elsewhere"
    toy_workspace(tmp_path / "made").joinpath("scenarios").rename(elsewhere)
    ws = tmp_path / "ws"
    (ws / "scenarios" / "unused").mkdir(parents=True)
    port = free_port()
    t, box, ready = run_serve(ws, port, [], scenarios=elsewhere)
    try:
        assert ready.wait(WAIT_S)
        token = json.loads((ws / "daemon.json").read_text())["token"]
        deadline = time.monotonic() + WAIT_S
        while True:
            try:
                r = httpx.get(f"http://127.0.0.1:{port}/api/status",
                              headers={"Authorization": f"Bearer {token}"}, timeout=WAIT_S)
                break
            except httpx.TransportError:
                assert time.monotonic() < deadline
                time.sleep(0.05)
        assert [s["id"] for s in r.json()] == ["toy"]
    finally:
        if "server" in box:
            box["server"].should_exit = True
        t.join(WAIT_S)
    assert box["rc"] == 0
    assert (ws / "token").is_file()
    assert [p.name for p in elsewhere.iterdir()] == ["toy"]


def test_serve_refuses_a_missing_scenarios_folder(tmp_path, capsys):
    missing = tmp_path / "nope"
    assert main(["serve", "--workspace", str(tmp_path / "ws"), "--port", str(free_port()),
                 "--scenarios", str(missing)]) == 1
    assert capsys.readouterr().out.strip() == f"no folder {missing}"
    assert not (tmp_path / "ws" / "daemon.json").exists()


def test_serve_from_a_clone_writes_the_agents_mcp_config(tmp_path):
    ws = toy_workspace(tmp_path / "ws")
    clone = tmp_path / "clone"
    clone.mkdir()
    port = free_port()
    out: list[str] = []
    t, box, ready = run_serve(ws, port, out, agent_root=clone)
    try:
        assert ready.wait(WAIT_S)
        token = json.loads((ws / "daemon.json").read_text())["token"]
    finally:
        if "server" in box:
            box["server"].should_exit = True
        t.join(WAIT_S)
    mcp = json.loads((clone / ".mcp.json").read_text(encoding="utf-8"))
    assert mcp["mcpServers"]["playlikeme"] == {"type": "http", "url": f"http://127.0.0.1:{port}/mcp",
                                               "headers": {"Authorization": f"Bearer {token}"}}
    assert out[0].startswith("MCP config for coding agents written: .mcp.json")   # the banner comes last


def test_banner_keeps_the_address_whole():
    from pathlib import Path

    from playlikeme.daemon import banner
    said = (47615, "x" * 43, Path("workspace/token"), Path("workspace/daemon.log"))
    url = f"http://127.0.0.1:47615/?token={'x' * 43}"
    boxed = banner.lines(*said, columns=80)
    assert max(map(len, boxed)) <= 80 and f"| {url} |" in boxed
    assert url in banner.lines(*said, columns=60)   # too narrow for a box: the address alone
    assert any("\x1b[" in line and url in line for line in banner.lines(*said, fancy=True))
