# PlayLikeMe - authoring
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The authoring core. Every write goes through one lock."""
import json
import os
import re
import shutil
import threading
from pathlib import Path

from playlikeme.authoring.drafts import Author, Draft, Patch, ProposeError
from playlikeme.scenario.load import LoadedScenario, ScenarioError, load_scenario
from playlikeme.store.git import Git, StoreError
from playlikeme.store.repo import ScenarioRepo, Version, _posix
from playlikeme.store.workspace import Workspace

_DRAFT_REF = re.compile(r"draft/(\d+)")


def _check_path(raw: str) -> str:
    try:
        path = _posix(raw)
    except StoreError as e:
        raise ProposeError(str(e)) from None
    if not path or path.lower().startswith(".git"):
        raise ProposeError(f"not a path inside the scenario: {raw}")
    return path


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    os.replace(tmp, path)


class Authoring:
    def __init__(self, root: Path, clock, git: Git | None = None):
        self.ws = Workspace(root)
        self.clock = clock
        self.git = git or Git()
        self._lock = threading.RLock()
        self._repos: dict[str, ScenarioRepo] = {}

    # -- reading ----------------------------------------------------------
    def scenario_ids(self) -> list[str]:
        return self.ws.scenario_ids()

    def _repo(self, scenario: str) -> ScenarioRepo:
        with self._lock:
            if scenario not in self._repos:
                if scenario not in self.ws.scenario_ids():
                    raise StoreError(f"no scenario {scenario}")
                self._repos[scenario] = ScenarioRepo.open(self.ws.scenarios_dir / scenario, self.git)
            return self._repos[scenario]

    def versions(self, scenario: str) -> list[Version]:
        return self._repo(scenario).versions()

    def _commit_of(self, scenario: str, ref: str) -> str:
        repo = self._repo(scenario)
        if ref == "live":
            return repo.head()
        if m := re.fullmatch(r"v(\d+)", ref):
            vs = repo.versions()
            n = int(m.group(1))
            if not 1 <= n <= len(vs):
                raise StoreError(f"{scenario} has no version {ref}")
            return vs[n - 1].commit
        if _DRAFT_REF.fullmatch(ref):
            found = repo.refs(f"refs/heads/{ref}").get(f"refs/heads/{ref}")
            if found is None:
                raise StoreError(f"{scenario} has no {ref}")
            return found
        raise StoreError(f"unknown ref {ref}")

    def _export(self, scenario: str, commit: str) -> Path:
        return self._repo(scenario).export(commit, self.ws.cache_dir(scenario) / commit)

    @staticmethod
    def _scenario_file(root: Path) -> Path:
        found = sorted(p for p in root.glob("*.yaml") if p.is_file())
        if len(found) != 1:
            raise ScenarioError(f"expected exactly one scenario .yaml at the top level, found {len(found)}")
        return found[0]

    def load(self, scenario: str, ref: str) -> LoadedScenario:
        root = self._export(scenario, self._commit_of(scenario, ref))
        return load_scenario(self._scenario_file(root))

    # -- drafts -----------------------------------------------------------
    def _draft_file(self, scenario: str, n: int) -> Path:
        return self.ws.drafts_dir(scenario) / f"{n}.json"

    def _draft_numbers(self, scenario: str) -> list[int]:
        out = []
        for name in self._repo(scenario).refs("refs/heads/draft"):
            if m := _DRAFT_REF.fullmatch(name.removeprefix("refs/heads/")):
                out.append(int(m.group(1)))
        return sorted(out)

    def propose(self, scenario: str, patch: Patch, reason: str, author: Author,
                incident: str | None = None) -> str:
        with self._lock:
            repo = self._repo(scenario)
            files: dict[str, bytes | None] = {}
            for raw, content in patch.items():
                files[_check_path(raw)] = content.encode("utf-8") if isinstance(content, str) else content
            if not files:
                raise ProposeError("the change changes nothing")
            base = repo.head()
            n = max(self._draft_numbers(scenario), default=0) + 1
            trailers = {"Author-Kind": author.kind, "Author-Name": author.name, "Reason": reason}
            if incident:
                trailers["Incident"] = incident
            trailers["Draft"] = str(n)
            commit = repo.write_commit(files, base, trailers, reason)
            if repo.tree(commit) == repo.tree(base):
                raise ProposeError("the change changes nothing")
            dest = self.ws.cache_dir(scenario) / commit
            try:
                root = repo.export(commit, dest)
                loaded = load_scenario(self._scenario_file(root))
            except ScenarioError as e:
                shutil.rmtree(dest, ignore_errors=True)
                raise ProposeError(str(e)) from None
            final = repo.write_commit({}, base, {**trailers, "Load-Version": loaded.version}, reason)
            if not (self.ws.cache_dir(scenario) / final).exists():
                os.replace(dest, self.ws.cache_dir(scenario) / final)  # same tree, new commit
            else:
                shutil.rmtree(dest, ignore_errors=True)
            repo.set_ref(f"refs/heads/draft/{n}", final)
            _write_json(self._draft_file(scenario, n), {"state": "pending", "verify": None, "reject": None})
            return f"draft/{n}"

    def draft(self, scenario: str, ref: str) -> Draft:
        m = _DRAFT_REF.fullmatch(ref)
        if not m:
            raise StoreError(f"not a draft ref: {ref}")
        n = int(m.group(1))
        repo = self._repo(scenario)
        commit = self._commit_of(scenario, ref)
        t = repo.trailers(commit)
        parent = repo._s("rev-parse", f"{commit}^")
        base = next((v.n for v in repo.versions() if v.commit == parent), len(repo.versions()))
        f = self._draft_file(scenario, n)
        meta = json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}
        return Draft(n, ref, Author(t.get("Author-Kind", "agent"), t.get("Author-Name", "")),
                     t.get("Reason", ""), t.get("Incident"), base,
                     meta.get("state", "pending"), meta.get("verify"), meta.get("reject"))

    def drafts(self, scenario: str) -> list[Draft]:
        return [self.draft(scenario, f"draft/{n}") for n in self._draft_numbers(scenario)]

    def reject(self, scenario: str, ref: str, note: str, marks=()) -> None:
        if marks:
            raise NotImplementedError("marks are stored from the review task on")
        with self._lock:
            d = self.draft(scenario, ref)
            if d.state != "pending":
                raise StoreError(f"{ref} is {d.state}, not pending")
            _write_json(self._draft_file(scenario, d.n),
                        {"state": "rejected", "verify": d.verify, "reject": {"note": note}})

    # -- pinning ----------------------------------------------------------
    def _state(self, scenario: str) -> dict:
        f = self.ws.state_file(scenario)
        return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}

    def pin(self, scenario: str, version: int) -> None:
        with self._lock:
            if not 1 <= version <= len(self.versions(scenario)):
                raise StoreError(f"{scenario} has no version {version}")
            _write_json(self.ws.state_file(scenario), {**self._state(scenario), "pinned": version})

    def unpin(self, scenario: str) -> None:
        with self._lock:
            st = self._state(scenario)
            st.pop("pinned", None)
            _write_json(self.ws.state_file(scenario), st)

    def pinned(self, scenario: str) -> int | None:
        return self._state(scenario).get("pinned")
