# PlayLikeMe - command-line interface
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The ``playlikeme`` command."""
import argparse
from pathlib import Path

from playlikeme import __version__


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
        refused = ",".join(f"{e}:{why}" for e, why in r.refused) or "-"
        print(f"{r.seq} {r.state or '-'} fired={','.join(r.fired) or '-'} "
              f"refused={refused} {r.status}")
        if r.pause:
            print(f"paused: {r.pause.reason}" + (f" (incident: {r.incident})" if r.incident else ""))
            return 2
    return 0
