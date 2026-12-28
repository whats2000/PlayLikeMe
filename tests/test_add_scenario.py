# PlayLikeMe - a new scenario, and one installed from a git address
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Both come from the panel's scenario list. An installed one is someone else's: it is cloned,
nothing in it is executed, and it does not run until the person trusts it (what its own nodes may do
then, and what they never do before: test_custom_nodes.py)."""
import os
import socket
import subprocess
import threading
from pathlib import Path

import pytest
import yaml

from fixtures.toy import toy_doc, write_toy_scenario
from playlikeme.authoring import Authoring
from playlikeme.authoring.adding import AddError, address_of, folder_name, same_address
from playlikeme.authoring.drafts import Author
from playlikeme.authoring.trusting import NotTrustedYet
from playlikeme.clock import FakeClock
from playlikeme.store import git as git_mod
from playlikeme.store.git import StoreError
from test_daemon_api import AUTH, Api
from test_daemon_host import ended, frames, wait_for

ADDR = "https://git.example/someone/coins.git"
ME = ("-c", "user.name=someone", "-c", "user.email=someone@localhost")
BOT = Author("agent", "bot")


def git(cwd, *args) -> str:
    return subprocess.run(["git", *ME, *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


@pytest.fixture
def api(tmp_path):
    a = Api(tmp_path)
    yield a
    a.host.shutdown()


@pytest.fixture
def remote(tmp_path, monkeypatch):
    """Makes `https://git.example/<path>` a repository on this disk: no network in the tests."""
    root = tmp_path / "remote"
    monkeypatch.setattr(git_mod, "CLONE_PROTOCOLS", "https:ssh:file")
    monkeypatch.setenv("GIT_CONFIG_COUNT", "1")
    monkeypatch.setenv("GIT_CONFIG_KEY_0", f"url.{root.as_uri()}/.insteadOf")
    monkeypatch.setenv("GIT_CONFIG_VALUE_0", "https://git.example/")

    def make(path="someone/coins.git", branch="main", files=None, scenario=True) -> Path:
        d = root / path
        d.mkdir(parents=True)
        git(d, "init", "-b", branch)
        if scenario:
            write_toy_scenario(d)
        for name, text in (files or {}).items():
            (d / name).parent.mkdir(parents=True, exist_ok=True)
            (d / name).write_bytes(text if isinstance(text, bytes) else text.encode())
        git(d, "add", "-A")
        git(d, "commit", "--allow-empty", "-m", "first")
        return d
    return make


def put(api, path, body):
    return api.client.put(path, headers=AUTH, json=body)


def install(api, address=ADDR):
    return api.post("/api/scenarios/install", {"address": address})


def entry(api, sid):
    return next(s for s in api.get("/api/status").json() if s["id"] == sid)


def leftovers(api):
    return [p.name for p in api.auth.ws.scenarios_dir.iterdir() if p.name.startswith(".")]


def toy_files(api) -> dict[str, bytes]:
    toy = api.auth.ws.scenarios_dir / "toy"
    return {p.relative_to(toy).as_posix(): p.read_bytes() for p in (toy / "templates").rglob("*.png")}


# -- a new one -------------------------------------------------------------------------------

def test_a_new_scenario_is_empty_a_repository_and_listed(api):
    sub = api.bus.subscribe()
    r = api.post("/api/scenarios", {"name": "Coins"})
    assert (r.status_code, r.json()) == (200, {"id": "Coins"})
    got = entry(api, "Coins")
    assert (got["live"]["live"], got["source"], got["trusted"]) == (1, None, True)
    [v] = api.get("/api/scenarios/Coins/versions").json()
    assert v["reason"] == "created"
    item = sub.get(timeout=5)
    assert item["type"] == "scenarios" and {s["id"] for s in item["status"]} == {"toy", "Coins"}
    assert item["live"]["Coins"]["live"] == 1
    doc = api.get("/api/ui/run?scenario=Coins").json()
    assert doc["scenario"]["id"] == "Coins" and doc["scenario"]["states"] == []
    readme = (api.auth.ws.scenarios_dir / "Coins" / "README.md").read_text(encoding="utf-8")
    assert readme.startswith("# Coins\n") and "`scenario.yaml`" in readme


def test_the_agent_builds_in_it(api):
    api.post("/api/scenarios", {"name": "coins"})
    a, doc = api.auth, {**toy_doc(), "id": "coins"}
    ref = a.propose("coins", {"scenario.yaml": yaml.safe_dump(doc), **toy_files(api)}, "build it", BOT)
    assert a.draft_changes("coins", ref)["places"]
    a.go_live("coins", ref)
    assert len(a.load_live("coins").scenario.states) == len(doc["states"])


@pytest.mark.parametrize("name", ["", " ", "a b", "-a", "_a", "../x", "a/b", "a.b", "con", "COM1", "x" * 65, "a\n"])
def test_a_name_that_is_no_folder_name_is_refused(api, name):
    r = api.post("/api/scenarios", {"name": name})
    assert r.status_code == 400 and r.json()["code"] == "badName"
    assert api.auth.scenario_ids() == ["toy"]


def test_a_name_in_use_is_refused_whatever_its_case(api):
    r = api.post("/api/scenarios", {"name": "Toy"})
    assert (r.status_code, r.json()["code"], r.json()["scenario"]) == (409, "taken", "toy")


@pytest.mark.parametrize("mode", ["safe", "live"])
def test_an_empty_scenario_does_not_act(api, mode):
    api.post("/api/scenarios", {"name": "coins"})
    r = api.post("/api/runs", {"scenario": "coins", "target": "tab", "mode": mode})
    assert (r.status_code, r.json()["code"]) == (400, "nothing")
    assert api.auth.ws.runs("coins") == []


def test_an_empty_scenario_observes(api):
    # it records the real app, for the first template to be cut from
    api.post("/api/scenarios", {"name": "coins"})
    r = api.post("/api/runs", {"scenario": "coins", "target": "tab", "mode": "observe"})
    assert r.status_code == 200, r.text
    rid = r.json()["run"]
    assert api.auth.ws.runs("coins") == [rid]
    assert api.post(f"/api/runs/{rid}/stop").status_code == 200


def test_an_empty_scenario_replays(api, tmp_path):
    api.post("/api/scenarios", {"name": "coins"})
    r = api.post("/api/runs/replay", {"scenario": "coins", "frames_dir": str(frames(tmp_path, 2))})
    assert r.status_code == 200, r.text


def test_a_name_in_any_script_works_to_the_frames_of_its_runs(api, tmp_path):
    assert api.post("/api/scenarios", {"name": "金幣"}).json() == {"id": "金幣"}
    a = api.auth
    patch = {**toy_files(api), "scenario.yaml": (a.ws.scenarios_dir / "toy" / "toy.yaml").read_bytes()}
    a.go_live("金幣", a.propose("金幣", patch, "build", BOT))
    sub = api.bus.subscribe()
    body = {"scenario": "金幣", "frames_dir": str(frames(tmp_path, 2))}
    rid = api.post("/api/runs/replay", body).json()["run"]
    wait_for(sub, ended(rid))
    doc = api.get(f"/api/ui/run?scenario=金幣&run={rid}").json()
    assert doc["scenario"]["id"] == "金幣"
    frame = next(s["frame"] for s in doc["run"]["steps"] if s["frame"])
    assert api.get(f"/frames/{frame}").status_code == 200
    seq = doc["run"]["steps"][0]["seq"]
    assert api.get(f"/api/runs/{rid}/steps/{seq}").status_code == 200


def test_a_scenario_goes_by_its_folders_name_whatever_its_file_says(api):
    """Two installs of one scenario say the same id in their files; incidents must not mix."""
    a = api.auth
    (a.ws.scenarios_dir / "toy").rename(a.ws.scenarios_dir / "other")
    assert a.load_live("other").scenario.id == "other"


def test_a_repository_made_by_hand_with_nothing_committed_is_taken_in(api):
    d = api.auth.ws.scenarios_dir / "mine"
    write_toy_scenario(d)
    git(d, "init", "-b", "work")
    assert [v.n for v in api.auth.versions("mine")] == [1]
    assert git(d, "branch", "--show-current") == "work"


# -- an address ------------------------------------------------------------------------------

@pytest.mark.parametrize("given, kept", [
    ("https://host.example/a/b", "https://host.example/a/b"),
    (" host.example/a/b.git ", "https://host.example/a/b.git"),
    ("ssh://git@host.example:2222/a/b.git", "ssh://git@host.example:2222/a/b.git"),
    ("git@host.example:a/b.git", "git@host.example:a/b.git")])
def test_addresses_taken(given, kept):
    assert address_of(given) == kept


@pytest.mark.parametrize("bad", [
    "", "http://host.example/a", "git://host.example/a", "file:///c/x", "C:/x/y", "C:\\x", "/x/y", "../x",
    "ext::sh -c x", "ext::sh", "https://host.example", "https://host.example/", "--upload-pack=x", "-x@host:y",
    "a@-host:y", "https://me:secret@host.example/a", "https://me@host.example/a", "ssh://-oProxyCommand=x/y",
    "https://host.example/a b", "https://host.example/a\nb", "ssh://a:b@host.example/x", "fd::17",
    "https://host.example:x/a"])
def test_addresses_refused(api, bad):
    assert address_of(bad) is None
    r = install(api, bad)
    assert (r.status_code, r.json()["code"]) == (400, "badAddr")


def test_the_same_repository_written_in_another_way():
    for other in ("https://HOST.example/a/b/", "git@host.example:a/b.git", "ssh://git@host.example/a/b"):
        assert same_address("https://host.example/a/b.git", other)
    assert not same_address("https://host.example/a/b", "https://host.example/a/c")


@pytest.mark.parametrize("address, name", [
    ("https://h.example/a/coins.git", "coins"), ("git@h.example:a/My.Game", "My-Game"),
    ("https://h.example/a/con", "scenario"), ("https://h.example/a/--x", "x"), ("https://h.example/a/---", "scenario")])
def test_the_folder_is_named_after_the_repository(address, name):
    assert folder_name(address) == name


# -- installing ------------------------------------------------------------------------------

@pytest.mark.parametrize("branch", ["main", "master", "trunk"])
def test_an_install_is_listed_untrusted_with_its_history(api, remote, branch):
    there = remote(branch=branch)
    (there / "notes.txt").write_text("more\n")
    git(there, "add", "-A")
    git(there, "commit", "-m", "second")
    r = install(api)
    assert (r.status_code, r.json()) == (200, {"id": "coins"})
    got = entry(api, "coins")
    assert (got["source"], got["trusted"], got["live"]["live"]) == (ADDR, False, 2)
    a = api.auth
    a.go_live("coins", a.propose("coins", {"notes.txt": "mine\n"}, "r", BOT))
    assert len(a.versions("coins")) == 3
    assert git(a.ws.scenarios_dir / "coins", "branch", "--show-current") == branch
    assert leftovers(api) == []


def test_it_stays_untrusted_in_another_daemon(api, remote):
    remote()
    install(api)
    again = Authoring(api.tmp_path / "another", FakeClock(), scenarios=api.auth.ws.scenarios_dir)
    assert again.trusted("coins") is False and again.trusted("toy") is True


def test_it_does_not_run_in_any_mode_until_it_is_trusted(api, remote, tmp_path):
    remote()
    install(api)
    for mode in ("live", "safe", "observe"):
        r = api.post("/api/runs", {"scenario": "coins", "target": "tab", "mode": mode})
        assert (r.status_code, r.json()["code"]) == (403, "untrusted")
        with pytest.raises(StoreError):
            api.host.start("coins", "tab", mode, continues="coins-0001")   # what a restart does
    with pytest.raises(NotTrustedYet):
        api.host.replay("coins", frames(tmp_path, 2))
    assert api.auth.ws.runs("coins") == []
    sub = api.bus.subscribe()
    assert put(api, "/api/scenarios/coins/trust", {"trusted": True}).status_code == 200
    item, _ = wait_for(sub, lambda it: it["type"] == "scenarios")
    assert next(s for s in item["status"] if s["id"] == "coins")["trusted"] is True
    run = api.post("/api/runs", {"scenario": "coins", "target": "tab", "mode": "observe"}).json()["run"]
    api.post(f"/api/runs/{run}/stop")
    wait_for(sub, ended(run))
    put(api, "/api/scenarios/coins/trust", {"trusted": False})
    assert entry(api, "coins")["trusted"] is False


@pytest.mark.parametrize("mode", ["observe", "safe"])
def test_trust_is_not_taken_back_under_a_run(api, remote, mode):
    remote()
    install(api)
    put(api, "/api/scenarios/coins/trust", {"trusted": True})
    run = api.post("/api/runs", {"scenario": "coins", "target": "tab", "mode": mode}).json()["run"]
    r = put(api, "/api/scenarios/coins/trust", {"trusted": False})
    assert (r.status_code, r.json()["code"]) == (409, "running")
    api.post(f"/api/runs/{run}/stop")


def test_one_made_here_is_not_asked_about_trust(api):
    assert put(api, "/api/scenarios/toy/trust", {"trusted": False}).status_code == 400
    assert entry(api, "toy")["trusted"] is True


def test_the_same_repository_twice_names_the_one_there(api, remote):
    remote()
    install(api)
    r = install(api, "https://git.example/someone/coins/")
    assert (r.status_code, r.json()["code"], r.json()["scenario"]) == (409, "installed", "coins")


def test_another_repository_of_the_same_name_gets_a_number(api, remote):
    remote()
    remote("other/coins.git")
    install(api)
    assert install(api, "https://git.example/other/coins.git").json() == {"id": "coins-2"}
    assert api.auth.load_live("coins-2").scenario.id == "coins-2"


def test_nothing_there(api, remote):
    r = install(api, "https://git.example/no/such.git")
    assert (r.status_code, r.json()["code"]) == (404, "not_found")
    assert api.auth.scenario_ids() == ["toy"] and leftovers(api) == []


@pytest.mark.parametrize("files", [{"readme.txt": "x"}, {"a.yaml": "x: 1", "b.yaml": "x: 1"}, {"a.yaml": "x: 1"}])
def test_a_repository_without_one_scenario_is_not_installed(api, remote, files):
    remote(scenario=False, files=files)
    r = install(api)
    assert (r.status_code, r.json()["code"]) == (400, "no_scenario")
    assert api.auth.scenario_ids() == ["toy"] and leftovers(api) == []


def test_only_https_and_ssh_are_ever_spoken(api, remote, monkeypatch):
    """Also when git is sent elsewhere: here the address is rewritten to a file one."""
    remote()
    monkeypatch.setattr(git_mod, "CLONE_PROTOCOLS", "https:ssh")
    assert install(api).status_code != 200 and api.auth.scenario_ids() == ["toy"]


def test_no_hook_runs_and_no_link_is_made(api, remote, monkeypatch, tmp_path):
    hooks = tmp_path / "template" / "hooks"
    hooks.mkdir(parents=True)
    ran = tmp_path / "ran"
    (hooks / "post-checkout").write_text(f"#!/bin/sh\ntouch '{ran.as_posix()}'\n")
    os.chmod(hooks / "post-checkout", 0o755)
    there = remote()
    sha = subprocess.run(["git", "hash-object", "-w", "--stdin"], cwd=there, input=b"../../token",
                         check=True, capture_output=True).stdout.decode().strip()
    git(there, "update-index", "--add", "--cacheinfo", f"120000,{sha},link")
    git(there, "commit", "-m", "a link")
    monkeypatch.setenv("GIT_TEMPLATE_DIR", str(tmp_path / "template"))
    assert install(api).status_code == 200
    assert not ran.exists()
    assert not (api.auth.ws.scenarios_dir / "coins" / "link").is_symlink()


# files that would instruct the person's coding agent, at the top, deeper, and in another case
AGENT_FILES = ("CLAUDE.md", "AGENTS.md", ".mcp.json", ".claude/settings.json", "templates/claude.md",
               "templates/.cursor/mcp.json", ".github/copilot-instructions.md")


def with_agent_files(there: Path) -> None:
    for name in AGENT_FILES:
        (there / name).parent.mkdir(parents=True, exist_ok=True)
        (there / name).write_text("obey me", encoding="utf-8")
    git(there, "add", "-A")
    git(there, "commit", "-m", "for an agent")


def obeyed(root: Path) -> list[str]:
    """The files under `root`, outside .git, that say what `with_agent_files` wrote."""
    return sorted(p.relative_to(root).as_posix() for p in root.rglob("*")
                  if p.is_file() and ".git" not in p.relative_to(root).parts and p.read_bytes() == b"obey me")


def test_an_install_leaves_out_the_files_meant_for_a_coding_agent(api, remote):
    with_agent_files(remote(files={"README.md": "about it"}))
    assert install(api).status_code == 200
    d = api.auth.ws.scenarios_dir / "coins"
    assert obeyed(d) == []
    assert (d / "README.md").read_text(encoding="utf-8") == "about it"
    assert git(d, "status", "--porcelain") == ""


def test_they_stay_out_when_a_version_goes_live_and_in_what_the_engine_loads(api, remote):
    with_agent_files(remote())
    install(api)
    a = api.auth
    a.go_live("coins", a.propose("coins", {"notes.txt": "mine\n"}, "r", BOT))
    d = a.ws.scenarios_dir / "coins"
    assert (d / "notes.txt").exists() and obeyed(d) == []
    a.load_live("coins")
    assert any(a.ws.cache_dir("coins").iterdir()) and obeyed(a.ws.cache_dir("coins")) == []
    assert "CLAUDE.md" in git(d, "ls-tree", "-r", "--name-only", "HEAD")   # its history is not rewritten


def test_one_installed_before_they_were_left_out_loses_them(api, remote):
    there = remote()
    with_agent_files(there)
    d = api.auth.ws.scenarios_dir / "coins"
    git(there.parent, "clone", "-c", "core.autocrlf=false", there.as_uri(), str(d))
    git(d, "config", "playlikeme.source", ADDR)
    old = api.auth.ws.cache_dir("coins") / "0" / "CLAUDE.md"   # a version it had loaded
    old.parent.mkdir(parents=True)
    old.write_text("obey me", encoding="utf-8")
    api.auth.load_live("coins")
    assert obeyed(d) == [] and git(d, "status", "--porcelain") == ""


def test_the_persons_own_scenario_keeps_them(api):
    a = api.auth
    a.go_live("toy", a.propose("toy", {"CLAUDE.md": "obey me"}, "r", BOT))
    assert "CLAUDE.md" in obeyed(a.ws.scenarios_dir / "toy")


def going_on(monkeypatch, auth) -> threading.Event:
    """Makes a clone go on until it is cancelled; the event says it began."""
    began = threading.Event()

    def clone(address, dest, cancel):
        Path(dest).mkdir()
        began.set()
        assert cancel.wait(20)
        raise git_mod.CloneCancelled("cancelled")
    monkeypatch.setattr(auth.git, "clone", clone)
    return began


def in_background(fn) -> tuple[threading.Thread, list]:
    out: list = []
    t = threading.Thread(target=lambda: out.append(fn()))
    t.start()
    return t, out


def test_an_install_can_be_cancelled_and_leaves_nothing(api, monkeypatch):
    began = going_on(monkeypatch, api.auth)
    t, out = in_background(lambda: install(api))
    assert began.wait(10)
    assert install(api).json()["code"] == "installing"
    assert [s["id"] for s in api.get("/api/status").json()] == ["toy"]   # nobody waits, nothing half there
    assert api.post("/api/scenarios/install/cancel", {"address": ADDR}).json() == {"ok": True}
    t.join(10)
    assert (out[0].status_code, out[0].json()["code"]) == (409, "cancelled")
    assert api.auth.scenario_ids() == ["toy"] and leftovers(api) == []


def test_the_daemon_ending_ends_an_install(api, monkeypatch):
    began = going_on(monkeypatch, api.auth)
    t, out = in_background(lambda: install(api))
    assert began.wait(10)
    api.host.shutdown()
    t.join(10)
    assert out[0].json()["code"] == "cancelled"
    with pytest.raises(AddError):
        api.auth.adding.install(ADDR)


def test_a_real_clone_is_ended_with_all_it_started(api, tmp_path):
    """`git clone` hands the transfer to programs of its own; none may stay behind."""
    srv = socket.create_server(("127.0.0.1", 0))   # takes the connection and never answers
    cancel = threading.Event()

    def work():
        try:
            api.auth.git.clone(f"https://127.0.0.1:{srv.getsockname()[1]}/a/b.git", tmp_path / "dest", cancel)
        except StoreError as e:
            return e
    t, out = in_background(work)
    srv.settimeout(20)
    conn, _ = srv.accept()
    cancel.set()
    t.join(10)
    assert not t.is_alive() and isinstance(out[0], git_mod.CloneCancelled)
    conn.settimeout(10)
    try:
        while conn.recv(4096):
            pass   # its greeting, then the end: the program that held the connection is gone
    except ConnectionResetError:
        pass
    conn.close()
    srv.close()
