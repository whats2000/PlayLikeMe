# PlayLikeMe - command-line interface
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The ``playlikeme`` command."""
import argparse
import time
from pathlib import Path

from playlikeme import __version__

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
    chrome.add_argument("--profile", type=Path, default=None)

    run = sub.add_parser("run", help="run a scenario on a tab of the debug Chrome")
    run.add_argument("scenario", type=Path)
    run.add_argument("--target", required=True, help="text in the tab's URL or title")
    run.add_argument("--mode", choices=["observe", "safe", "live"], default="observe")
    run.add_argument("--port", type=int, default=DEFAULT_PORT)
    run.add_argument("--incidents", type=Path, default=None)
    run.add_argument("--max-steps", type=int, default=None, help="default: until a pause or Ctrl+C")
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
    parser.print_help()
    return 0


def _check(args) -> int:
    from playlikeme.scenario.load import ScenarioError, load_scenario
    try:
        loaded = load_scenario(args.scenario)
    except ScenarioError as e:
        print(f"error: {e}")
        return 1
    print(f"ok {loaded.scenario.id} {loaded.version}")
    return 0


def _replay(args) -> int:
    from playlikeme.backends.replay import ReplayBackend
    from playlikeme.clock import FakeClock
    from playlikeme.engine.runner import Mode, Runner
    from playlikeme.imageio import read_image
    from playlikeme.scenario.load import ScenarioError, load_scenario
    try:
        loaded = load_scenario(args.scenario)
    except ScenarioError as e:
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
    try:
        chrome.list_targets(args.port)
        print(f"the debug Chrome is already running on port {args.port}")
        return 0
    except CdpError:
        pass
    profile = args.profile or chrome.default_profile()
    try:
        chrome.launch_chrome(args.url, port=args.port, profile=profile)
    except CdpError as e:
        print(f"error: {e}")
        return 1
    print(f"debug Chrome started on port {args.port}, profile {profile}")
    return 0


def _run(args) -> int:
    from playlikeme.backends.base import BackendError
    from playlikeme.backends.cdp.backend import CdpBackend
    from playlikeme.clock import SystemClock
    from playlikeme.engine.runner import Mode, Runner
    from playlikeme.scenario.load import ScenarioError, load_scenario
    try:
        loaded = load_scenario(args.scenario)
    except ScenarioError as e:
        print(f"error: {e}")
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
        from playlikeme.engine import activity
        runner = Runner(loaded, backend, clock, mode=Mode(args.mode), incidents_dir=args.incidents,
                        activity=activity.default_activity())
        steps, waiting = 0, False
        while args.max_steps is None or steps < args.max_steps:
            r = runner.step()
            if r.status in ("yielded", "held"):
                if not waiting:
                    print(runner.yield_reason() if r.status == "yielded" else "held: waiting to be resumed",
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
