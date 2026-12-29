# PlayLikeMe - command-line interface
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The ``playlikeme`` command."""
import argparse
import sys
import time
from pathlib import Path

from playlikeme import __version__
from playlikeme.folder import default_scenarios, default_workspace

DEFAULT_PORT = 9333  # the debug Chrome's port; see backends/cdp/chrome.py
_sleep = time.sleep  # the CLI waits between polls while a run yields; the engine never sleeps
_POLL_S = 0.25


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="playlikeme")
    parser.add_argument("--version", action="version", version=f"playlikeme {__version__}")
    sub = parser.add_subparsers(dest="command")

    check = sub.add_parser("check", help="load a scenario and report problems")
    check.add_argument("scenario", type=Path)

    replay = sub.add_parser("replay", help="run a scenario on saved frames, offline")
    replay.add_argument("scenario", type=Path)
    replay.add_argument("frames", type=Path, help="folder of PNG frames, replayed in name order")
    replay.add_argument("--mode", choices=["observe", "safe", "live"], default="observe")
    replay.add_argument("--incidents", type=Path, default=None)
    replay.add_argument("--max-steps", type=int, default=None,
                        help="default: one step per frame")

    chrome = sub.add_parser("chrome", help="start the debug Chrome that 'run' attaches to")
    chrome.add_argument("url", nargs="?", default=None)
    chrome.add_argument("--port", type=int, default=DEFAULT_PORT)
    chrome.add_argument("--profile", type=Path, default=None,
                        help="default: chrome-profile in the workspace of the app's folder")
    chrome.add_argument("--scenario", type=Path, default=None,
                        help="open the page and window size this scenario declares (a given url wins)")

    cut = sub.add_parser("cut-glyphs", help="cut glyph exemplars from a frame the scenario reads")
    cut.add_argument("scenario", type=Path)
    cut.add_argument("frame", type=Path)
    cut.add_argument("--state", required=True)
    cut.add_argument("--items", required=True, help="the result that holds the items, e.g. read")
    cut.add_argument("--field", required=True, help="the reading field whose source image is cut")
    cut.add_argument("--text", action="append", required=True,
                     help="what item N says, in item order; '-' skips an item; "
                          "'|' labels each run of ink: '+|1|5|0%%|' (touching 0%%, then a speck)")
    cut.add_argument("--out", required=True, help="glyph folder inside the scenario's templates")

    run = sub.add_parser("run", help="run a scenario on a tab of the debug Chrome")
    run.add_argument("scenario", type=Path)
    run.add_argument("--target", required=True, help="text in the tab's URL or title")
    run.add_argument("--mode", choices=["observe", "safe", "live"], default="observe")
    run.add_argument("--port", type=int, default=DEFAULT_PORT)
    run.add_argument("--incidents", type=Path, default=None)
    run.add_argument("--max-steps", type=int, default=None, help="default: until a pause or Ctrl+C")

    inbox = sub.add_parser("inbox", help="tell an agent of what the author hands over (its mailbox)")
    act = inbox.add_subparsers(dest="action", required=True)
    wait = act.add_parser("wait", help="wait for a new item, print it and exit")
    wait.add_argument("--after", type=int, default=0, help="only items with a higher id")
    watch = act.add_parser("watch", help="print each item as it comes, until stopped")
    watch.add_argument("--after", type=int, default=0, help="only items with a higher id")
    for p in (wait, watch):
        p.add_argument("--workspace", type=Path, default=None,
                       help="default: workspace in the app's folder")

    nodes = sub.add_parser("nodes", help="write and test a scenario's own nodes")
    act = nodes.add_subparsers(dest="action", required=True)
    new = act.add_parser("new", help="start a node from the template, with its test")
    new.add_argument("scenario", help="the scenario's name or folder")
    new.add_argument("name", help="the node is used as local.<name>")
    test = act.add_parser("test", help="run the tests in the scenario's nodes/tests, with no game and no engine")
    test.add_argument("scenario", help="the scenario's name or folder")
    test.add_argument("--draft", type=int, default=None, help="of this draft instead of the folder as it is")

    serve = sub.add_parser("serve", help="start the local daemon for the panel and the agent")
    serve.add_argument("--workspace", type=Path, default=None,
                       help="default: workspace in the app's folder (the clone run from, or where the app is)")
    serve.add_argument("--scenarios", type=Path, default=None,
                       help="the folder of scenarios (default: scenarios in the app's folder)")
    serve.add_argument("--port", type=int, default=47615)
    serve.add_argument("--chrome-port", type=int, default=None,
                       help="the debug Chrome that runs attach to (default: the one the panel last "
                            f"used in this workspace, else {DEFAULT_PORT})")
    serve.add_argument("--ui-dir", type=Path, default=None,
                       help="serve this folder at / (default: panel/dist of the clone run from, once built)")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exit_:
        return int(exit_.code or 0)
    if args.command == "check":
        return _check(args)
    if args.command == "replay":
        return _replay(args)
    if args.command == "chrome":
        return _chrome(args)
    if args.command == "run":
        return _run(args)
    if args.command == "cut-glyphs":
        return _cut_glyphs(args)
    if args.command == "serve":
        return _serve(args)
    if args.command == "inbox":
        return _inbox(args)
    if args.command == "nodes":
        from playlikeme import nodes_cli
        return nodes_cli.run(args)
    parser.print_help()
    return 0


def _inbox(args) -> int:
    from playlikeme import inbox_cli
    workspace = default_workspace(args.workspace)
    if not sys.stdout.isatty() and hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")   # an agent reads it: not in Windows' old code page
    try:
        if args.action == "wait":
            return inbox_cli.wait(workspace, args.after, sys.stdout)
        return inbox_cli.watch(workspace, sys.stdout, after=args.after)
    except KeyboardInterrupt:
        return 130


def _check(args) -> int:
    from playlikeme.authoring.trusting import NotTrustedYet
    from playlikeme.nodes_cli import load_to_run
    from playlikeme.scenario.load import ScenarioError, load_scenario
    from playlikeme.store.git import StoreError
    unchecked = ""
    try:
        try:
            loaded = load_to_run(args.scenario)
        except NotTrustedYet:
            loaded = load_scenario(args.scenario)
            if loaded.nodes.unexamined:
                unchecked = " (its own nodes were not checked: it is not trusted yet)"
    except (ScenarioError, StoreError) as e:
        print(f"error: {e}")
        return 1
    print(f"ok {loaded.scenario.id} {loaded.version}{unchecked}")
    return 0


def _replay(args) -> int:
    from playlikeme.backends.replay import ReplayBackend
    from playlikeme.clock import FakeClock
    from playlikeme.engine.runner import Mode, Runner
    from playlikeme.imageio import read_image
    from playlikeme.nodes_cli import load_to_run
    from playlikeme.scenario.load import ScenarioError
    from playlikeme.store.git import StoreError
    try:
        loaded = load_to_run(args.scenario)
    except (ScenarioError, StoreError) as e:
        print(f"error: {e}")
        return 1
    files = sorted(args.frames.glob("*.png"))
    if not files:
        print(f"error: no PNG frames in {args.frames}")
        return 1
    clock = FakeClock()
    backend = ReplayBackend([read_image(f) for f in files], clock)
    runner = Runner(loaded, backend, clock, mode=Mode(args.mode), incidents_dir=args.incidents)
    for r in runner.run(args.max_steps or len(files)):
        if _print_report(r):
            return 2
        if r.status == "stopped":
            return 0
    return 0


# Characters Windows or POSIX will not take in a file name, or that leave the folder.
_NOT_IN_FILE_NAMES = set('/\\:*?"<>|') | {chr(c) for c in range(32)}


def _cut_glyphs(args) -> int:
    from playlikeme.glyph_cut import GlyphCutError, cut_glyphs, read_back, read_items, source_image
    from playlikeme.imageio import read_image, write_image
    from playlikeme.nodes_cli import load_to_run
    from playlikeme.scenario.load import ScenarioError
    from playlikeme.store.git import StoreError
    try:
        loaded = load_to_run(args.scenario)
        items = read_items(loaded, read_image(args.frame), args.state, args.items)
        cuts = []                                  # every item is cut before anything is written
        for i, text in enumerate(args.text):
            if text == "-":
                continue
            if i >= len(items):
                raise GlyphCutError(f"item {i}: only {len(items)} items on the frame")
            try:
                pixels = source_image(loaded, items[i], args.state, args.items, args.field)
                cuts += [(i, j, ch, img) for j, (ch, img) in enumerate(cut_glyphs(pixels, text))]
            except GlyphCutError as e:
                raise GlyphCutError(f"item {i}: {e}") from None
        bad = sorted({ch for _, _, ch, _ in cuts if ch in _NOT_IN_FILE_NAMES})
        if bad:
            raise GlyphCutError(f"{' '.join(map(repr, bad))} cannot start a file name, "
                                "and a glyph is stored under its character")
        out = loaded.templates.inside(args.out)
    except KeyError as e:
        print(f"error: no {e.args[0]!r} in the scenario")
        return 1
    except (ScenarioError, StoreError, GlyphCutError, ValueError, OSError) as e:
        print(f"error: {e}")
        return 1
    paths = [out / f"{ch}_{args.frame.stem}_{i}_{j}.png" for i, j, ch, _ in cuts]
    taken = [p.name for p in paths if p.exists()]
    if taken:
        print(f"error: already cut: {', '.join(taken)}")
        return 1
    try:
        for p, (_, _, _, img) in zip(paths, cuts):
            write_image(p, img)
        # A label can match the glyph count and still be wrong (swapped characters, a
        # speck taken for a glyph): keep the cut only if every labelled item reads back.
        image = read_image(args.frame)
        readings = read_back(loaded, image, args.state, args.items, args.field, args.out)
    except Exception as e:
        for p in paths:
            p.unlink(missing_ok=True)
        print(f"error: reading back failed ({type(e).__name__}: {e}); nothing was kept")
        return 1
    for i, text in enumerate(args.text):
        if text == "-":
            continue
        got = readings[i]
        reading = next((e.note[len("read "):] for e in reversed(got.evidence) if e.note.startswith("read ")), None)
        text = text.replace("|", "")
        if reading != repr(text):
            for p in paths:
                p.unlink(missing_ok=True)
            notes = "; ".join(e.note for e in got.evidence[-2:])
            print(f"error: item {i} reads back as {reading or got.verdict.value} ({notes}), not {text!r}; "
                  "nothing was kept")
            return 1
    print(f"{len(cuts)} glyphs written to {out}; every labelled item reads back; read them with prepared: true")
    return 0


def _print_report(r) -> bool:
    """Print one step; True if the run paused."""
    refused = ",".join(f"{e}:{why}" for e, why in r.refused) or "-"
    print(f"{r.seq} {r.state or '-'} fired={','.join(r.fired) or '-'} "
          f"refused={refused} {r.status}", flush=True)
    if r.pause:
        print(f"paused: {r.pause.reason}" + (f" (incident: {r.incident})" if r.incident else ""))
    if r.status == "stopped" and r.stop_reason:
        print(f"stopped: {r.stop_reason}")
    return r.pause is not None


def _chrome(args) -> int:
    from playlikeme.backends.cdp import chrome
    from playlikeme.backends.cdp.transport import CdpError
    if args.scenario:   # what the panel's start box does: the scenario's page and window size
        return _chrome_for(args)
    try:
        chrome.list_targets(args.port)
        print(f"the debug Chrome is already running on port {args.port}")
        return 0
    except CdpError:
        pass
    profile = args.profile or chrome.profile_in(default_workspace())
    try:
        chrome.launch_chrome(args.url, port=args.port, profile=profile)
    except CdpError as e:
        print(f"error: {e}")
        return 1
    print(f"debug Chrome started on port {args.port}, profile {profile}")
    return 0


def _chrome_for(args) -> int:
    from playlikeme.backends.cdp import chrome, launch
    from playlikeme.scenario.launch import resolve
    from playlikeme.scenario.load import ScenarioError, load_scenario
    try:
        plan = resolve(load_scenario(args.scenario).scenario)
        profile = args.profile or chrome.profile_in(default_workspace())
        opened = launch.open_chrome(args.url or plan.url, plan.window, args.port, profile)
    except (ScenarioError, OSError, launch.LaunchError, launch.CdpError) as e:
        print(f"error: {e}")
        return 1
    print(f"debug Chrome open on port {opened.port}, profile {profile}")
    return 0


def _run(args) -> int:
    from playlikeme.backends.base import BackendError
    from playlikeme.backends.cdp.backend import CdpBackend
    from playlikeme.clock import SystemClock
    from playlikeme.engine.runner import Mode, Runner
    from playlikeme.nodes_cli import load_to_run
    from playlikeme.scenario.load import ScenarioError
    from playlikeme.store.git import StoreError
    try:
        loaded = load_to_run(args.scenario)
    except (ScenarioError, StoreError) as e:
        print(f"error: {e}")
        return 1
    if not loaded.scenario.states and args.mode != "observe":   # with no states it can only observe
        print(f"error: {loaded.scenario.id} has nothing to run yet")
        return 1
    clock = SystemClock()
    backend = CdpBackend(clock, port=args.port)
    try:
        try:
            backend.attach(args.target)
        except BackendError as e:
            print(f"error: {e}")
            return 1
        if args.mode == "live":
            print(f"live mode sends input to {backend.title}")
        runner = Runner(loaded, backend, clock, mode=Mode(args.mode), incidents_dir=args.incidents,
                        activity=backend.user_activity())
        steps, waiting = 0, False
        while args.max_steps is None or steps < args.max_steps:
            r = runner.step()
            if r.status in ("yielded", "held"):
                if not waiting:
                    print(r.waiting.reason if r.waiting else runner.yield_reason() if r.status == "yielded" else "held: waiting to be resumed",
                          flush=True)
                    waiting = True
                _sleep(_POLL_S)            # yielded steps do not count toward --max-steps
                continue
            waiting = False
            steps += 1
            if _print_report(r):
                return 2
            if r.status == "stopped":
                return 0
    except KeyboardInterrupt:
        print("stopped")
        return 130
    finally:
        backend.detach()
    return 0


def _serve(args) -> int:
    from playlikeme.backends.cdp import chrome
    from playlikeme.daemon import serve
    from playlikeme.daemon.agent_config import clone_root
    root = clone_root()
    workspace = default_workspace(args.workspace)
    ui_dir, scenarios = clone_defaults(root, args.ui_dir, args.scenarios)
    # an earlier version kept the workspace in the user data folder: moved into this one once
    before = chrome.user_data_dir() / "PlayLikeMe" if args.workspace is None else None
    before_profile = chrome.old_profile() if args.workspace is None else None
    return serve.run(workspace, args.port, args.chrome_port, ui_dir=ui_dir,
                     scenarios=scenarios, agent_root=root, before=before, before_profile=before_profile)


def clone_defaults(root: Path | None, ui_dir: Path | None,
                   scenarios: Path | None) -> tuple[Path | None, Path]:
    """What `serve` serves when no option says: `scenarios/` in the app's folder (made if
    missing: in a clone it is gitignored), and run from a clone the panel built in
    `panel/dist`. Options given always win."""
    if root is not None and ui_dir is None and (root / "panel" / "dist" / "index.html").is_file():
        ui_dir = root / "panel" / "dist"
    if scenarios is None:
        scenarios = default_scenarios()
        scenarios.mkdir(parents=True, exist_ok=True)
    return ui_dir, scenarios
