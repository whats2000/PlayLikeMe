# PlayLikeMe - authoring
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The authoring core. Every write goes through one lock."""
import copy
import json
import logging
import os
import re
import shutil
import threading
from pathlib import Path
from typing import Callable

import cv2
import numpy as np

from playlikeme.authoring.adding import Adding
from playlikeme.authoring.drafts import Author, Draft, Patch, ProposeError
from playlikeme.authoring.removing import Removing
from playlikeme.authoring.trusting import NotTrustedYet, Trusting, read_code
from playlikeme.authoring.live import LiveState, _Pending, _Runtime
from playlikeme.authoring.verify import VerifyResult, _matches, to_json
from playlikeme.authoring.verify import verify as run_verify
from playlikeme.authoring.views import (IncidentView, PendingItem, RunSummary, MarkView, ScenarioStatus,
                                        ScenarioView, StepView)
from playlikeme.engine.story import incident_story
from playlikeme.files import swap_in
from playlikeme.imageio import read_image
from playlikeme.nodes import local
from playlikeme.nodes.core.match import best_match
from playlikeme.nodes.templates import TemplateStore
from playlikeme.scenario.load import LoadedScenario, ScenarioError, load_scenario
from playlikeme.store import packages
from playlikeme.store.git import DirtyRepo, DraftConflict, Git, StoreError
from playlikeme.store.repo import ScenarioRepo, Version, posix_path
from playlikeme.store.feedback import add_feedback, read_feedback, remove_feedback
from playlikeme.store.handoffs import Handoff, HandoffQueue, UnknownIncident
from playlikeme.store.marks import LABELS, FrameGone, Mark, KeptMark, MarkSet
from playlikeme.store.workspace import RUN_ID, RUN_REF, Workspace

_DRAFT_REF = re.compile(r"draft/(\d+)")
_SOURCES = ("auto", "author", "agent")
_PNG = bytes.fromhex("89504e470d0a1a0a")  # the PNG signature
_SHOT_MAX = 8 * 1024 * 1024  # bytes of PNG a handoff's picture (or an older one's screenshot) may be
_CONTEXT_MAX = 256 * 1024  # bytes of JSON a handoff's context may hold
# Names Windows cannot hold; the store refuses them on every platform, so a scenario
# written anywhere checks out anywhere.
_BAD_CHARS = re.compile(r'[<>:"|?*\x00-\x1f]')
_RESERVED = re.compile(r"(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?", re.IGNORECASE)


def _one_line(reason: str) -> str:
    """A commit trailer is one line: a line break travels as a marker and comes back in draft()."""
    return " ⏎ ".join(x.strip() for x in reason.strip().splitlines())


def _unflatten(reason: str) -> str:
    return re.sub(r"\s*⏎\s*", "\n", reason)


def _check_path(raw: str) -> str:
    try:
        path = posix_path(raw)
    except StoreError as e:
        raise ProposeError(str(e)) from None
    if not path or path.lower().startswith(".git"):
        raise ProposeError(f"not a path inside the scenario: {raw}")
    for part in path.split("/"):
        if _BAD_CHARS.search(part) or part[-1] in ". " or _RESERVED.fullmatch(part):
            raise ProposeError(f"not a valid file name: {raw}")
    return path


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    swap_in(tmp, path)


log = logging.getLogger(__name__)


class ItemRefused(StoreError):
    """An inbox item the action may not touch, said with its reason before anything is written.
    `code`: withdrawn, replaced, dealt (drafted or ended already), not_waiting."""
    status = 409

    def __init__(self, message: str, code: str):
        super().__init__(message)
        self.code = code


class UnknownItem(StoreError):
    status = 404


_DECIDED_WITHIN = 50   # the last rules checked are looked for in this many of the newest steps


class Authoring:
    def __init__(self, root: Path, clock, git: Git | None = None, scenarios: Path | None = None):
        self.ws = Workspace(root, scenarios=scenarios)
        self.clock = clock
        self.git = git or Git()
        self._lock = threading.RLock()
        self._repos: dict[str, ScenarioRepo] = {}
        self._runtimes: dict[str, _Runtime] = {}
        # (draft commit, live commit) -> the draft on the live version, or why it does not go there
        self._merged: dict[tuple[str, str], str | DraftConflict] = {}
        self._unread: set[str] = set()   # folders already said to be left out
        self._coded: dict[str, tuple[str, bool]] = {}   # scenario -> (live commit, it has code of its own)
        self.adding = Adding(self)
        self.removing = Removing(self)
        self.trusting = Trusting(self)
        self._views: dict[tuple[str, str], tuple] = {}   # (scenario, commit) -> what `scenario` read
        # told {"type": "inbox", "waiting", "unread", "new"} after every change to the inbox
        self.on_inbox: Callable[[dict], None] | None = None

    # -- reading ----------------------------------------------------------
    def scenario_ids(self) -> list[str]:
        return self.ws.scenario_ids()

    def _readable(self) -> list[str]:
        """The scenarios whose repository opens. A folder git cannot read (one copied in half, say)
        is left out with a word in the log: it must not take the others with it."""
        out = []
        for sid in self.scenario_ids():
            try:
                self._repo(sid)
            except (StoreError, OSError) as e:
                if sid not in self._unread:
                    log.warning("the folder %s is left out: %s", sid, e)
                self._unread.add(sid)
            else:
                self._unread.discard(sid)
                out.append(sid)
        return out

    def _check_scenario(self, scenario: str) -> None:
        if scenario not in self.ws.scenario_ids():
            raise StoreError(f"no scenario {scenario}")

    def _repo(self, scenario: str) -> ScenarioRepo:
        with self._lock:
            if scenario not in self._repos:
                if scenario not in self.ws.scenario_ids():
                    raise StoreError(f"no scenario {scenario}")
                self._repos[scenario] = ScenarioRepo.open(self.ws.scenarios_dir / scenario, self.git)
            return self._repos[scenario]

    def trusted(self, scenario: str) -> bool:
        """False: it came from someone else, and nothing of it runs until the person trusts it."""
        return self._repo(scenario).trusted

    def need_trust(self, scenario: str) -> None:
        """For whatever runs a scenario's nodes: refused until it is trusted."""
        if not self.trusted(scenario):
            raise NotTrustedYet(scenario)

    def trust(self, scenario: str, trusted: bool) -> None:
        """Trusting takes as long as installing its packages does (`trusting.cancel` ends that)."""
        if trusted:
            return self.trusting.trust(scenario)
        with self._lock:
            repo = self._repo(scenario)
            if repo.source is None:
                raise StoreError(f"{scenario} was made here: there is nothing to trust")
            repo.trust(False)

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
            found = repo.draft_commit(int(ref.split("/")[1]))
            if found is None:
                raise StoreError(f"{scenario} has no {ref}")
            return found
        raise StoreError(f"unknown ref {ref}")

    def _on_live(self, scenario: str, n: int) -> str:
        """Draft `n` as it goes live: what it changed, on the live version, checked to load.
        DraftConflict when the two do not go together."""
        with self._lock:
            repo = self._repo(scenario)
            ref = f"draft/{n}"
            commit, live = self._commit_of(scenario, ref), repo.head()
            base = repo.parent(commit)
            if base is None or base == live or repo.tree(base) == repo.tree(live):
                return commit
            got = self._merged.get((commit, live))
            if got is None:
                try:
                    got = self._merge(scenario, ref, commit, live)
                except DraftConflict as e:
                    got = e
                while len(self._merged) >= 64:
                    del self._merged[next(iter(self._merged))]
                self._merged[commit, live] = got
            if isinstance(got, DraftConflict):
                raise got.with_traceback(None)
            return got

    def _merge(self, scenario: str, ref: str, commit: str, live: str) -> str:
        repo, cache = self._repo(scenario), self.ws.cache_dir(scenario)
        tree, clash = repo.merge(commit, live)
        if clash:
            raise DraftConflict(ref, clash)
        root = repo.export(tree, cache / tree)
        try:
            loaded = self._loaded(scenario, root)
        except ScenarioError as e:
            shutil.rmtree(root, ignore_errors=True)
            raise DraftConflict(ref, [], str(e)) from None
        except BaseException:
            shutil.rmtree(root, ignore_errors=True)
            raise
        new = repo.commit_tree(tree, live, {**repo.trailers(commit), "Load-Version": loaded.version},
                               repo.subject(commit))
        os.replace(root, cache / new)   # same files, under the commit's name
        return new

    def conflict(self, scenario: str, ref: str) -> DraftConflict | None:
        """Why the waiting draft `ref` cannot go live on the live version, if it cannot."""
        if self.draft(scenario, ref).state != "pending":
            return None
        try:
            self._on_live(scenario, int(ref.split("/")[1]))
        except DraftConflict as e:
            return e
        return None

    def _shown(self, scenario: str, ref: str) -> str:
        """The commit `ref` is read as: a waiting draft as it will go live, so what is shown,
        compared and checked is what goes live. One that conflicts is read as it was made."""
        with self._lock:
            if _DRAFT_REF.fullmatch(ref) and self.draft(scenario, ref).state == "pending":
                try:
                    return self._on_live(scenario, int(ref.split("/")[1]))
                except DraftConflict:
                    pass
            return self._commit_of(scenario, ref)

    def _export(self, scenario: str, commit: str) -> Path:
        return self._repo(scenario).export(commit, self.ws.cache_dir(scenario) / commit)

    def tidy_cache(self, scenario: str, in_use=()) -> list[str]:
        """Delete the exported versions of `scenario` nothing uses any more. Kept: the live
        version, the pinned one, each draft still pending or going live, a go-live waiting for
        its safe point, the attached runner's version, and every root in `in_use` (the versions
        runs in progress loaded). A deleted version is exported again from git when asked for.
        Returns the commits deleted."""
        with self._lock:
            repo = self._repo(scenario)
            keep = {repo.head()}
            vs = repo.versions()
            if (pin := self.pinned(scenario)) is not None and 1 <= pin <= len(vs):
                keep.add(vs[pin - 1].commit)
            for n in repo.draft_numbers():
                if self.draft(scenario, f"draft/{n}").state in ("pending", "going_live"):
                    made = repo.draft_commit(n)
                    keep.add(made)
                    if isinstance(on_live := self._merged.get((made, repo.head())), str):
                        keep.add(on_live)
            rt = self._runtime(scenario)
            roots = {Path(r) for r in in_use}
            if rt.pending is not None:
                roots.add(Path(rt.pending.loaded.root))
            loaded = getattr(rt.runner, "loaded", None)
            if loaded is not None:
                roots.add(Path(loaded.root))
            keep |= {r.name for r in roots}
            cache = self.ws.cache_dir(scenario)
            gone = []
            for d in (cache.iterdir() if cache.is_dir() else []):
                if d.is_dir() and d.name not in keep and ".tmp-" not in d.name:
                    shutil.rmtree(d, ignore_errors=True)
                    local.forget(d)
                    gone.append(d.name)
            folder = self.ws.packages_dir(scenario)
            if folder.is_dir():
                packages.tidy(folder, {k for c in keep if (k := packages.key(self._export(scenario, c)))})
            return sorted(gone)

    @staticmethod
    def _scenario_file(root: Path) -> Path:
        found = sorted(p for p in root.glob("*.yaml") if p.is_file())
        if len(found) != 1:
            raise ScenarioError(f"expected exactly one scenario .yaml at the top level, found {len(found)}")
        return found[0]

    def load(self, scenario: str, ref: str) -> LoadedScenario:
        """`ref` of the scenario, ready to run when it is trusted; else its own nodes are unexamined.
        Packages its nodes need and do not have are installed first, which takes as long as that
        does: never call this with the lock held (`_loaded` is for that)."""
        root = self._export(scenario, self._shown(scenario, ref))
        self._fetch_packages(scenario, root)
        return self._loaded(scenario, root)

    def _fetch_packages(self, scenario: str, root: Path) -> None:
        if self.trusted(scenario):
            packages.install(self.ws.packages_dir(scenario), root)

    def _loaded(self, scenario: str, root: Path) -> LoadedScenario:
        """The version in `root`, its own code run only when the scenario is trusted. Installs nothing."""
        code = None
        if self.trusted(scenario) and local.has_code(root):
            try:
                code = local.Code(packages.installed(self.ws.packages_dir(scenario), root))
            except LookupError as e:
                raise ScenarioError(str(e)) from None
        return load_scenario(self._scenario_file(root), scenario, code)

    def look(self, scenario: str, ref: str = "live") -> LoadedScenario:
        """`ref` to look at, trusted or not: none of the scenario's own code runs and nothing is
        installed, so one whose nodes do not load can still be read and compared."""
        return load_scenario(self._scenario_file(self._export(scenario, self._shown(scenario, ref))), scenario)

    def live_root(self, scenario: str) -> Path:
        """The folder the live version is exported to."""
        return self._export(scenario, self._commit_of(scenario, "live"))

    def code(self, scenario: str, ref: str = "live") -> dict:
        """The scenario's own code at `ref`, as text: reading it runs none of it."""
        with self._lock:
            return read_code(self._export(scenario, self._shown(scenario, ref)))

    def _has_code(self, scenario: str) -> bool:
        head = self._repo(scenario).head()
        got = self._coded.get(scenario)
        if got is None or got[0] != head:
            got = self._coded[scenario] = (head, self._repo(scenario).has_folder(head, local.FOLDER))
        return got[1]

    # -- drafts -----------------------------------------------------------
    def _draft_file(self, scenario: str, n: int) -> Path:
        return self.ws.drafts_dir(scenario) / f"{n}.json"

    def _draft_meta(self, scenario: str, n: int) -> dict:
        f = self._draft_file(scenario, n)
        return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else {}

    def _draft_numbers(self, scenario: str) -> list[int]:
        return self._repo(scenario).draft_numbers()

    def propose(self, scenario: str, patch: Patch, reason: str, author: Author,
                incident: str | None = None, replaces: int | None = None, item: int | None = None) -> str:
        """A new draft. `replaces` names a waiting draft this one replaces: that one goes to the
        archive, marked replaced by the new one, and an inbox item that had made it follows.
        `item`: the inbox item this draft deals with (it becomes drafted); refused, before
        anything is written, when the agent may not act on it. Packages the draft adds are installed
        before anything else, without holding the lock."""
        self._fetch_for(scenario, patch)
        with self._lock:
            queue = HandoffQueue(self.ws.queue_file)
            if item is not None:
                h = self._item(queue, item)
                if not (h.state == "drafted" and replaces is not None and h.draft == f"draft/{replaces}"
                        and (h.made_in or scenario) == scenario):
                    self._check_open(queue, item)
            repo = self._repo(scenario)
            if replaces is not None:
                if repo.draft_commit(replaces) is None:
                    raise ProposeError(f"{scenario} has no draft/{replaces} to replace")
                if (old := self.draft(scenario, f"draft/{replaces}").state) != "pending":
                    raise ProposeError(f"draft/{replaces} is {old}: only a waiting draft can be replaced")
            files: dict[str, bytes | None] = {}
            for raw, content in patch.items():
                files[_check_path(raw)] = content.encode("utf-8") if isinstance(content, str) else content
            if not files:
                raise ProposeError("the change changes nothing")
            base = repo.head()
            # a deleted draft's number is never given again: a reason or an inbox item may name it
            n = max(max(self._draft_numbers(scenario), default=0), self._state(scenario).get("last_draft", 0)) + 1
            # a commit trailer is one line: a line break travels as ⏎ and comes back in draft()
            trailers = {"Author-Kind": author.kind, "Author-Name": author.name,
                        "Reason": _one_line(reason)}
            if incident:
                trailers["Incident"] = incident
            trailers["Draft"] = str(n)
            commit = repo.write_commit(files, base, trailers, reason)
            if repo.tree(commit) == repo.tree(base):
                raise ProposeError("the change changes nothing")
            dest = self.ws.cache_dir(scenario) / commit
            try:
                root = repo.export(commit, dest)
                loaded = self._loaded(scenario, root)
            except BaseException as e:
                shutil.rmtree(dest, ignore_errors=True)
                local.forget(dest)
                if isinstance(e, ScenarioError):
                    raise ProposeError(str(e)) from None
                raise
            final = repo.write_commit(files, base, {**trailers, "Load-Version": loaded.version}, reason)
            if not (self.ws.cache_dir(scenario) / final).exists():
                os.replace(dest, self.ws.cache_dir(scenario) / final)  # same tree, new commit
                local.forget(dest)
            else:
                shutil.rmtree(dest, ignore_errors=True)
            repo.set_draft(n, final)
            _write_json(self._draft_file(scenario, n), {"state": "pending", "verify": None, "reject": None})
            _write_json(self.ws.state_file(scenario), {**self._state(scenario), "last_draft": n})
            if replaces is not None:
                _write_json(self._draft_file(scenario, replaces),
                            {"verify": None, "reject": None, **self._draft_meta(scenario, replaces),
                             "state": "superseded", "replaced_by": n, "archived_at": self._now()})
            ref, changed = f"draft/{n}", False
            if item is not None:
                queue.answer(item, None, ref, "agent", scenario, at=self._now())
                changed = True
            if replaces is not None:   # a drafted item follows its draft's replacement
                for h in queue.items():
                    if h.state == "drafted" and h.id != item and h.draft == f"draft/{replaces}" \
                            and (h.made_in or h.scenario) == scenario:
                        queue.answer(h.id, None, ref, "agent", scenario, at=self._now())
            if incident:
                open_ = [h for h in queue.items() if h.incident == incident and h.waiting]
                if open_:
                    queue.answer(open_[0].id, None, ref, "agent", scenario, at=self._now())
                    changed = True
            if changed:
                self._inbox_changed()
            return ref

    def draft(self, scenario: str, ref: str) -> Draft:
        m = _DRAFT_REF.fullmatch(ref)
        if not m:
            raise StoreError(f"not a draft ref: {ref}")
        return self._draft(scenario, int(m.group(1)), self._commit_of(scenario, ref), self.versions(scenario))

    def _draft(self, scenario: str, n: int, commit: str, vs: list[Version]) -> Draft:
        """Draft `n`, whose commit and the scenario's versions are known: reads no more of the store."""
        repo = self._repo(scenario)
        t = repo.trailers(commit)
        base = repo.parent_version(commit, vs) or len(vs)
        meta = self._draft_meta(scenario, n)
        if meta.get("state") == "going_live":
            pending = self._runtime(scenario).pending
            if pending is None or pending.draft != n:
                meta["state"] = self._settle(scenario, n)
        elif meta.get("state") == "live":
            # Stored when it went live; a later version or a rollback replaces it without
            # rewriting every older draft, so `live` holds only while its version runs.
            live = self._live_number(scenario, vs)
            if not (1 <= live <= len(vs) and vs[live - 1].draft == n):
                meta["state"] = "superseded"
        if meta.get("state", "pending") == "pending" and meta.get("verify"):
            # the check compared the draft on the live version with the live version: it holds
            # only while the files live are the ones it ran on
            made_on = repo.parent(commit)
            ran_on = meta.get("verified_on") or (repo.tree(made_on) if made_on else None)
            if vs and ran_on != repo.tree(vs[-1].commit):
                meta["verify"] = None
        state = meta.get("state", "pending")
        replaced_by = meta.get("replaced_by") if state == "superseded" else None
        archived = state == "rejected" or replaced_by is not None
        return Draft(n, f"draft/{n}", Author(t.get("Author-Kind", "agent"), t.get("Author-Name", "")),
                     _unflatten(t.get("Reason", "")), t.get("Incident"), base,
                     state, meta.get("verify"), meta.get("reject"),
                     replaced_by, meta.get("archived_at") if archived else None, archived)

    def drafts(self, scenario: str) -> list[Draft]:
        vs = self.versions(scenario)
        return [self._draft(scenario, n, commit, vs)
                for n, commit in self._repo(scenario).draft_commits().items()]

    # -- marks ------------------------------------------------------------
    def check_mark(self, mark: Mark) -> np.ndarray:
        """The frame the mark names, once the mark is known to be sound. Touches no disk."""
        if mark.label not in LABELS:
            raise ValueError(f"unknown label {mark.label!r}")
        self._check_template(mark.template)
        image = self.ws.frame(mark.frame)
        if image is None:
            raise FrameGone(f"{mark.frame} is no longer kept")
        x, y, w, h = mark.box
        ih, iw = image.shape[:2]
        if w <= 0 or h <= 0 or x < 0 or y < 0 or x + w > iw or y + h > ih:
            raise ValueError(f"box {tuple(mark.box)} does not fit the {iw}x{ih} frame")
        return image

    def _check_template(self, template: str) -> None:
        root = self.ws.root / "marks"   # only to check the name stays inside the marks folder
        if not template or TemplateStore(root).inside(template).resolve() == root.resolve():
            raise ValueError(f"not a template name: {template!r}")

    def _store_mark(self, scenario: str, mark: Mark, image: np.ndarray, source: str,
                    via: dict | None = None) -> KeptMark:
        added = self.clock.local_now().isoformat(timespec="seconds")
        return MarkSet(self.ws.marks_dir(scenario) / mark.template).add(image, mark, source, added, via)

    def _mark_set(self, scenario: str, template: str) -> MarkSet:
        self._check_scenario(scenario)
        self._check_template(template)
        return MarkSet(self.ws.marks_dir(scenario) / template)

    def relabel_mark(self, scenario: str, template: str, id: str, label: str) -> KeptMark:
        """Mark `id` of `template` now says `label`. A KeyError names no such mark."""
        with self._lock:
            return self._mark_set(scenario, template).relabel(id, label, self._now())

    def archive_mark(self, scenario: str, template: str, id: str, archived: bool = True) -> KeptMark:
        """Archive a mark (verify leaves it out), or take it back (`archived` False)."""
        with self._lock:
            return self._mark_set(scenario, template).set_archived(id, bool(archived), self._now())

    def delete_mark(self, scenario: str, template: str, id: str) -> None:
        """Delete an archived mark for good, with its crop and, when no other mark is on it, its
        frame. A StoreError when it is not archived."""
        with self._lock:
            self._mark_set(scenario, template).delete(id)

    def mark(self, scenario: str, mark: Mark, source: str = "author") -> KeptMark:
        with self._lock:
            self._check_scenario(scenario)
            if source not in _SOURCES:
                raise ValueError(f"unknown source {source!r}")
            image = self.check_mark(mark)
            return self._store_mark(scenario, mark, image, source)

    def agent_mark(self, scenario: str, mark: Mark, item: int | None = None) -> MarkView:
        """The agent keeps a box the author pointed at as a mark on a template of the live version
        or of a waiting draft. `item`: the inbox item it came from. A box already marked on this
        template, archived or not, is refused: what the author decided about it stands."""
        with self._lock:
            self._check_scenario(scenario)
            image = self.check_mark(mark)
            if item is not None:
                h = self._item(HandoffQueue(self.ws.queue_file), item)
                if h.state == "withdrawn":
                    self._check_open(HandoffQueue(self.ws.queue_file), item)   # says which refusal
                if h.scenario != scenario:
                    raise StoreError(f"item {item} is about {h.scenario}, not {scenario}")
            stores = self._waiting_templates(scenario)
            if not any(st.files(mark.template) for st in stores):
                raise StoreError(f"no template {mark.template} in {scenario} (live, or a waiting draft)")
            box = tuple(int(v) for v in mark.box)
            for s in MarkSet(self.ws.marks_dir(scenario) / mark.template).list():
                if s.box == box and np.array_equal(read_image(s.frame_file), image):
                    raise StoreError(f"this box is already mark {s.id} ({s.label}{', archived' if s.archived else ''}): "
                                     "use relabel_mark or restore_mark, if the author agrees")
            made = self._store_mark(scenario, mark, image, "agent", {"kind": "agent", "handoff": item})
            return next(v for v in self.marks(scenario, mark.template) if v.sample.id == made.id)

    def _waiting_templates(self, scenario: str) -> list[TemplateStore]:
        """The templates of the live version, then of each draft that waits (one that does not
        load is left out)."""
        refs = [None, *(d.ref for d in self.drafts(scenario) if d.state == "pending")]
        out = []
        for ref in refs:
            try:
                out.append(self.look(scenario, ref or "live").templates)
            except (StoreError, ScenarioError, OSError):
                continue
        return out

    def reject(self, scenario: str, ref: str, note: str, marks=(), context: dict | None = None,
               prompt: str | None = None, pictures: dict[int, bytes] | None = None) -> None:
        """Send draft `ref` back to the agent: it goes to the archive, and an inbox item says so.
        `context`, `prompt` and `pictures` are what the panel's composer sends with a handoff;
        the item owns them (its pictures, its copies of the frames it names) and they go with it."""
        pictures = self._check_sent(context, pictures)
        with self._lock:
            d = self.draft(scenario, ref)
            if d.state != "pending":
                raise StoreError(f"{ref} is {d.state}, not pending")
            checked = [(m, self.check_mark(m)) for m in marks]  # all or nothing
            for m, image in checked:
                self._store_mark(scenario, m, image, "author", {"kind": "sent_back", "draft": d.n})
            at = self._now()
            queue = HandoffQueue(self.ws.queue_file)
            rid = queue.next_id()
            before = self._draft_meta(scenario, d.n)
            try:   # its files first and its line last: a failure leaves the draft waiting and no file
                self._write_pictures(queue, rid, pictures)
                self._copy_frames(queue, rid, note, prompt, context, marks)
                _write_json(self._draft_file(scenario, d.n),
                            {**before, "state": "rejected",
                             "reject": {"note": note, "at": at}, "archived_at": at})
                # the agent learns of it in its inbox; the item points at the draft
                queue.add(None, note, [], at, context, prompt, scenario, kind="returned", returned=d.n)
            except BaseException:
                _write_json(self._draft_file(scenario, d.n), before)
                queue.drop_files(rid)
                raise
            self._inbox_changed(rid)

    def _now(self) -> str:
        return self.clock.local_now().isoformat(timespec="seconds")

    def restore(self, scenario: str, ref: str, item: int | None = None, by: str = "author") -> None:
        """Take a draft back to pending: one in the archive (sent back or replaced), or one that
        went live and was replaced (the undo of a go-live). History only grows: a go-live stays
        in the version list. `item`: the inbox item this deals with (it becomes drafted with
        `ref`). The author's restore withdraws the waiting item about that sent-back draft."""
        with self._lock:
            queue = HandoffQueue(self.ws.queue_file)
            if item is not None:
                self._check_open(queue, item)
            d = self.draft(scenario, ref)
            if d.state not in ("rejected", "superseded"):
                raise StoreError(f"{ref} is {d.state}, not rejected or superseded")
            meta = {k: v for k, v in self._draft_meta(scenario, d.n).items() if k not in ("replaced_by", "archived_at")}
            _write_json(self._draft_file(scenario, d.n), {"verify": None, **meta, "state": "pending", "reject": None})
            self._settle_returned(queue, scenario, d.n, item, ref, by)

    def _settle_returned(self, queue: HandoffQueue, scenario: str, n: int, item: int | None,
                         made: str | None, by: str) -> None:
        """After a restore (`made` = the draft) or a delete (`made` None) of draft `n`: the item
        the agent named is drafted or ended; the author's own act withdraws the waiting item
        about that sent-back draft, which the author has settled."""
        if item is not None:
            queue.answer(item, None, made, "agent", scenario if made else None, at=self._now())
        elif by == "author":
            for h in queue.items():
                if h.kind == "returned" and h.waiting and h.scenario == scenario and h.returned == n:
                    queue.withdraw(h.id, at=self._now())
        else:
            return
        self._inbox_changed()

    def delete_draft(self, scenario: str, ref: str, item: int | None = None, by: str = "author") -> None:
        """Delete an archived draft for good: its branch and its trial results, then let git
        drop what nothing else holds (`git gc --auto`). `item`: the inbox item this deals with
        (it ends). The author's delete withdraws the waiting item about that sent-back draft."""
        with self._lock:
            queue = HandoffQueue(self.ws.queue_file)
            if item is not None:
                self._check_open(queue, item)
            d = self.draft(scenario, ref)
            if not d.archived:
                raise StoreError(f"{ref} is {d.state}, not in the archive: only an archived draft can be deleted")
            repo = self._repo(scenario)
            repo.delete_draft(d.n)
            self._draft_file(scenario, d.n).unlink(missing_ok=True)
            try:
                repo.gc_auto()
            except StoreError:   # the draft is gone; tidying git's objects can wait for the next one
                log.warning("git gc --auto failed in %s", scenario, exc_info=True)
            self._settle_returned(queue, scenario, d.n, item, None, by)

    def draft_changes(self, scenario: str, ref: str, lang: str = "en") -> dict:
        """What `ref` changes against the live version: docs/ui-data-contract.md, Draft changes."""
        from playlikeme.authoring.changes import document
        if not _DRAFT_REF.fullmatch(ref):
            raise StoreError(f"not a draft ref: {ref}")
        return document(self, scenario, ref, lang)

    # -- handoffs ---------------------------------------------------------
    def handoff(self, incident: str | None, note: str, marks: list[Mark], context: dict | None = None,
                prompt: str | None = None, scenario: str | None = None,
                screenshot: bytes | None = None, pictures: dict[int, bytes] | None = None,
                rewrites: int | None = None) -> int:
        """Queue a note for the coding agent. `incident=None` is a free message; its marks are
        stored under `scenario`, which it then needs. With an incident, the incident's scenario
        is used; a `scenario` given beside it must be the same one. The handoff records it.
        `pictures`: each mark's own picture by its number, as the panel cut it (PNG, 8 MB at most
        each); `screenshot` is what older panels sent instead, kept so it can still be given.
        `rewrites`: the item this one was rewritten from (重新編寫). One that still waits is
        replaced (withdrawn, its note on the incident taken back); any other is followed."""
        if screenshot is not None:
            if not screenshot.startswith(_PNG):
                raise StoreError("the screenshot is not a PNG")
            if len(screenshot) > _SHOT_MAX:
                raise StoreError("the screenshot is over 8 MB")
        pictures = self._check_sent(context, pictures)
        with self._lock:
            if incident is None:
                if marks and scenario is None:
                    raise StoreError("marks need a scenario when no incident is given")
                if scenario is not None:
                    self._check_scenario(scenario)
            else:
                bundle = self.ws.incident_dir(incident)
                info = bundle / "incident.json" if bundle is not None else None
                if info is None or not info.is_file():
                    raise UnknownIncident(f"no incident {incident}")
                about = self.ws.incident_owner(incident)[0]
                if scenario is not None and scenario != about:
                    raise StoreError(f"incident {incident} is about {about}, not {scenario}")
                scenario = about
                if marks and scenario not in self.ws.scenario_ids():
                    raise StoreError(f"incident {incident} names no scenario of this workspace")
            checked = [(m, self.check_mark(m)) for m in marks]  # all or nothing
            queue = HandoffQueue(self.ws.queue_file)
            orig = self._item(queue, rewrites) if rewrites is not None else None
            replaces = orig.id if orig is not None and orig.waiting else None
            follows = orig.id if orig is not None and not orig.waiting else None
            # All or nothing: the note on the incident and the screenshot are written first, under
            # the id the handoff will get (the lock is held), and the queue entry last; a failure
            # takes back what was written, so the author's retry is never a duplicate.
            hid = queue.next_id()
            for m, image in checked:
                self._store_mark(scenario, m, image, "author", {"kind": "handoff", "handoff": hid})
            added = self.clock.local_now().isoformat(timespec="seconds")
            bundle = self.ws.incident_dir(incident) if incident is not None else None
            shot = queue.shot_path(hid) if screenshot is not None else None
            pics = queue.pic_dir(hid) if pictures else None
            copies = queue.frames_dir(hid)
            noted = False
            try:
                if bundle is not None:  # linked, so withdrawing the handoff takes the note back
                    add_feedback(bundle, note, list(marks), "author", added, hid)
                    noted = True
                if shot is not None:
                    shot.parent.mkdir(parents=True, exist_ok=True)
                    shot.write_bytes(screenshot)
                self._write_pictures(queue, hid, pictures)
                self._copy_frames(queue, hid, note, prompt, context, marks)
                queue.add(incident, note, list(marks), added, context, prompt, scenario,
                          replaces=replaces, follows=follows)
            except BaseException:
                if noted:
                    remove_feedback(bundle, hid)
                if shot is not None:
                    shot.unlink(missing_ok=True)
                if pics is not None:
                    shutil.rmtree(pics, ignore_errors=True)
                shutil.rmtree(copies, ignore_errors=True)
                raise
            if replaces is not None:   # a courtesy line for older releases; the add holds the replace
                queue.withdraw(replaces, by=hid, at=added)
                self._note_off(orig)
            self._inbox_changed(hid)
            return hid

    @staticmethod
    def _check_sent(context: dict | None, pictures: dict[int, bytes] | None) -> dict[int, bytes]:
        """What the panel's composer sends with the author's words, checked before any write: each
        mark's own picture (PNG, 8 MB at most each) and the context. Returns the pictures."""
        pictures = dict(pictures or {})
        for n, png in pictures.items():
            if isinstance(n, bool) or not isinstance(n, int) or n < 1:
                raise StoreError(f"a picture's mark number must be 1 or more, not {n!r}")
            if not isinstance(png, bytes) or not png.startswith(_PNG):
                raise StoreError(f"the picture of mark {n} is not a PNG")
            if len(png) > _SHOT_MAX:
                raise StoreError(f"the picture of mark {n} is over 8 MB")
        if context is not None:
            try:
                size = len(json.dumps(context, ensure_ascii=False).encode("utf-8"))  # as the queue stores it
            except (TypeError, ValueError):
                raise StoreError("the context is not JSON") from None
            if size > _CONTEXT_MAX:
                raise StoreError("the context is over 256 KB")
        return pictures

    @staticmethod
    def _write_pictures(queue: HandoffQueue, id: int, pictures: dict[int, bytes]) -> None:
        if pictures:
            queue.pic_dir(id).mkdir(parents=True, exist_ok=True)
        for n, png in pictures.items():
            queue.pic_path(id, n).write_bytes(png)

    def _copy_frames(self, queue: HandoffQueue, hid: int, note, prompt, context, marks) -> None:
        """Copy every run frame the handoff names into its own storage: runs are deleted by
        count, and the agent may read the frame later. A frame already gone is skipped."""
        text = " ".join([note or "", prompt or "", json.dumps(context, default=str) if context else "",
                         *(m.frame for m in marks)])
        for ref in sorted({m.group(0) for m in RUN_REF.finditer(text)}):
            src = self.ws.run_frame_path(ref)
            if src is None or not src.is_file():   # the run is gone: an earlier item's copy (a rewrite)
                src = queue.find_frame(ref)
            if src is not None and src.is_file():
                dst = queue.frame_copy(hid, ref)
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src, dst)

    def tidy_handoffs(self) -> list[int]:
        """Every waiting item stays; one dealt with `inbox_keep_days` ago (workspace.json) goes
        with its files and lines. Run at start, after each inbox change and after a settings
        change. Returns the ids that went (the panels are told when any did)."""
        with self._lock:
            self.sweep_returned()
            gone = self._expire()
            if gone:
                self._publish_inbox()
            return gone

    def _expire(self) -> list[int]:
        return HandoffQueue(self.ws.queue_file).tidy(self.ws.frame_settings.inbox_keep_days,
                                                     self.clock.local_now())

    def handoff_shot(self, id: int) -> bytes | None:
        """The panel screenshot handoff `id` came with, if any."""
        with self._lock:
            path = HandoffQueue(self.ws.queue_file).shot_path(id)
            return path.read_bytes() if path.is_file() else None

    def handoff_pic(self, id: int, n: int) -> bytes | None:
        """Mark `n`'s own picture in handoff `id`, if one came with it."""
        with self._lock:
            path = HandoffQueue(self.ws.queue_file).pic_path(id, n)
            return path.read_bytes() if path.is_file() else None

    def handoffs(self, mark_seen: bool = True) -> list[Handoff]:
        """Every item kept, newest first (`get_handoffs`, deprecated, and the old route)."""
        with self._lock:
            queue = HandoffQueue(self.ws.queue_file)
            items = queue.items()
            if mark_seen:
                self._read(queue, [h.id for h in items])
            return items

    def mark_handoffs_seen(self, ids: list[int]) -> None:
        """Mark these items read, if they are still new; others keep their state."""
        with self._lock:
            self._read(HandoffQueue(self.ws.queue_file), ids)

    def _read(self, queue: HandoffQueue, ids) -> None:
        want = set(ids)
        new = [h.id for h in queue.items() if h.id in want and h.state == "new"]
        if new:
            queue.mark_read(new)
            self._inbox_changed()

    # -- the agent's inbox ------------------------------------------------
    def _inbox_changed(self, new: int | None = None) -> None:
        """The inbox changed: what was dealt with long enough ago goes (tidy_handoffs), then the
        hook is told how the inbox stands. A failure is logged, never the caller's error: the
        change is written already."""
        try:
            self._expire()
        except Exception:
            log.exception("could not tidy the inbox")
        self._publish_inbox(new)

    def _publish_inbox(self, new: int | None = None) -> None:
        """Tell the hook how the inbox stands now."""
        if self.on_inbox is None:
            return
        try:
            waiting, unread = self.inbox_counts()
            self.on_inbox({"type": "inbox", "waiting": waiting, "unread": unread, "new": new})
        except Exception:
            log.exception("the inbox hook failed")

    def draft_kept(self, scenario: str | None, ref: str | None) -> bool:
        """Whether draft `ref` of `scenario` is still kept (a drafted item's draft may be deleted)."""
        m = _DRAFT_REF.fullmatch(ref or "")
        if not m or scenario not in self.ws.scenario_ids():
            return False
        try:
            return self._repo(scenario).draft_commit(int(m.group(1))) is not None
        except (StoreError, OSError):
            return False

    def sweep_returned(self) -> list[int]:
        """End every waiting sent-back item whose draft or scenario is gone by other means:
        nothing else could. Returns the ids ended."""
        with self._lock:
            queue = HandoffQueue(self.ws.queue_file)
            # a scenario set aside can still come back (its delete has an undo): not gone yet
            ids, present = [], set(self.ws.scenario_ids()) | {name for _, name, _ in self.removing._aside()}
            for h in queue.items():
                if h.kind != "returned" or not h.waiting:
                    continue
                if h.scenario in present:
                    if h.scenario not in self.ws.scenario_ids():
                        continue
                    try:
                        if self._repo(h.scenario).draft_commit(h.returned) is not None:
                            continue
                    except (StoreError, OSError):   # a folder git cannot read: leave it be
                        continue
                queue.answer(h.id, None, None, "engine", at=self._now())
                ids.append(h.id)
            if ids:
                self._inbox_changed()
            return ids

    def inbox(self, include_all: bool = False) -> list[Handoff]:
        """The waiting items, oldest first; with `include_all`, every item kept. Marks nothing
        read (a sent-back item whose draft is gone is ended first)."""
        with self._lock:
            self.sweep_returned()
            items = HandoffQueue(self.ws.queue_file).items()[::-1]
            return items if include_all else [h for h in items if h.waiting]

    def inbox_counts(self) -> tuple[int, int]:
        """(waiting, of which not read yet)."""
        with self._lock:
            items = HandoffQueue(self.ws.queue_file).items()
            return sum(1 for h in items if h.waiting), sum(1 for h in items if h.state == "new")

    def _item(self, queue: HandoffQueue, id: int) -> Handoff:
        found = queue.item(id)
        if found is None:
            raise UnknownItem(f"no item {id}")
        return found

    def _check_open(self, queue: HandoffQueue, id: int) -> Handoff:
        """Item `id` if the agent may still deal with it; else the reason, before any write."""
        h = self._item(queue, id)
        if h.state == "withdrawn" and h.replaced_by is not None:
            raise ItemRefused(f"item {id} was replaced by item {h.replaced_by}: work on item {h.replaced_by}",
                              "replaced")
        if h.state == "withdrawn":
            raise ItemRefused(f"the author withdrew item {id}", "withdrawn")
        if h.state == "drafted":
            raise ItemRefused(f"item {id} is already drafted ({h.draft})", "dealt")
        if h.state == "ended":
            raise ItemRefused(f"item {id} is already ended", "dealt")
        return h

    def item(self, id: int) -> Handoff | None:
        """Item `id` as it is, or None. Reads nothing."""
        with self._lock:
            return HandoffQueue(self.ws.queue_file).item(id)

    def read_item(self, id: int) -> Handoff:
        """Item `id` whole: a new one becomes read; any other is given as it is."""
        with self._lock:
            queue = HandoffQueue(self.ws.queue_file)
            h = self._item(queue, id)
            if h.state != "new":
                return h
            queue.mark_read([id])
            self._inbox_changed()
            return queue.item(id)

    def close_item(self, id: int, by: str = "agent") -> None:
        """End a waiting item with no draft."""
        with self._lock:
            queue = HandoffQueue(self.ws.queue_file)
            self._check_open(queue, id)
            queue.answer(id, None, None, by, at=self._now())
            self._inbox_changed()

    def reply_handoff(self, id: int, text: str) -> None:
        """Deprecated: ends the item, keeping `text` on its line for older readers (the panel
        shows it to nobody). On an item already drafted or ended (the old flow: a draft ended it,
        then the agent says why) it is taken and writes nothing: a deprecated tool keeps working."""
        with self._lock:
            queue = HandoffQueue(self.ws.queue_file)
            h = self._item(queue, id)
            if h.state in ("drafted", "ended"):
                return
            self._check_open(queue, id)
            queue.answer(id, text, None, "agent", at=self._now())
            self._inbox_changed()

    def _note_off(self, h: Handoff) -> None:
        """Item `h`'s note on its incident goes (it is withdrawn)."""
        bundle = self.ws.incident_dir(h.incident) if h.incident is not None else None
        if bundle is not None:
            remove_feedback(bundle, h.id)

    def _note_on(self, h: Handoff) -> None:
        """Item `h`'s note on its incident comes back (it waits again)."""
        bundle = self.ws.incident_dir(h.incident) if h.incident is not None else None
        if bundle is not None and (bundle / "incident.json").is_file() and \
                not any(r.get("handoff") == h.id for r in read_feedback(bundle)):
            add_feedback(bundle, h.note, list(h.marks), "author", h.added, h.id)

    def withdraw_item(self, id: int) -> None:
        """The author takes back a waiting item: the agent may no longer act on it. Its files
        stay (Restore and rewrite need them); its note on the incident goes. An item that
        replaced another gives that one back as it was."""
        with self._lock:
            queue = HandoffQueue(self.ws.queue_file)
            h = self._item(queue, id)
            if not h.waiting:
                raise ItemRefused(f"item {id} is {h.state}: only a waiting item can be withdrawn", "not_waiting")
            if h.replaces is not None:
                queue.unreplace(id, at=self._now())
                orig = queue.item(h.replaces)
                if orig is not None and orig.waiting:
                    self._note_on(orig)
            else:
                queue.withdraw(id, at=self._now())
            self._note_off(h)
            self._inbox_changed()

    withdraw_handoff = withdraw_item
    # the send toast's 復原: the new item withdrawn; one that replaced gives the original back
    undo_rewrite = withdraw_item

    def unwithdraw_item(self, id: int) -> None:
        """Restore: a withdrawn item back as it was. One rewritten from an item that still
        waits replaces it again; else it follows it."""
        with self._lock:
            queue = HandoffQueue(self.ws.queue_file)
            h = self._item(queue, id)
            if h.state != "withdrawn" or h.replaced_by is not None:
                raise ItemRefused(f"item {id} is not withdrawn by the author: it cannot be restored", "not_waiting")
            queue.unwithdraw(id, at=self._now())
            self._note_on(h)
            orig = queue.item(h.follows) if h.follows is not None else None
            if orig is not None and orig.waiting:
                queue.withdraw(orig.id, by=id, at=self._now())
                self._note_off(orig)
            self._inbox_changed()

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
            self._check_scenario(scenario)
            st = self._state(scenario)
            st.pop("pinned", None)
            _write_json(self.ws.state_file(scenario), st)

    def pinned(self, scenario: str) -> int | None:
        return self._state(scenario).get("pinned")

    # -- going live ---------------------------------------------------------
    def _set_draft_state(self, scenario: str, n: int, state: str) -> None:
        _write_json(self._draft_file(scenario, n),
                    {"verify": None, "reject": None, **self._draft_meta(scenario, n), "state": state})

    def _settle(self, scenario: str, n: int) -> str:
        """A going_live draft nothing is waiting for: main holds it, or has moved past it."""
        vs = self.versions(scenario)
        state = "live" if vs and vs[-1].draft == n else "superseded"
        self._set_draft_state(scenario, n, state)
        return state

    def _runtime(self, scenario: str) -> _Runtime:
        return self._runtimes.setdefault(scenario, _Runtime())

    def attach(self, scenario: str, runner, run_id: str | None = None) -> Callable[[], None]:
        """Follow `runner`, which runs `scenario`; the returned function detaches."""
        with self._lock:
            rt = self._runtime(scenario)
            vs = self.versions(scenario)
            if rt.runner is not None and rt.runner is not runner:
                self._release(scenario)  # the old runner will never apply its pending swap
                rt = self._runtime(scenario)
            rt.runner, rt.run_id = runner, run_id
            rt.running = next((v.n for v in reversed(vs) if v.load_version == runner.loaded.version), len(vs))

        def listener(report) -> None:
            # Runs on the runner's step thread: an ordinary step must never wait for
            # the lock (a verify or a go-live may hold it for seconds).
            if not report.swapped:
                return
            with self._lock:
                self._applied_if_pending(scenario, runner)
        unsubscribe = runner.subscribe(listener)

        def detach() -> None:
            unsubscribe()
            with self._lock:
                if self._runtime(scenario).runner is runner:
                    self._release(scenario)
                    # The runner is let go; status and incidents still name its run.
                    self._runtime(scenario).run_id = run_id
        return detach

    def _release(self, scenario: str) -> None:
        """Forget the attached runner; a go-live it was waiting for settles (main holds it)."""
        pending = self._runtime(scenario).pending
        self._runtimes[scenario] = _Runtime()
        if pending is not None and pending.draft is not None:
            self.draft(scenario, f"draft/{pending.draft}")

    def _applied_if_pending(self, scenario: str, runner) -> None:
        rt = self._runtime(scenario)
        if rt.pending is None or runner.loaded is not rt.pending.loaded or rt.runner is not runner:
            return
        pending, rt.pending = rt.pending, None
        rt.running = pending.version
        if pending.draft is not None:
            self._set_draft_state(scenario, pending.draft, "live")

    def _fetch_for(self, scenario: str, patch: Patch) -> None:
        """Install what the draft `patch` makes would ask for, when it changes that."""
        files = {_check_path(p): c.encode("utf-8") if isinstance(c, str) else c for p, c in patch.items()}
        asks = [files.get(f"{local.FOLDER}/{n}", ...) for n in (packages.REQUIREMENTS, packages.INSTALL)]
        if asks == [..., ...] or not self.trusted(scenario):
            return
        if not packages.names_any(asks[0] if isinstance(asks[0], bytes) else b"") and not isinstance(asks[1], bytes) \
                and packages.key(self.live_root(scenario)) is None:
            return      # it asks for nothing, as before
        cache = self.ws.cache_dir(scenario)
        with self._lock:
            repo = self._repo(scenario)
            made = repo.write_commit(files, repo.head(), {}, "packages")
            root = repo.export(made, cache / made)
        try:
            packages.install(self.ws.packages_dir(scenario), root)
        except packages.PackagesError as e:
            raise ProposeError(str(e)) from None
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def _target_commit(self, scenario: str, ref: str) -> tuple[str, int | None]:
        """The commit to publish and the draft it comes from, if any."""
        repo = self._repo(scenario)
        if m := _DRAFT_REF.fullmatch(ref):
            n = int(m.group(1))
            d = self.draft(scenario, ref)
            state = d.state
            if state == "rejected":
                raise StoreError(f"{ref} was rejected")
            if d.archived:
                raise StoreError(f"{ref} is in the archive: restore it first")
            if state == "going_live":
                raise StoreError(f"{ref} is going live")
            if (vs := repo.versions()) and vs[-1].draft == n:
                raise StoreError(f"{ref} is already live")
            commit = self._on_live(scenario, n)
            if repo.tree(commit) == repo.tree(repo.head()):
                raise StoreError(f"{ref} changes nothing: the live version already has its changes")
            return commit, n
        if m := re.fullmatch(r"v(\d+)", ref):
            n = int(m.group(1))
            old = self._commit_of(scenario, ref)
            vs = repo.versions()
            # a rollback repeats a version: it names the one first made, and one already live is not
            # made live again (the live version may itself be a rollback to it)
            root = vs[n - 1].same_as or n if 0 < n <= len(vs) else n
            if root == (vs[-1].same_as or vs[-1].n):
                raise StoreError(f"v{n} is already live")
            loaded = self._loaded(scenario, self._export(scenario, old))
            return repo.write_commit({}, old, {"Author-Kind": "author", "Reason": f"rollback to v{n}",
                                               "Load-Version": loaded.version, "Same-As": str(root)},
                                     f"Roll back to v{n}"), None
        raise StoreError(f"cannot go live with {ref}")

    def go_live(self, scenario: str, ref: str) -> LiveState:
        """Make `ref` (draft/<n> or v<n>) the live version. A running runner
        switches at its next safe point; a halted or absent one at once. A pin moves to
        the new version: going live is the author choosing what to hold."""
        try:
            root = self._export(scenario, self._shown(scenario, ref))
        except StoreError:
            root = None      # refused below, and said there
        if root is not None:
            self._fetch_packages(scenario, root)
        with self._lock:
            repo = self._repo(scenario)
            if paths := repo.dirty():
                raise DirtyRepo(paths)
            commit, draft = self._target_commit(scenario, ref)
            export = self._export(scenario, commit)
            loaded = self._loaded(scenario, export)
            repo.advance_main(commit)
            number = len(repo.versions())
            if self.pinned(scenario) is not None:
                _write_json(self.ws.state_file(scenario), {**self._state(scenario), "pinned": number})
            rt = self._runtime(scenario)
            if rt.pending is not None and rt.pending.draft is not None:
                if self.draft(scenario, f"draft/{rt.pending.draft}").state == "going_live":
                    self._set_draft_state(scenario, rt.pending.draft, "superseded")
            runner = rt.runner
            if runner is None:
                rt.pending = None
                if draft is not None:
                    self._set_draft_state(scenario, draft, "live")
                return self.live_state(scenario)
            rt.pending = _Pending(number, draft, loaded)
            if draft is not None:
                self._set_draft_state(scenario, draft, "going_live")
        # Narrow race, accepted: a step may apply an earlier pending swap between the
        # lock release above and this call; that draft then stays `superseded`.
        runner.request_swap(loaded)  # outside the lock: the listener takes it
        with self._lock:
            if runner.loaded is loaded:
                self._applied_if_pending(scenario, runner)
            return self.live_state(scenario)

    def _live_number(self, scenario: str, vs: list[Version] | None = None) -> int:
        """The version running, else the newest (`vs`: the scenario's, when the caller has them)."""
        rt = self._runtime(scenario)
        if rt.runner is not None and rt.running:
            return rt.running
        return len(self.versions(scenario) if vs is None else vs)

    def live_state(self, scenario: str) -> LiveState:
        with self._lock:
            rt = self._runtime(scenario)
            return LiveState(self._live_number(scenario), rt.pending.version if rt.pending else None, self.pinned(scenario))

    def load_live(self, scenario: str) -> LoadedScenario:
        return self.load(scenario, "live")

    # -- read side ----------------------------------------------------------
    def _version_number(self, scenario: str, load_version: str | None) -> int | None:
        if not load_version or scenario not in self.ws.scenario_ids():
            return None
        return next((v.n for v in reversed(self.versions(scenario)) if v.load_version == load_version), None)

    def status(self) -> list[ScenarioStatus]:
        with self._lock:
            out = []
            for sid in self._readable():
                rt = self._runtime(sid)
                last = decided = summary = None
                db = self.ws.read_run(rt.run_id) if rt.run_id else None
                if db is not None:
                    with db:
                        newest, n = db.newest(_DECIDED_WITHIN, full=True), db.totals()
                    if newest:
                        last = newest[-1]
                        decided = next((ln for ln in reversed(newest) if ln.get("decisions")), None)
                        summary = RunSummary(n["end_ms"] - n["start_ms"], n["stops"], n["dwell_ms"])
                out.append(ScenarioStatus(
                    sid, self.live_state(sid), rt.run_id or None,
                    last.get("status") if last else None, last.get("state") if last else None,
                    list(decided["decisions"]) if decided else [], summary,
                    self._repo(sid).source, self._repo(sid).trusted,
                    self.removing.has_bin(self._repo(sid).dir), self._has_code(sid)))
            return out

    def step(self, run: str, seq: int) -> StepView | None:
        with self._lock:
            if not RUN_ID.fullmatch(run):
                return None
            db = self.ws.read_run(run)
            if db is None:
                return None
            with db:
                line = db.find(seq)
            if line is None:
                return None
            m = re.fullmatch(r"(.+)-\d+", run)
            version = self._version_number(m.group(1), line.get("version")) if m else None
            frame = line.get("frame")
            return StepView(run, seq, line.get("state"), version, list(line.get("decisions") or []),
                            list(line.get("fired") or []), line.get("values"),
                            f"run/{run}/{frame}" if frame else None)

    def _pause_at(self, scenario: str, seq: int | None, kind: str, at_ms: int | None,
                  run: str | None = None) -> tuple[str, list[dict], int] | None:
        """The log line of this incident's pause: (run, the lines its
        story is told from, the line's index in them). A bundle
        that records its run belongs to that run only, attached or not. An older bundle records
        no run id, so the pause line is matched on seq, kind and time; a run that merely shares
        a seq does not match. The window is one-sided, 0 to 10 s after the bundle's own pause
        entry: both are stamped from the runner's one monotonic clock in the same step, and the
        log line is written after the bundle (the gap is the incident write and its prune I/O),
        so it is never earlier."""
        if run is None:   # an older bundle: only the attached run can be matched by time
            rt = self._runtimes.get(scenario)
            run = rt.run_id if rt is not None else None
        if (seq is None or at_ms is None or not isinstance(run, str)
                or not RUN_ID.fullmatch(run)):
            return None
        db = self.ws.read_run(run)
        if db is None:
            return None
        with db:
            hit = next((e["idx"] for e in db.pauses(seq, kind) if 0 <= e["t_ms"] - at_ms <= 10_000), None)
            if hit is None:
                return None
            first, last = db.around(hit)
            lines = list(db.lines(first, last))
        return run, lines, next(i for i, ln in enumerate(lines) if ln["idx"] == hit)

    def incident(self, id: str) -> IncidentView:
        with self._lock:
            d = self.ws.incident_dir(id)
            if d is None or not (d / "incident.json").is_file():
                raise UnknownIncident(f"no incident {id}")
            info = json.loads((d / "incident.json").read_text(encoding="utf-8"))
            ev = d / "evidence.json"
            evidence = json.loads(ev.read_text(encoding="utf-8")) if ev.is_file() else []
            seqs = sorted(int(p.stem) for p in (d / "frames").glob("*.png") if p.stem.isdigit()) \
                if (d / "frames").is_dir() else []
            kind = info.get("kind", "")
            pause_ms = next((e["t_ms"] for e in reversed(info.get("trace") or []) if e.get("kind") == "pause"), None)
            scenario, run = self.ws.incident_owner(id)
            found = self._pause_at(scenario, seqs[-1] if seqs else None, kind, pause_ms,
                                   run if info.get("run") else None)
            after, story = [], []
            if found is not None:
                run, lines, at = found
                after = [f"run/{run}/{ln['frame']}" for ln in lines[at + 1:] if ln.get("frame")][:5]
                story = incident_story(lines, at, run, info.get("trace") or [])
                for st in story:   # a step the run kept no frame of may be in the bundle
                    if st["frame"] is None and st["seq"] in seqs:
                        st["frame"] = f"incident/{id}/{st['seq']}"
            return IncidentView(
                id, kind, info.get("reason", ""), info.get("state"), info.get("expected"),
                [f"incident/{id}/{s}" for s in seqs], after,
                evidence, list(info.get("trace") or []), info.get("scenario_version", ""),
                self._version_number(scenario, info.get("scenario_version")),
                dict(info.get("nodes") or {}), read_feedback(d), info.get("mode"), story)

    def scenario(self, id: str, ref: str = "live") -> ScenarioView:
        with self._lock:
            commit = self._shown(id, ref)
            read = self._views.pop((id, commit), None)   # (a commit never changes: parsed once)
            if read is None:
                file = self._scenario_file(self._export(id, commit))
                s = load_scenario(file).scenario
                read = (file.read_text(encoding="utf-8"), s.model_dump(by_alias=True, exclude_defaults=True),
                        [(name, e.id, e.expect.state) for name, st in s.states.items()
                         for e in st.events if e.expect is not None])
                while len(self._views) >= 8:
                    del self._views[next(iter(self._views))]
            self._views[id, commit] = read
            text, graph, edges = read
            return ScenarioView(id, ref, text, copy.deepcopy(graph), list(edges))

    def marks(self, scenario: str, template: str) -> list[MarkView]:
        with self._lock:
            self._check_scenario(scenario)
            found = MarkSet(self.ws.marks_dir(scenario) / template).list()
            if not found:
                return []
            bar = None
            try:
                loaded = self.look(scenario)
                templates = loaded.templates.get(template)
                # the bar of the first match node on this template (each node shows its own)
                bar = next((p.threshold for _, _, p in _matches(loaded) if p.template == template), None)
            except (StoreError, ScenarioError, OSError):  # live will not load: no scores, marks still listed
                templates = None
            out = []
            for s in found:
                score = None
                if templates is not None:
                    try:
                        image = read_image(s.frame_file)
                        x, y, w, h = s.box
                        x0, y0 = max(0, x - 8), max(0, y - 8)
                        best = best_match(image[y0:y + h + 8, x0:x + w + 8], templates)
                        score = None if isinstance(best, str) else best[0]
                    except (OSError, ValueError, cv2.error):  # an unreadable or odd frame costs only its own score
                        score = None
                out.append(MarkView(s, score, bar))
            return out

    def pending(self, scenario: str | None = None) -> list[PendingItem]:
        """The drafts waiting for the author, of every scenario or of one (which reads no other)."""
        with self._lock:
            items = [PendingItem(sid, d) for sid in (self._readable() if scenario is None else [scenario])
                     for d in self.drafts(sid)
                     if d.state in ("pending", "going_live")]
            return sorted(items, key=lambda i: i.draft.n, reverse=True)

    # -- verify -------------------------------------------------------------
    def verify(self, scenario: str, ref: str, since: int | None = None, max_frames: int = 200) -> VerifyResult:
        """Replay the author's marks and the recorded frames through `ref` and the live
        version. Stores the result on the draft; never runs a game, never goes live."""
        self.need_trust(scenario)
        with self._lock:
            n = self.draft(scenario, ref).n
            if since is None:
                since = self.pinned(scenario) or 1
            repo = self._repo(scenario)
            ran_on = repo.tree(repo.head())
        # The replay takes seconds and reads only immutable versions: outside the lock.
        result = run_verify(self, scenario, ref, since, max_frames)
        with self._lock:
            # Only the verify field: the stored state may have changed meanwhile, and the state
            # draft() reads is computed (a stored `live` reads `superseded` once replaced).
            _write_json(self._draft_file(scenario, n),
                        {"state": "pending", "reject": None, **self._draft_meta(scenario, n),
                         "verify": to_json(result), "verified_on": ran_on})
            return result
