# PlayLikeMe - a scenario's own nodes, and trusting one from someone else
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The node somebody else wrote runs with the person's rights, so nothing of it runs before they trust
the scenario. Code that runs leaves a line in a file here (fixtures/own_nodes.py): what must not run
is seen not to have, rather than assumed."""
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

import anyio
import pytest

from fixtures import remote as backends
from fixtures.own_nodes import WANTS, chooses, ran, row, text_using, wheel
from fixtures.toy import render, write_toy_scenario
from fixtures.workspace import toy_workspace
from playlikeme import nodes_cli
from playlikeme.authoring.core import Authoring
from playlikeme.authoring.drafts import Author, ProposeError
from playlikeme.cli import main
from playlikeme.clock import FakeClock
from playlikeme.imageio import write_image
from playlikeme.mcp import tools
from playlikeme.mcp.server import build_mcp
from playlikeme.nodes import local
from playlikeme.scenario.load import ScenarioError, load_scenario
from playlikeme.store import packages
from playlikeme.store.git import StoreError
from test_add_scenario import ADDR, api, entry, git, in_background, install, put, remote  # noqa: F401
from test_daemon_host import ended, wait_for
from test_run_process import finished, hosted, step, until  # noqa: F401

BOT = Author("agent", "bot")
TRUST = "/api/scenarios/coins/trust"


@pytest.fixture(autouse=True)
def mark(tmp_path, monkeypatch):
    """What of the scenarios' code ran, in order."""
    file = tmp_path / "ran.txt"
    monkeypatch.setenv("PLM_TEST_MARK", str(file))
    return lambda: file.read_text().split() if file.exists() else []


@pytest.fixture
def pictures(tmp_path):
    d = tmp_path / "pictures"
    for i in range(3):
        write_image(d / f"{i:03d}.png", render("list"))
    return d


def someones(remote, which=2, **more):  # noqa: F811
    """A repository whose scenario has a node of its own."""
    return remote(files={"toy.yaml": text_using(), **chooses(which), **{k.replace("__", "/"): v for k, v in more.items()}})


def trust(api, on=True):  # noqa: F811
    return put(api, TRUST, {"trusted": on})


def clicks(host, auth, sid, pictures) -> list:
    """Where a replay of `sid` would click, step by step."""
    sub = host.bus.subscribe()
    rid = host.replay(sid, pictures)
    end, seen = wait_for(sub, ended(rid))
    assert end["status"] == "stopped", end
    return [w["at"] for it in seen if it["type"] == "step" for w in it["would"] or []]


# -- before trust ----------------------------------------------------------------------------

def test_nothing_of_it_runs_before_it_is_trusted(api, remote, mark, pictures, tmp_path, capsys):  # noqa: F811
    install_py = {"nodes/install.py": ran("install")}
    remote(files={"toy.yaml": text_using(), **chooses(2), **WANTS, **install_py})
    a, sid = api.auth, "coins"
    assert install(api).status_code == 200
    got = entry(api, sid)
    assert (got["trusted"], got["code"]) == (False, True)
    # looking at it
    assert [f["path"] for f in api.get(f"/api/scenarios/{sid}/code").json()["files"]] == sorted(
        [*chooses(2), *WANTS, *install_py])
    assert api.get(f"/api/ui/run?scenario={sid}").json()["scenario"]["id"] == sid
    assert api.get(f"/api/scenarios/{sid}").status_code == 200
    # changing it, down to a version going live
    ref = a.propose(sid, {"nodes/choose.py": chooses(1)["nodes/choose.py"], "nodes/requirements.txt": "x\n"}, "r", BOT)
    assert {c["path"] for c in a.draft_changes(sid, ref)["changes"]} == {"nodes/choose.py", "nodes/requirements.txt"}
    n = ref.rpartition("/")[2]
    frame = api.bundle(f"{sid}-000001-stuck")
    where = "states.list.events.take.conditions[3]"
    refused = [api.post(f"/api/scenarios/{sid}/drafts/{n}/verify"),
               api.post(f"/api/scenarios/{sid}/identify", {"frame": frame}),
               api.post(f"/api/scenarios/{sid}/test", {"frame": frame, "where": where}),
               *(api.post("/api/runs", {"scenario": sid, "target": "tab", "mode": m}) for m in ("observe", "safe", "live"))]
    assert [(r.status_code, r.json()["code"]) for r in refused] == [(403, "untrusted")] * 6
    with pytest.raises(StoreError, match="not trusted yet"):
        api.host.replay(sid, pictures)
    a.go_live(sid, ref)
    a.tidy_cache(sid)
    # another engine on it, and the command line, also on the folder a version was exported to
    again = Authoring(tmp_path / "another", FakeClock(), scenarios=a.ws.scenarios_dir)
    assert again.load_live(sid).nodes.unexamined and not again.trusted(sid)
    folder = a.ws.scenarios_dir / sid
    for file in (folder / "toy.yaml", a.live_root(sid) / "toy.yaml"):
        capsys.readouterr()
        assert main(["check", str(file)]) == 0
        assert "not trusted yet" in capsys.readouterr().out
        assert main(["replay", str(file), str(pictures)]) == 1
        assert main(["run", str(file), "--target", "tab"]) == 1
        assert capsys.readouterr().out.count("not trusted yet") == 2
    assert main(["nodes", "test", str(folder)]) == 1
    assert mark() == []
    assert not (folder / ".plm" / "packages").exists()


def test_a_node_that_was_not_looked_at_never_runs(tmp_path, mark):
    file = write_toy_scenario(tmp_path / "coins", None)
    for name, text in {"toy.yaml": text_using(), **chooses(0)}.items():
        nodes_cli._write(file.parent / name, text)
    loaded = load_scenario(file)          # what forgetting to pass the permission does
    cls = loaded.nodes.resolve("local.choose", 1)
    with pytest.raises(local.NotTrusted):
        cls().run(None, None)
    assert mark() == []
    assert load_scenario(file, code=local.Code()).nodes.resolve("local.choose", 1)().spec.version == "1.2.0"
    assert mark() == ["init", "choose"]


# -- trusting --------------------------------------------------------------------------------

def test_trusting_installs_what_it_asks_for_and_then_it_runs(api, remote, mark, pictures):  # noqa: F811
    uses = "import tinyplm, made_here\nassert (tinyplm.VALUE, made_here.VALUE) == (7, 8)\n"
    remote(files={"toy.yaml": text_using(), **chooses(2, uses), **WANTS,
                  "nodes/install.py": ran("install") + "import tinyplm\nopen('made_here.py', 'w').write('VALUE = 8')\n"})
    install(api)
    assert trust(api).json() == {"ok": True}
    assert mark() == ["install"]                      # its packages, and nothing else yet
    assert entry(api, "coins")["trusted"] is True
    assert clicks(api.host, api.auth, "coins", pictures)[0] == row(2)
    folder = api.auth.ws.scenarios_dir / "coins"
    [kept] = (folder / ".plm" / "packages").iterdir()
    assert (kept / "tinyplm.py").exists() and not list(kept.glob("*.txt"))
    # its versions do not hold them, and a version that asks for none lets them go
    assert git(folder, "status", "--porcelain") == ""
    a = api.auth
    plain = {**chooses(1), "nodes/requirements.txt": None, "nodes/install.py": None}
    a.go_live("coins", a.propose("coins", plain, "no packages", BOT))
    assert clicks(api.host, a, "coins", pictures)[0] == row(1)
    # deleting the scenario deletes them
    api.post("/api/scenarios/coins/delete", {"forGood": True})
    assert not folder.exists()


def held_up(remote, tmp_path):  # noqa: F811
    """A scenario whose install.py goes on until the file `go` is there; what it is told to wait for."""
    go = tmp_path / "go"
    remote(files={"toy.yaml": text_using(), **chooses(2), "nodes/install.py":
                  ran("install") + f"import time, pathlib\nwhile not pathlib.Path({str(go)!r}).exists(): time.sleep(.05)\n"})
    return go


def soon(what, timeout=20):
    deadline = time.monotonic() + timeout
    while not what():
        assert time.monotonic() < deadline
        time.sleep(.05)


def test_cancelling_leaves_it_untrusted_with_nothing_installed(api, remote, mark, tmp_path):  # noqa: F811
    held_up(remote, tmp_path)
    install(api)
    t, out = in_background(lambda: trust(api))
    soon(mark)
    assert entry(api, "coins")["trusted"] is False     # nobody else waits for it
    assert api.post(TRUST + "/cancel").json() == {"ok": True}
    t.join(15)
    assert (out[0].status_code, out[0].json()["code"]) == (409, "cancelled")
    assert entry(api, "coins")["trusted"] is False
    assert list((api.auth.ws.scenarios_dir / "coins" / ".plm" / "packages").iterdir()) == []
    assert api.post(TRUST + "/cancel").status_code == 200    # nothing to cancel is no error


def test_trusting_twice_is_one_install(api, remote, mark, tmp_path):  # noqa: F811
    go = held_up(remote, tmp_path)
    install(api)
    first = in_background(lambda: trust(api))
    soon(mark)
    second = in_background(lambda: trust(api))
    time.sleep(.3)
    go.touch()
    for t, out in (first, second):
        t.join(20)
        assert out[0].status_code == 200
    assert mark() == ["install"] and entry(api, "coins")["trusted"] is True


def test_what_does_not_install_is_said_and_can_be_tried_again(api, remote, tmp_path):  # noqa: F811
    ok = tmp_path / "ok"
    remote(files={"toy.yaml": text_using(), **chooses(2), "nodes/install.py":
                  f"import pathlib, sys\nprint('looking for it')\nif not pathlib.Path({str(ok)!r}).exists(): sys.exit('no luck')\n"})
    install(api)
    r = trust(api)
    body = r.json()
    assert (r.status_code, body["code"], body["why"]) == (502, "packages", {"kind": "other", "package": None})
    assert set(body["output"][-2:]) == {"looking for it", "no luck"}
    assert "no luck" in body["error"]
    assert entry(api, "coins")["trusted"] is False
    assert list((api.auth.ws.scenarios_dir / "coins" / ".plm" / "packages").iterdir()) == []
    ok.touch()
    assert trust(api).status_code == 200


@pytest.mark.parametrize("said,why", [
    ("  × No solution found when resolving dependencies:\n  ╰─▶ Because nosuch was not found in the package registry and "
     "you require nosuch>=2,\n      we can conclude that your requirements are unsatisfiable.", ("not_found", "nosuch>=2")),
    ("Because only numpy<=2.4 is available and you require numpy>=99, we can conclude", ("not_found", "numpy>=99")),
    ("ERROR: No matching distribution found for nosuch>=2", ("not_found", "nosuch>=2")),
    ("error: Failed to fetch: `https://pypi.example/simple/a/`\n  Caused by: operation timed out", ("offline", None)),
    ("error: Failed to build `a==1`", ("other", None)),
])
def test_why_it_did_not_install(said, why):
    e = packages.PackagesError(said.splitlines())
    assert (e.why["kind"], e.why["package"]) == why
    assert "\n" not in str(e)


def test_only_comments_ask_for_nothing(tmp_path):
    nodes_cli._write(tmp_path / "nodes" / "requirements.txt", "# one a line\n\n   # or none\n")
    assert packages.key(tmp_path) is None
    nodes_cli._write(tmp_path / "nodes" / "requirements.txt", "# one a line\ntinyplm\n")
    assert packages.key(tmp_path) is not None


# -- who is asked ------------------------------------------------------------------------------

def engine(tmp_path, name, scenarios):
    return Authoring(tmp_path / name, FakeClock(), scenarios=scenarios)


def test_one_cloned_by_hand_is_asked_about_and_keeps_its_files(remote, tmp_path, mark):  # noqa: F811
    there = remote(files={"toy.yaml": text_using(), **chooses(2), "CLAUDE.md": "notes"})
    mine = tmp_path / "mine"
    mine.mkdir()
    git(mine, "clone", there.as_uri(), "coins")
    assert main(["replay", str(mine / "coins" / "toy.yaml"), str(tmp_path)]) == 1     # no engine saw it yet
    a = engine(tmp_path, "one", mine)
    assert (a.trusted("coins"), a._repo("coins").source) == (False, there.as_uri())
    assert (mine / "coins" / "CLAUDE.md").exists() and mark() == []
    assert engine(tmp_path, "two", mine).trusted("coins") is False
    a.trust("coins", True)
    assert engine(tmp_path, "three", mine).trusted("coins") is True
    assert (mine / "coins" / "CLAUDE.md").exists()


def test_one_made_here_copied_in_or_used_before_is_not_asked_about(remote, tmp_path):  # noqa: F811
    there = remote(files={"toy.yaml": text_using(), **chooses(2)})
    mine = tmp_path / "mine"
    mine.mkdir()
    git(mine, "clone", there.as_uri(), "before")
    with (mine / "before" / ".git" / "info" / "exclude").open("a") as f:
        f.write("runs/\nincidents/\n.plm/\n")                        # what an engine leaves there
    git(mine, "clone", there.as_uri(), "copied")
    git_dir = mine / "copied" / ".git"
    git_dir.rename(tmp_path / "gone")
    git(mine, "init", "here")
    for p in there.iterdir():
        if p.name != ".git":
            (shutil.copytree if p.is_dir() else shutil.copy)(p, mine / "here" / p.name)
    a = engine(tmp_path, "one", mine)
    assert {s: a.trusted(s) for s in a.scenario_ids()} == {"before": True, "copied": True, "here": True}
    assert a.load_live("copied").nodes.own


def test_a_clones_address_is_kept_without_its_password(remote, tmp_path):  # noqa: F811
    there = remote()
    mine = tmp_path / "mine"
    mine.mkdir()
    git(mine, "clone", there.as_uri(), "coins")
    log = mine / "coins" / ".git" / "logs" / "HEAD"
    log.write_text(log.read_text().replace(there.as_uri(), "https://me:secret@git.example/a/coins.git"))
    assert engine(tmp_path, "one", mine)._repo("coins").source == "https://git.example/a/coins.git"


def test_an_agent_is_told_and_cannot_answer_for_the_person(api, remote):  # noqa: F811
    remote()
    install(api)
    for said in (tools.get_status(api.auth), tools.list_scenarios(api.auth)):
        [coins] = [x for x in said[0]["text"].splitlines() if "not trusted yet" in x]
        assert "only the author can trust it" in coins
    assert ADDR in tools.get_status(api.auth)[0]["text"]
    named = {n for n, f in vars(tools).items() if callable(f)} | {t.name for t in anyio.run(build_mcp(api.auth).list_tools)}
    assert "propose_change" in named and not [n for n in named if "trust" in n.lower()]


# -- using them --------------------------------------------------------------------------------

def template(tmp_path, name="closest") -> dict[str, str]:
    """The files `playlikeme nodes new` writes, as a patch."""
    folder = Path(tempfile.mkdtemp(dir=tmp_path))
    assert main(["nodes", "new", str(folder), name]) == 0
    return {p.relative_to(folder).as_posix(): p.read_text(encoding="utf-8") for p in folder.rglob("*") if p.is_file()}


def test_the_template_goes_from_a_draft_to_a_run(api, tmp_path, pictures):  # noqa: F811
    a = api.auth
    ref = a.propose("toy", {"toy.yaml": text_using("local.best_offer"), **template(tmp_path, "best_offer")}, "choose", BOT)
    changes = a.draft_changes("toy", ref)["changes"]
    code = {c["path"]: c for c in changes if c["scope"] == "code"}
    assert "code" in a.draft_changes("toy", ref)["places"]
    assert set(code) == {f"nodes/{n}" for n in ("__init__.py", "best_offer.py", "requirements.txt", "tests/test_best_offer.py")}
    made = code["nodes/best_offer.py"]
    assert made["kind"] == "new" and ["+", "class BestOffer(Node):"] in made["raw"]["lines"] and not made["raw"]["truncated"]
    assert [u["event"] for u in made["uses"]] == ["take"]
    assert "nodes/best_offer.py" in (why := a.verify("toy", ref).why_not) and "__pycache__" not in why
    a.go_live("toy", ref)
    assert clicks(api.host, a, "toy", pictures)[0] == row(2)       # 12, 73, 40: the closest to 50 is 40
    frame = api.bundle()
    got = api.post("/api/scenarios/toy/test", {"frame": frame, "where": "states.list.events.take.conditions[3]"}).json()
    assert got[-1]["check"] == "true"
    # one line changed is one line shown
    text = template(tmp_path, "best_offer")["nodes/best_offer.py"]
    ref = a.propose("toy", {"nodes/best_offer.py": text.replace('version="1.0.0"', 'version="1.0.1"')}, "later", BOT)
    [c] = a.draft_changes("toy", ref)["changes"]
    assert (c["kind"], [k for k, _ in c["raw"]["lines"] if k != " "]) == ("changed", ["-", "+"])


def test_a_run_in_its_own_process_uses_them_and_takes_a_new_version(hosted, mark):  # noqa: F811
    auth, sub, host = hosted(backends.rows)
    auth.go_live("toy", auth.propose("toy", {"toy.yaml": text_using(), **chooses(0)}, "own", BOT))
    rid = host.start("toy", "tab", mode="observe")

    def clicks_at(at):
        return lambda it: step(it) and any(x["at"] == at for x in it["would"] or [])
    until(sub, clicks_at(row(0)))
    auth.go_live("toy", auth.propose("toy", {"nodes/choose.py": chooses(1)["nodes/choose.py"]}, "another row", BOT))
    assert until(sub, clicks_at(row(1)))[0]["run"] == rid
    host.stop(rid)
    finished(host, rid, sub)


def test_the_same_name_in_two_scenarios_is_two_nodes(tmp_path, pictures, api):  # noqa: F811
    a = api.auth
    write_toy_scenario(a.ws.scenarios_dir / "other")
    for sid, which in (("toy", 0), ("other", 1)):
        a.go_live(sid, a.propose(sid, {"toy.yaml": text_using(), **chooses(which)}, "own", BOT))
    assert clicks(api.host, a, "toy", pictures)[0] == row(0)
    assert clicks(api.host, a, "other", pictures)[0] == row(1)
    assert clicks(api.host, a, "toy", pictures)[0] == row(0)


# -- when it goes wrong ------------------------------------------------------------------------

@pytest.mark.parametrize("files,said", [
    ({"nodes/choose.py": "x = 1\ndef broken(:\n"}, "nodes/choose.py line 2: SyntaxError"),
    ({"nodes/choose.py": "import nosuchpackage\n"}, "nodes/choose.py line 1: ModuleNotFoundError: No module named 'nosuchpackage'"),
    ({"nodes/choose.py": "raise SystemExit(3)\n"}, "nodes/choose.py line 1: SystemExit"),
    ({"nodes/__init__.py": ""}, "unknown node local.choose"),
    ({"nodes/choose.py": chooses(0)["nodes/choose.py"].replace("local.choose", "core.pick")}, "named local.<name>"),
])
def test_one_that_does_not_load_says_where(tmp_path, files, said):
    file = write_toy_scenario(tmp_path / "coins")
    for name, text in {"toy.yaml": text_using(), **chooses(0), **files}.items():
        nodes_cli._write(file.parent / name, text)
    with pytest.raises(ScenarioError) as e:
        load_scenario(file, code=local.Code())
    assert said in str(e.value) and "\n" not in str(e.value)
    if "__init__" not in str(files):
        assert load_scenario(file).nodes.unexamined          # it can still be looked at


def test_a_node_that_fails_stops_its_own_scenario_only(api, pictures, monkeypatch):  # noqa: F811
    a = api.auth
    write_toy_scenario(a.ws.scenarios_dir / "other")
    with pytest.raises(ProposeError, match="nodes/choose.py line 1: ZeroDivisionError"):
        a.propose("toy", {"toy.yaml": text_using(), **chooses(0), "nodes/choose.py": "1 / 0\n"}, "bad", BOT)
    a.go_live("toy", a.propose("toy", {"toy.yaml": text_using(), **chooses(9)}, "there is no row 9", BOT))
    sub = api.bus.subscribe()
    rid = api.host.replay("toy", pictures)
    _, seen = wait_for(sub, lambda it: it["type"] == "step" and it["run"] == rid and it["pause"])
    line = next(i for i, x in enumerate(chooses(9)["nodes/choose.py"].splitlines(), 1) if ".value[" in x)
    assert seen[-1]["pause"]["reason"].endswith(f"(IndexError, nodes/choose.py:{line}).")
    api.host.stop(rid)
    rid = api.host.replay("other", pictures)
    assert wait_for(sub, ended(rid))[0]["status"] == "stopped"


# -- reading the code ----------------------------------------------------------------------------

def test_the_code_is_read_as_text(api, remote, mark):  # noqa: F811
    long = "x = 1\n" * 60_000
    remote(files={"toy.yaml": text_using(), **chooses(2), "nodes/data.bin": b"\0\1", "nodes/long.py": long,
                  "nodes/broken.py": "def (:\n", "nodes/tests/test_choose.py": "pass\n"})
    install(api)
    got = api.get("/api/scenarios/coins/code").json()
    texts = {f["path"]: f["text"] for f in got["files"]}
    assert list(texts) == ["nodes/__init__.py", "nodes/broken.py", "nodes/choose.py", "nodes/data.bin", "nodes/long.py",
                           "nodes/tests/test_choose.py"]
    assert texts["nodes/data.bin"] is None and texts["nodes/long.py"] is None and texts["nodes/broken.py"] == "def (:\n"
    [node] = got["nodes"]
    lines = texts["nodes/choose.py"].splitlines()
    assert (node["node"], node["file"]) == ("local.choose", "nodes/choose.py")
    assert lines[node["from"] - 1] == "@register" and "Result(Verdict.TRUE" in lines[node["to"] - 1]
    assert api.get("/api/scenarios/toy/code").json() == {"files": [], "nodes": []}
    assert api.get("/api/scenarios/coins/code?ref=v9").status_code == 400
    assert api.client.get("/api/scenarios/coins/code").status_code == 401
    assert mark() == []


# -- the command line ------------------------------------------------------------------------------

def test_starting_a_node_never_overwrites_and_its_tests_run(tmp_path, capsys):
    folder = write_toy_scenario(tmp_path / "coins").parent
    assert main(["nodes", "new", str(folder), "best_offer"]) == 0
    assert main(["nodes", "new", str(folder / "toy.yaml"), "second"]) == 0
    (folder / "nodes" / "second.py").write_text("mine")
    assert main(["nodes", "new", str(folder), "second"]) == 1
    assert (folder / "nodes" / "second.py").read_text() == "mine"
    for bad in ("Best", "2nd", "../out", "tests", "install", ""):
        assert main(["nodes", "new", str(folder), bad]) == 1
    assert main(["nodes", "new", str(tmp_path / "nowhere"), "x"]) == 1
    names = sorted(p.relative_to(folder).as_posix() for p in (folder / "nodes").rglob("*") if p.is_file())
    assert names == ["nodes/__init__.py", "nodes/best_offer.py", "nodes/requirements.txt", "nodes/second.py",
                     "nodes/tests/test_best_offer.py", "nodes/tests/test_second.py"]


def cli(*args):
    """In a process of its own, as a person runs it: a node's tests import `nodes` by name."""
    start = "import sys; from playlikeme.cli import main; sys.exit(main(sys.argv[1:]))"
    p = subprocess.run([sys.executable, "-c", start, *args], capture_output=True, text=True, timeout=60)
    return p.returncode, p.stdout + p.stderr


def test_the_tests_of_nodes_run_for_the_folder_and_for_a_draft(tmp_path):
    a = Authoring(toy_workspace(tmp_path), FakeClock())
    ref = a.propose("toy", template(tmp_path), "a node", BOT)
    folder = a.ws.scenarios_dir / "toy"
    code, said = cli("nodes", "test", str(folder), "--draft", ref.rpartition("/")[2])
    assert code == 0 and "Ran 4 tests" in said, said
    assert cli("nodes", "test", str(folder)) == (1, "error: toy has no tests of its nodes (nodes/tests/)\n")
    assert cli("nodes", "test", str(folder), "--draft", "9") == (1, "error: toy has no draft 9\n")
    fails = "import unittest\nclass T(unittest.TestCase):\n    def test(self): self.fail('wrong')\n"
    ref = a.propose("toy", {**template(tmp_path), "nodes/tests/test_closest.py": fails}, "a failing one", BOT)
    code, said = cli("nodes", "test", str(folder), "--draft", ref.rpartition("/")[2])
    assert code == 1 and "wrong" in said


def test_a_local_package_is_a_whole_wheel(tmp_path):
    """The one the tests install, as an installer reads it."""
    nodes_cli._write(tmp_path / "nodes" / "requirements.txt", WANTS["nodes/requirements.txt"])
    (tmp_path / "nodes" / "tinyplm-1.0-py3-none-any.whl").write_bytes(wheel())
    got = packages.install(tmp_path / "packages", tmp_path)
    assert (got / "tinyplm.py").read_text() == "VALUE = 7\n" and packages.installed(tmp_path / "packages", tmp_path) == got
    aside = tmp_path / "packages" / "old"
    aside.mkdir()
    assert packages.tidy(tmp_path / "packages", {got.name}) == ["old"] and got.is_dir()


def test_one_install_at_a_time_for_one_folder(tmp_path, monkeypatch):
    nodes_cli._write(tmp_path / "nodes" / "install.py", "pass\n")
    began = []

    def fill(target, nodes, cancel):
        began.append(target)
        time.sleep(.2)
    monkeypatch.setattr(packages, "_fill", fill)
    ts = [threading.Thread(target=packages.install, args=(tmp_path / "packages", tmp_path)) for _ in range(3)]
    [t.start() for t in ts], [t.join(10) for t in ts]
    assert len(began) == 1


def test_a_folder_given_from_where_the_person_stands(tmp_path, monkeypatch):
    """`playlikeme nodes test scenarios/x`: the installer itself runs in another folder."""
    nodes_cli._write(tmp_path / "x" / "nodes" / "requirements.txt", WANTS["nodes/requirements.txt"])
    (tmp_path / "x" / "nodes" / "tinyplm-1.0-py3-none-any.whl").write_bytes(wheel())
    monkeypatch.chdir(tmp_path)
    got = packages.install(Path("x/.plm/packages"), Path("x"))
    assert got.is_absolute() and (got / "tinyplm.py").is_file()
