# PlayLikeMe - panel e2e fixture
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Build the workspace the panel e2e runs on, then serve it.

The workspace is made by driving the daemon app with Starlette's TestClient, so
it holds real run logs, an incident and a pending draft; then the real daemon
is started on it as a subprocess:

    uv run python e2e/fixture.py --port 47690 --workspace e2e/.ws

With more ports (`--port 47690,47701`) a daemon is served on each, the second on a copy of the
workspace beside it (`e2e/.ws-1`), so that they share nothing.

`--dump DIR` builds the workspace, writes the served `/api/ui/run?scenario=toy`
document of run 1 to `DIR/toy-run.json` and exits (the checked-in contract fixture).

Scenario `toy`:
  run 1  menu, list, result, menu, blank x4: pauses on an unknown screen
         (an incident), then is stopped.
  run 2  menu, list, result, menu: ends stopped. Then aged so its timeline has all three
         frame states: its first step's capture is dropped from the log (the step comes
         before the run's first saved frame: never had one), the `list` step's frame file is
         deleted (cleared), and the stored range index is removed so the daemon rebuilds it
         from the log and the files: [[0, 0, null], [1, 1, false], [2, last, true]].
  draft  one pending draft raising the `menu` identify bar to 0.9.

Scenario `toy-versions` (the versions e2e takes drafts live and back; `toy` stays as built):
  run 1  menu, list, result, menu.
  draft 1  raises the `menu` identify bar to 0.9.
  draft 2  raises it to 0.95, gives `start` 3 s to reach `list`, adds an event `later` to
           `menu` and makes `list` / `pick_row_1` ask 60 of its row (a node with another under
           it); made from v1 like draft 1 and raising the same bar, so once one is live the other conflicts.

Scenario `toy-archive` (the draft archive e2e sends back, takes back and deletes; nothing else reads it):
  run 1  menu, list, result, menu.
  draft 1  raises the `menu` identify bar to 0.9; replaced by draft 2, so in the archive.
  draft 2  raises it to 0.95: the one waiting.
  draft 3  gives `start` 3 s; sent back with the reason "it waits too long", so in the archive.

Scenario `toy-marks` (the template marks e2e relabels, archives and deletes; nothing else reads it):
  run 1  menu, list, result, menu.
  marks  made the way the panel makes them: a handoff marks `go` on the list's first row
         (should match) and `start` on the menu; draft 1, sent back, marks `go` on the second
         row (should match) and the result's ok button (a look-alike) and the third row (should
         match), which is then archived. `ok` has none.

Scenario `toy-inbox` (the inbox e2e withdraws, restores and rewrites its items; the queue is the
workspace's, so the other scenarios' handoffs and drafts sent back are in the list too):
  #a  "the menu button is slow"       read by the agent (waiting)
  #b  "the list waits too long"       drafted: draft 1 came of it
  #c  "the result screen looks off"   ended by the agent with no draft
  #d  "never mind this one"           withdrawn by the author
  #e  draft 2 sent back, "too slow"   a returned item (waiting, unread)
  #f  "the start button is greyed"    unread (waiting), the newest

`someones/` beside the scenarios is a git repository of a scenario with nodes of its own, for a test to
clone into the scenarios folder: the engine then asks whether it is trusted (own-nodes.ts).
  nodes  `local.choose` (nodes/choose.py) and `local.steady` (nodes/steady.py); `menu` runs one of
         them, `list` and its event both, the any-time event `close_popup` one.
  installing it installs a wheel that is in it, then does what the file `gate-<scenario>` in the workspace says:
         waits while it says "wait", ends with a package not found while it says "fail".
  `ran.txt` in the workspace gets a line from each file of that code that runs.
`list-frames/` is three frames of the list, to replay it on.
"""
import argparse
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path

import yaml

PANEL = Path(__file__).resolve().parents[1]
REPO = PANEL.parent
sys.path[:0] = [str(REPO / "tests"), str(REPO / "src")]

from starlette.testclient import TestClient  # noqa: E402

from fixtures.own_nodes import WANTS, chooses, doc_using, ran  # noqa: E402
from fixtures.runs import read_run, write_run  # noqa: E402
from fixtures.toy import toy_doc, write_toy_scenario  # noqa: E402
from fixtures.toy_frames import frames  # noqa: E402
import playlikeme  # noqa: E402
from playlikeme.authoring.core import Authoring  # noqa: E402
from playlikeme.clock import FakeClock  # noqa: E402
from playlikeme.daemon.app import create_app  # noqa: E402
from playlikeme.daemon.bus import Bus  # noqa: E402
from playlikeme.daemon.host import RunnerHost  # noqa: E402

BUILD_PORT = 47691  # only the build-time app's host header; nothing listens on it
BUILD_TOKEN = "e2e-build-token"
CHROME_PORT = 59997
VERSION_FILE_ENV = "PLM_E2E_VERSION_FILE"
# The e2e daemon finds no Chrome, so no test can open a window on the user's own profile: a launch that
# reaches the daemon is answered 503 `no_chrome`. (`throw` raises from an expression.)
NO_CHROME = ("from playlikeme.backends.cdp import chrome; "
             "chrome.find_chrome = lambda: (_ for _ in ()).throw(chrome.CdpError('e2e: no Chrome is ever started here'))")
# A scenario whose name starts with `zz-nobin` stands for one on a disk with no recycle bin (a network
# or removable drive), so the e2e sees that case on any machine; deleting it deletes it for good.
NO_BIN = ("import playlikeme.authoring.removing as removing; _has_bin = removing.has_bin; "
          "removing.has_bin = lambda p: not pathlib.Path(p).name.startswith('zz-nobin') and _has_bin(p)")
WAIT_S = 20


def _rmtree(path: Path) -> None:
    """Git writes read-only object files, which Windows will not delete as they are."""
    def unlock(func, name, _exc):
        os.chmod(name, stat.S_IWRITE)
        func(name)
    shutil.rmtree(path, onexc=unlock)


VERSIONS = "toy-versions"
ARCHIVE = "toy-archive"
MARKS = "toy-marks"
INBOX = "toy-inbox"


def _doc(scenario: str = "toy") -> dict:
    doc = toy_doc()
    doc["id"] = scenario
    doc["limits"] = {"unknown_grace_ms": 200}  # short enough for blank frames to pause the run
    return doc


def _wait(sub, pred) -> None:
    deadline = time.monotonic() + WAIT_S
    while (left := deadline - time.monotonic()) > 0:
        item = sub.get(timeout=left)
        if item is not None and pred(item):
            return
    raise SystemExit("fixture: a replay did not reach the expected state in time")


def build_workspace(workspace: Path, dump: Path | None = None) -> None:
    if workspace.exists():
        _rmtree(workspace)
    scratch = Path(tempfile.mkdtemp(prefix="plm-e2e-"))   # frames only; outside the repo
    write_toy_scenario(workspace / "scenarios" / "toy", _doc())
    write_toy_scenario(workspace / "scenarios" / VERSIONS, _doc(VERSIONS))
    write_toy_scenario(workspace / "scenarios" / ARCHIVE, _doc(ARCHIVE))
    write_toy_scenario(workspace / "scenarios" / MARKS, _doc(MARKS))
    write_toy_scenario(workspace / "scenarios" / INBOX, _doc(INBOX))
    _someones(workspace)
    root = workspace
    # today's date, not the fake clock's: the served engine drops inbox items dealt with more than
    # inbox_keep_days (7) ago at start, by the real date
    auth = Authoring(root, FakeClock(local_start=datetime.now().replace(microsecond=0)))
    bus = Bus()
    host = RunnerHost(auth, bus, FakeClock, lambda target: None)
    base = f"http://127.0.0.1:{BUILD_PORT}"
    headers = {"Authorization": f"Bearer {BUILD_TOKEN}"}
    client = TestClient(create_app(auth, BUILD_TOKEN, BUILD_PORT, host, bus), base_url=base)
    try:
        def replay(frames_dir, scenario="toy") -> str:
            r = client.post("/api/runs/replay", headers=headers,
                            json={"scenario": scenario, "frames_dir": str(frames_dir)})
            assert r.status_code == 200, r.text
            return r.json()["run"]

        def ended(rid):
            return lambda it: it["type"] == "run" and it["run"] == rid and it["status"] != "running"

        sub = bus.subscribe(maxsize=10_000)
        two = None
        one = replay(frames(scratch, 8, "run1", ("menu", "list", "result", "menu") + ("blank",) * 4))
        _wait(sub, lambda it: it["type"] == "run" and it["run"] == one and it["status"] == "paused")
        assert client.post(f"/api/runs/{one}/stop", headers=headers, json={}).status_code == 200
        _wait(sub, ended(one))
        two = replay(frames(scratch, 4, "run2", ("menu", "list", "result", "menu")))
        _wait(sub, ended(two))

        raised = _doc()
        raised["states"]["menu"]["identify"][0]["params"]["threshold"] = 0.9
        r = client.post("/api/scenarios/toy/drafts", headers=headers, json={
            "patch": {"toy.yaml": {"text": yaml.safe_dump(raised, sort_keys=False)}},
            "reason": "raise the menu identify bar to 0.9"})
        assert r.status_code == 200, r.text

        three = replay(frames(scratch, 4, "run3", ("menu", "list", "result", "menu")), VERSIONS)
        _wait(sub, ended(three))
        drafts = []
        raised = _doc(VERSIONS)
        raised["states"]["menu"]["identify"][0]["params"]["threshold"] = 0.9
        drafts.append((raised, "raise the menu identify bar to 0.9"))
        more = _doc(VERSIONS)
        menu = more["states"]["menu"]
        menu["identify"][0]["params"]["threshold"] = 0.95
        menu["events"][0]["expect"]["timeout_ms"] = 3000
        menu["events"].append(dict(json.loads(json.dumps(menu["events"][0])), id="later"))
        # a node of level 2 with another node under it: pick_row_1 compares its row value to 60
        more["states"]["list"]["events"][1]["conditions"][1]["params"]["right"] = 60
        drafts.append((more, "raise the bar to 0.95, wait longer, add a later event and ask 60 of row 1"))
        for doc, reason in drafts:
            r = client.post(f"/api/scenarios/{VERSIONS}/drafts", headers=headers, json={
                "patch": {"toy.yaml": {"text": yaml.safe_dump(doc, sort_keys=False)}}, "reason": reason})
            assert r.status_code == 200, r.text

        def propose(scenario, doc, reason, **more):
            r = client.post(f"/api/scenarios/{scenario}/drafts", headers=headers, json={
                "patch": {"toy.yaml": {"text": yaml.safe_dump(doc, sort_keys=False)}}, "reason": reason, **more})
            assert r.status_code == 200, r.text

        four = replay(frames(scratch, 4, "run4", ("menu", "list", "result", "menu")), ARCHIVE)
        _wait(sub, ended(four))
        for bar, more in ((0.9, {}), (0.95, {"replaces": 1})):
            doc = _doc(ARCHIVE)
            doc["states"]["menu"]["identify"][0]["params"]["threshold"] = bar
            propose(ARCHIVE, doc, f"raise the menu identify bar to {bar}", **more)
        slow = _doc(ARCHIVE)
        slow["states"]["menu"]["events"][0]["expect"]["timeout_ms"] = 3000
        propose(ARCHIVE, slow, "give start 3 s")
        r = client.post(f"/api/scenarios/{ARCHIVE}/drafts/3/reject", headers=headers, json={"note": "it waits too long"})
        assert r.status_code == 200, r.text

        _marks(client, headers, replay(frames(scratch, 4, "run5", ("menu", "list", "result", "menu")), MARKS), sub, ended, propose)
        _inbox(client, headers, auth, replay(frames(scratch, 4, "run6", ("menu", "list", "result", "menu")), INBOX), sub, ended)

        if dump is not None:
            r = client.get("/api/ui/run", headers=headers, params={"scenario": "toy", "run": one})
            assert r.status_code == 200, r.text
            dump.mkdir(parents=True, exist_ok=True)
            (dump / "toy-run.json").write_text(
                json.dumps(r.json(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    finally:
        host.shutdown()
        _rmtree(scratch)
    if two is not None:
        _age(auth.ws.run_dir(two))


STEADY = '''
from pydantic import BaseModel

from playlikeme.nodes.protocol import Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register


class Params(BaseModel):
    pass


@register
class Steady(Node):
    """Yes, every time."""
    spec = NodeSpec(id="local.steady", version="1.0.0", kind=Kind.PERCEPTION, effects=frozenset(), params=Params)

    def run(self, ctx, params):
        return Result(Verdict.TRUE, None, 1.0)
'''
# (it runs in `scenarios/<s>/.plm/packages/<key>.tmp-*/`)
GATE = '''
import os, pathlib, sys, time
gate = pathlib.Path(os.environ["PLM_TEST_MARK"]).with_name("gate-" + pathlib.Path.cwd().parents[2].name)
while (says := gate.read_text() if gate.exists() else "") == "wait":
    time.sleep(.05)
if says == "fail":
    print("looking for fastgrid")
    sys.exit("ERROR: No matching distribution found for fastgrid")
'''


def _someones(workspace: Path) -> None:
    """The scenario from somewhere else (see the module doc)."""
    doc = doc_using()
    steady = {"node": "local.steady", "as": "still", "params": {}}
    doc["states"]["menu"]["events"][0]["conditions"].append(steady)
    doc["states"]["list"]["events"][0]["conditions"].append(steady)
    doc["global_events"][0]["conditions"].append(steady)
    code = chooses(2)
    files = {"toy.yaml": yaml.safe_dump(doc, sort_keys=False), **code, "nodes/__init__.py": code["nodes/__init__.py"] + "from . import steady\n",
             "nodes/steady.py": ran("steady") + STEADY, **WANTS, "nodes/install.py": ran("install") + GATE}
    folder = workspace / "someones"
    write_toy_scenario(folder, None)
    for name, body in files.items():
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        (folder / name).write_bytes(body if isinstance(body, bytes) else body.encode())
    # (committed as PlayLikeMe saves a version, which is how one is shared)
    for args in (["init", "-q", "-b", "main"], ["add", "-A"],
                 ["-c", "user.name=someone", "-c", "user.email=someone@example.invalid", "commit", "-qm", "a scenario\n\nAuthor-Kind: author\nReason: a scenario"]):
        subprocess.run(["git", "-c", "core.autocrlf=false", *args], cwd=folder, check=True)
    frames(workspace, 3, "list-frames", ("list",))


def _marks(client, headers, rid, sub, ended, propose) -> None:
    """Scenario `toy-marks`' marks, through a handoff and a draft sent back (see the module doc)."""
    from fixtures.toy import BUTTONS
    _wait(sub, ended(rid))
    r = client.get("/api/ui/run", headers=headers, params={"scenario": MARKS, "run": rid})
    assert r.status_code == 200, r.text
    frame = {}
    for st in r.json()["run"]["steps"]:
        if st.get("frame") and st.get("state") and st["state"] not in frame:
            frame[st["state"]] = st["frame"]
    assert {"menu", "list", "result"} <= set(frame), frame

    def box(r):
        return [r.x, r.y, r.w, r.h]

    def mark(state, rect, label, template):
        return {"frame": frame[state], "box": box(rect), "label": label, "template": template}
    go = BUTTONS["list"]
    r = client.post("/api/handoffs", headers=headers, json={
        "note": "the go button and the start button", "scenario": MARKS,
        "marks": [mark("list", go["go0"], "should_match", "go"), mark("menu", BUTTONS["menu"]["start"], "should_match", "start")]})
    assert r.status_code == 200, r.text
    slow = _doc(MARKS)
    slow["states"]["menu"]["events"][0]["expect"]["timeout_ms"] = 3000
    propose(MARKS, slow, "give start 3 s")
    r = client.post(f"/api/scenarios/{MARKS}/drafts/1/reject", headers=headers, json={
        "note": "not this", "marks": [mark("list", go["go1"], "should_match", "go"),
                                      mark("result", BUTTONS["result"]["ok"], "look_alike", "go"),
                                      mark("list", go["go2"], "should_match", "go")]})
    assert r.status_code == 200, r.text
    third = client.get(f"/api/scenarios/{MARKS}/marks/go", headers=headers).json()[-1]
    r = client.put(f"/api/scenarios/{MARKS}/marks", headers=headers, json={"template": "go", "mark": third["id"], "archived": True})
    assert r.status_code == 200, r.text


def _inbox(client, headers, auth, rid, sub, ended) -> None:
    """Scenario `toy-inbox`'s items, one in each place (see the module doc)."""
    from playlikeme.authoring.drafts import Author
    _wait(sub, ended(rid))

    def handoff(note):
        r = client.post("/api/handoffs", headers=headers, json={"note": note, "scenario": INBOX, "marks": []})
        assert r.status_code == 200, r.text
        return r.json()["id"]

    def doc(timeout):
        d = _doc(INBOX)
        d["states"]["menu"]["events"][0]["expect"]["timeout_ms"] = timeout
        return {"toy.yaml": {"text": yaml.safe_dump(d, sort_keys=False)}}
    agent = Author("agent", "e2e")
    a = handoff("the menu button is slow")
    auth.read_item(a)
    b = handoff("the list waits too long")
    auth.propose(INBOX, _patch(doc(3000)), "give start 3 s", agent, item=b)
    c = handoff("the result screen looks off")
    auth.close_item(c)
    d = handoff("never mind this one")
    r = client.post(f"/api/inbox/{d}/withdraw", headers=headers, json={})
    assert r.status_code == 200, r.text
    auth.propose(INBOX, _patch(doc(4000)), "give start 4 s", agent)
    r = client.post(f"/api/scenarios/{INBOX}/drafts/2/reject", headers=headers, json={"note": "too slow"})
    assert r.status_code == 200, r.text
    handoff("the start button is greyed")


def _patch(files: dict):
    """A draft's files as the propose API reads them."""
    from playlikeme.daemon.api import _patch as parse
    return parse(files)


def _age(run_dir: Path) -> None:
    """Run 2 with a step that never had a frame and one whose frame was cleared (see the module doc)."""
    lines = read_run(run_dir)
    assert lines[0]["frame"] and lines[1]["state"] == "list" and lines[1]["frame"], lines[:2]
    used = {ln["frame"] for ln in lines[1:] if ln.get("frame")}
    first = lines[0]["frame"]
    lines[0]["frame"] = None
    write_run(run_dir, lines)
    frames_dir = run_dir / "frames"
    (frames_dir / f"{lines[1]['frame']}.png").unlink()
    if first not in used:
        (frames_dir / f"{first}.png").unlink(missing_ok=True)
    (frames_dir / "ranges.json").unlink(missing_ok=True)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=lambda v: [int(p) for p in v.split(",")], help="one port, or several with commas: a daemon on each")
    ap.add_argument("--workspace", type=Path, required=True)
    ap.add_argument("--dump", type=Path, help="write toy-run.json (run 1) to this directory and exit; serves nothing")
    args = ap.parse_args()
    workspace = args.workspace.resolve()
    if args.dump is not None:
        build_workspace(workspace, args.dump.resolve())
        return 0
    if args.port is None:
        ap.error("--port is required unless --dump is given")
    build_workspace(workspace)
    places = [workspace]
    for i in range(1, len(args.port)):   # a copy takes 2 s, building one 14 s
        places.append(workspace.with_name(f"{workspace.name}-{i}"))
        if places[i].exists():
            _rmtree(places[i])
        shutil.copytree(workspace, places[i])
    children: list[subprocess.Popen] = []
    try:
        for port, place in zip(args.port, places):
            children.append(_serve(port, place))
        while all(c.poll() is None for c in children):
            time.sleep(0.2)
        return next(c.returncode for c in children if c.poll() is not None)
    except KeyboardInterrupt:
        return 0
    finally:
        for c in children:
            if c.poll() is None:
                c.terminate()
        for c in children:
            try:
                c.wait(timeout=5)
            except subprocess.TimeoutExpired:
                c.kill()


def _serve(port: int, workspace: Path) -> subprocess.Popen:
    """The real daemon on `workspace`, listening on `port`."""
    # The version "on disk" is a file of the workspace the e2e can rewrite, and the daemon takes the
    # version it runs from that file at launch, as a real restart takes it from the source: a test
    # makes the two differ by writing the file, and a restart makes them agree again.
    version_file = workspace / "disk_version.py"
    version_file.write_text(f'__version__ = "{playlikeme.__version__}"\n', encoding="utf-8")
    env = {**os.environ, "PLM_TEST_MARK": str(workspace / "ran.txt"), VERSION_FILE_ENV: str(version_file)}   # a restarted daemon inherits it
    # This interpreter runs the daemon itself (no `uv run` wrapper), so the process
    # the fixture terminates is the one holding the port.
    entry = ("import os, sys, pathlib, playlikeme, playlikeme.daemon.api as api; "
             f"api.VERSION_FILE = pathlib.Path(os.environ[{VERSION_FILE_ENV!r}]); "
             "playlikeme.__version__ = api.disk_version(); "
             f"{NO_CHROME}; {NO_BIN}; "
             # not the clone's daemon: the coding agents' MCP config there stays the author's
             "import playlikeme.daemon.agent_config as agent_config; agent_config.clone_root = lambda: None; "
             "from playlikeme.cli import main; sys.exit(main(sys.argv[1:]))")
    # run from the clone, serve would take the clone's own scenarios/: the toy ones are here
    cmd = [sys.executable, "-c", entry, "serve", "--workspace", str(workspace),
           "--scenarios", str(workspace / "scenarios"), "--ui-dir", str(PANEL / os.environ.get("PLM_E2E_DIST", "dist")), "--port", str(port),
           "--chrome-port", str(CHROME_PORT)]
    return subprocess.Popen(cmd, cwd=REPO, env=env)


if __name__ == "__main__":
    raise SystemExit(main())
