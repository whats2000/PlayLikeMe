# PlayLikeMe - `playlikeme nodes new|test`: a scenario's own nodes
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""`new` starts a node from the template (`store/node_template/`: a small complete node, its test and
a requirements file), `test` runs the tests in the scenario's `nodes/tests/`. Both need neither the
engine nor a game. Here is also how the command line knows whether a scenario may run at all: as the
engine does, from the repository's own config, which it only reads."""
import re
import sys
import unittest
from importlib import resources
from pathlib import Path

from playlikeme.authoring.trusting import NotTrustedYet
from playlikeme.folder import default_scenarios
from playlikeme.nodes.local import FOLDER, Code, has_code
from playlikeme.scenario.load import LoadedScenario, ScenarioError, load_scenario
from playlikeme.store import packages
from playlikeme.store.git import Git, StoreError
from playlikeme.store.records import PLM, ensure_excluded
from playlikeme.store.repo import ScenarioRepo, is_trusted

_NAME = re.compile(r"[a-z][a-z0-9_]*")
_TAKEN = {"tests", "install"}       # what else the folder holds
_EXAMPLE = "closest"         # the template's node


def folder_of(root: Path) -> Path:
    """The scenario's own folder, for the folder its file is in: a version's export is inside it."""
    root = Path(root).resolve()
    inside = root.parent.name == "cache" and root.parent.parent.name == PLM
    return root.parent.parent.parent if inside else root


def load_to_run(file: Path) -> LoadedScenario:
    """The scenario, its own nodes ready to run. Refused when it came from somewhere else and is not
    trusted yet; packages it asks for and does not have are installed."""
    folder = folder_of(Path(file).parent)
    if not is_trusted(folder):
        raise NotTrustedYet(folder.name)
    return load_scenario(file, code=_code(folder, Path(file).parent))


def _code(folder: Path, root: Path) -> Code | None:
    if not has_code(root):
        return None
    if packages.key(root) is None:
        return Code()
    ensure_excluded(folder)      # before .plm/ goes in
    return Code(packages.install(folder / PLM / "packages", root))


def scenario_folder(given: str) -> Path:
    """What the person typed: the scenario's name, its folder, or the file in it."""
    path = Path(given)
    for p in (path, default_scenarios() / given):
        if p.is_dir():
            return p
        if p.is_file():
            return p.parent
    raise StoreError(f"there is no scenario {given}")


def new(scenario: str, name: str, out) -> int:
    if not _NAME.fullmatch(name) or name in _TAKEN:
        raise StoreError(f"{name} cannot be a node's name: use small letters, digits and _, a letter first")
    folder = scenario_folder(scenario)
    nodes = folder / FOLDER
    template = resources.files("playlikeme.store").joinpath("node_template")
    made = {nodes / f"{name}.py": template / f"{_EXAMPLE}.py",
            nodes / "tests" / f"test_{name}.py": template / "tests" / f"test_{_EXAMPLE}.py"}
    if there := [p for p in made if p.exists()]:
        raise StoreError(f"{there[0].relative_to(folder).as_posix()} is already there")
    for p, t in made.items():
        _write(p, _named(t.read_text(encoding="utf-8"), name))
    if not (nodes / packages.REQUIREMENTS).exists():
        made[nodes / packages.REQUIREMENTS] = template / packages.REQUIREMENTS
        _write(nodes / packages.REQUIREMENTS, (template / packages.REQUIREMENTS).read_text(encoding="utf-8"))
    for p in made:
        print(f"wrote {p.relative_to(folder).as_posix()}", file=out)
    first = nodes / "__init__.py"
    line = f"from . import {name}  # noqa: F401\n"
    if first.exists():
        text = first.read_text(encoding="utf-8")
        with first.open("a", encoding="utf-8", newline="\n") as f:
            f.write(("" if not text or text.endswith("\n") else "\n") + line)
        print(f"added {name} to {FOLDER}/__init__.py", file=out)
    else:
        _write(first, _named((template / "__init__.py").read_text(encoding="utf-8"), name))
        print(f"wrote {FOLDER}/__init__.py", file=out)
    print(f"the scenario can use it as local.{name}; test it with: playlikeme nodes test {scenario}", file=out)
    return 0


def _named(text: str, name: str) -> str:
    camel = "".join(part.capitalize() for part in name.split("_") if part)
    return text.replace(_EXAMPLE.capitalize(), camel).replace(f"local.{_EXAMPLE}", f"local.{name}") \
               .replace(f"{FOLDER}.{_EXAMPLE}", f"{FOLDER}.{name}").replace(f"import {_EXAMPLE} ", f"import {name} ")


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


def test(scenario: str, draft: int | None, out) -> int:
    folder = scenario_folder(scenario)
    if not is_trusted(folder):
        raise NotTrustedYet(folder.name)
    root = folder if draft is None else _draft(folder, draft)
    tests = root / FOLDER / "tests"
    if not tests.is_dir():
        raise StoreError(f"{folder.name} has no tests of its nodes ({FOLDER}/tests/)")
    if (code := _code(folder, root)) is not None and code.packages is not None:
        sys.path.append(str(code.packages))
    # as Python itself would: the tests import `nodes`, from the folder it is in
    sys.path.insert(0, str(root.resolve()))
    result = unittest.TextTestRunner(stream=out).run(unittest.TestLoader().discover(str(tests)))
    if not result.testsRun:
        raise StoreError(f"no test was found in {FOLDER}/tests/ (files are named test_<node>.py)")
    return 0 if result.wasSuccessful() else 1


def _draft(folder: Path, n: int) -> Path:
    if not (folder / ".git").exists():
        raise StoreError(f"{folder.name} has no drafts")
    repo = ScenarioRepo(folder, Git())
    commit = repo.draft_commit(n)
    if commit is None:
        raise StoreError(f"{folder.name} has no draft {n}")
    ensure_excluded(folder)
    return repo.export(commit, folder / PLM / "cache" / commit)


def run(args) -> int:
    try:
        if args.action == "new":
            return new(args.scenario, args.name, sys.stdout)
        return test(args.scenario, args.draft, sys.stdout)
    except (StoreError, ScenarioError, OSError) as e:
        print(f"error: {e}")
        return 1
