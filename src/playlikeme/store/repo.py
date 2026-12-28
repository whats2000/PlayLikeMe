# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""One git repo per scenario. Drafts are written with plumbing only, so the
working tree always equals the live version on main."""
import io
import os
import re
import shutil
import tarfile
import time
import uuid
from collections.abc import Iterable
from fnmatch import fnmatchcase
from importlib import resources
from string import Template
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yaml

from playlikeme.scenario.load import load_scenario
from playlikeme.store.git import INSTALL_TEMPLATE, SPARSE_CONFIG, Git, StoreBroken, StoreError
from playlikeme.store.records import cloned_from, ensure_excluded

TRAILER_KEYS = ("Author-Kind", "Author-Name", "Reason", "Load-Version", "Draft", "Incident", "Same-As")
_INDEX = "plm-index-"          # a commit's own index, in the repository's .git while it is made
_INDEX_STALE_S = 24 * 3600   # one this old was left by a crash
# the reason a rollback written before Same-As existed gave
_ROLLBACK = re.compile(r"rollback to v(\d+)")
# in a repository's own config: where an installed scenario came from, and whether it may act
SOURCE_KEY, TRUSTED_KEY = "playlikeme.source", "playlikeme.trusted"
BY_HAND_KEY = "playlikeme.byhand"     # cloned into the folder with git, not installed from the panel
_MERGE_GIT = (2, 40)   # the first git whose merge-tree takes --merge-base
# a full object id (SHA-1 or SHA-256): what it names never changes
_OBJECT_ID = re.compile(r"[0-9a-f]{40}|[0-9a-f]{64}")

_SPARSE = Path("info") / "sparse-checkout"
_LEFT_OUT = [ln[1:].casefold() for ln in (INSTALL_TEMPLATE / _SPARSE).read_text(encoding="utf-8").splitlines()
             if ln.startswith("!")]


def for_an_agent(path: str) -> bool:
    """Whether a coding agent would take the file at `path` (POSIX) as instructions or settings."""
    return any(fnmatchcase(part, name) for part in path.casefold().split("/") for name in _LEFT_OUT)


@dataclass(frozen=True)
class Version:
    n: int
    commit: str
    author_kind: str
    author_name: str
    reason: str
    load_version: str | None
    draft: int | None
    at: str | None = None  # when it was made, ISO 8601 with its UTC offset
    same_as: int | None = None  # a rollback: the version it repeats (never itself a rollback)


def _when(header: str) -> str | None:
    """The committer time of a raw commit header, as ISO 8601."""
    for line in header.splitlines():
        if line.startswith("committer "):
            try:
                ts, tz = line.rsplit(" ", 2)[1:]
                sign = -1 if tz[0] == "-" else 1
                offset = timedelta(hours=int(tz[1:3]), minutes=int(tz[3:5])) * sign
                return datetime.fromtimestamp(int(ts), timezone(offset)).isoformat()
            except (ValueError, IndexError):
                return None
    return None


def _message(subject: str, trailers: dict[str, str]) -> bytes:
    lines = [subject.replace("\n", " ").strip() or "update", ""]
    for k, v in trailers.items():
        lines.append(f"{k}: {' '.join(str(v).split())}")
    return ("\n".join(lines) + "\n").encode("utf-8")


def posix_path(path: str) -> str:
    """A repo-relative POSIX path, or StoreError if it points outside."""
    p = path.replace("\\", "/")
    parts = p.split("/")
    if p.startswith("/") or ".." in parts or (parts[0].endswith(":") and len(parts[0]) == 2) or not p:
        raise StoreError(f"not a path inside the scenario: {path}")
    return "/".join(x for x in parts if x not in ("", "."))


def _parse_trailers(message: str) -> dict[str, str]:
    out: dict[str, str] = {}
    _, _, body = message.partition("\n\n")
    for line in body.splitlines():
        k, sep, v = line.partition(": ")
        if sep and k in TRAILER_KEYS:
            out[k] = v
    return out


def is_trusted(dir: Path) -> bool:
    """Whether the scenario in `dir` may run, asked without opening it: nothing is written, and one a
    person just cloned, which no engine has seen, is not trusted yet."""
    dir = Path(dir)
    if not (dir / ".git").exists():
        return True
    repo = ScenarioRepo(dir, Git())
    repo._read_config()
    return repo.trusted if repo.source is not None else cloned_from(dir) is None


class ScenarioRepo:
    def __init__(self, dir: Path, git: Git):
        self.dir = Path(dir)
        self.id = self.dir.name
        self.git = git
        # Commit objects by id. A commit never changes, so each is read from git once: listing
        # the versions then costs one rev-list, not one cat-file per version per call.
        self._commits: dict[str, str] = {}
        self.main = "refs/heads/main"        # a cloned one may call it anything
        self.origin: str | None = None       # its remote
        self.source: str | None = None       # the address it came from; None: made here
        self.trusted = True                  # False: from somewhere else, and it does not run yet
        self.by_hand = False                 # a person cloned it themselves: its files are left alone

    @classmethod
    def open(cls, dir: Path, git: Git, reason: str = "imported") -> "ScenarioRepo":
        repo = cls(dir, git)
        if not (repo.dir / ".git").exists():
            repo._g("init", "-b", "main")
        else:
            repo._came_from()   # before the next line, which says that the engine was here
        ensure_excluded(repo.dir)   # what the engine records there is never part of a version
        repo._configure()
        repo._read_config()
        if repo.source is not None and not repo.by_hand:
            repo._leave_out()
        if not repo._s("rev-parse", "-q", "--verify", repo.main, ok=(0, 1)):
            repo._import(reason)   # nothing committed yet
        return repo

    def _read_config(self) -> None:
        self.main = self._s("symbolic-ref", "-q", "HEAD", ok=(0, 1)) or self.main
        out = self._g("config", "--local", "-z", "--get-regexp", r"^(remote\.origin\.url|playlikeme\..*)$",
                      ok=(0, 1)).decode("utf-8")
        kept = dict(x.partition("\n")[::2] for x in out.split("\0") if x)
        self.origin, self.source = kept.get("remote.origin.url"), kept.get(SOURCE_KEY)
        self.trusted = self.source is None or kept.get(TRUSTED_KEY) == "true"
        self.by_hand = kept.get(BY_HAND_KEY) == "true"

    def _came_from(self) -> None:
        """One a person cloned into the folder with git is someone else's too: asked about once."""
        address = cloned_from(self.dir)
        if address is None or self._s("config", "--local", "--get", SOURCE_KEY, ok=(0, 1)):
            return
        self._g("config", TRUSTED_KEY, "false")
        self._g("config", BY_HAND_KEY, "true")
        self._g("config", SOURCE_KEY, address)      # last: this one is what makes it count

    def _leave_out(self) -> None:
        """Takes the files meant for a coding agent out of a scenario installed before they were
        left out, or by a version that knew fewer of them. A new install has nothing to do here."""
        want, kept = (INSTALL_TEMPLATE / _SPARSE).read_bytes(), self.dir / ".git" / _SPARSE
        if kept.is_file() and kept.read_bytes() == want:
            return
        for c in SPARSE_CONFIG:
            self._g("config", *c.split("=", 1))
        kept.parent.mkdir(exist_ok=True)
        kept.write_bytes(want)
        try:
            self._g("read-tree", "-m", "-u", "HEAD")
        except StoreError:
            kept.unlink()   # tried again the next time it is opened
            raise
        cache = self.dir / ".plm" / "cache"
        for p in [p for p in cache.rglob("*") if p.is_file() and for_an_agent(p.relative_to(cache).as_posix())]:
            p.unlink()

    def trust(self, trusted: bool) -> None:
        self._g("config", TRUSTED_KEY, "true" if trusted else "false")
        self.trusted = trusted

    def _g(self, *args: str, **kw) -> bytes:
        return self.git.run(self.dir, *args, **kw)

    def _s(self, *args: str, **kw) -> str:
        return self._g(*args, **kw).decode("utf-8").strip()

    def _configure(self) -> None:
        self._g("config", "core.autocrlf", "false")
        self._g("config", "commit.gpgsign", "false")

    def _import(self, reason: str) -> None:
        trailers = {"Author-Kind": "author", "Reason": reason}
        try:
            trailers["Load-Version"] = load_scenario(self.dir / self.scenario_file()).version
        except Exception:
            pass  # import never validates
        self._from_template()
        self._g("add", "-A")
        tree = self._s("write-tree")
        commit = self._s("commit-tree", tree, "-F", "-",
                         input=_message("Import scenario" if reason == "imported" else "New scenario", trailers))
        self._g("update-ref", self.main, commit)
        self._g("reset", "--hard", self.main)

    def _from_template(self) -> None:
        """The files every scenario repository starts with (`scenario_template/`), each one the
        folder does not have yet: what a reader of the repository needs to know it is a scenario
        and where to run it. `$name`, `$id` and `$file` in them are this scenario's."""
        try:
            file = self.scenario_file()
        except StoreError:
            file = "scenario.yaml"
        name = self.id
        try:
            name = str((yaml.safe_load((self.dir / file).read_text(encoding="utf-8")) or {}).get("name") or name)
        except Exception:
            pass  # import never validates: the folder's name will do
        values = {"name": name, "id": self.id, "file": file}
        for t in resources.files("playlikeme.store").joinpath("scenario_template").iterdir():
            if not t.is_file() or any(p.name.casefold() == t.name.casefold() for p in self.dir.iterdir()):
                continue
            text = Template(t.read_text(encoding="utf-8")).safe_substitute(values)
            (self.dir / t.name).write_text(text, encoding="utf-8", newline="\n")

    def scenario_file(self) -> str:
        found = sorted(p.name for p in self.dir.glob("*.yaml") if p.is_file())
        if not found:
            raise StoreError(f"{self.id}: no scenario .yaml file at the top level")
        if len(found) > 1:
            raise StoreError(f"{self.id}: more than one scenario file: " + ", ".join(found))
        return found[0]

    def head(self) -> str:
        return self._s("rev-parse", self.main)

    def versions(self) -> list[Version]:
        out = []
        commits = self._s("rev-list", "--first-parent", "--reverse", self.main).split()
        self._read_commits(commits)
        for n, c in enumerate(commits, 1):
            header, _, message = self._commit(c).partition("\n\n")
            t = _parse_trailers("\n\n" + message)
            draft = t.get("Draft")
            same = t.get("Same-As")
            if same is None and not draft and (m := _ROLLBACK.fullmatch(t.get("Reason", ""))):
                same = m.group(1)   # written before Same-As: the reason names it
            same_as = int(same) if same and same.isdigit() and 0 < int(same) < n else None
            if same_as is not None:
                same_as = out[same_as - 1].same_as or same_as   # the version first made
            # (a commit made with git itself says nothing: a person made it)
            kind = "agent" if t.get("Author-Kind") == "agent" else "author"
            out.append(Version(n, c, kind, t.get("Author-Name", ""),
                               t.get("Reason", ""), t.get("Load-Version"),
                               int(draft) if draft and draft.isdigit() else None, _when(header), same_as))
        return out

    def _new_index(self) -> Path:
        """Where git may write the index of one commit (git creates it). What a crash left goes."""
        folder = Path(self._s("rev-parse", "--absolute-git-dir"))
        for p in folder.glob(f"{_INDEX}*"):
            try:
                if time.time() - p.stat().st_mtime > _INDEX_STALE_S:
                    p.unlink()
            except OSError:
                pass   # another writer took it, or it is held open: the next commit tries again
        return folder / f"{_INDEX}{uuid.uuid4().hex}"

    def write_commit(self, files: dict[str, bytes | None], base: str,
                     trailers: dict[str, str], subject: str) -> str:
        idx = self._new_index()
        env = {"GIT_INDEX_FILE": str(idx)}
        try:
            self._g("read-tree", base, env=env)
            for raw, data in files.items():
                path = posix_path(raw)
                if data is None:
                    self._g("update-index", "--force-remove", "--", path, env=env)
                else:
                    sha = self._s("hash-object", "-w", "--stdin", input=data, env=env)
                    self._g("update-index", "--add", "--cacheinfo", f"100644,{sha},{path}", env=env)
            tree = self._s("write-tree", env=env)
        finally:
            idx.unlink(missing_ok=True)
        return self.commit_tree(tree, base, trailers, subject)

    def set_ref(self, name: str, commit: str) -> None:
        self._g("update-ref", name, commit)

    def refs(self, prefix: str) -> dict[str, str]:
        out = {}
        for line in self._s("for-each-ref", "--format=%(refname) %(objectname)", prefix).splitlines():
            name, _, sha = line.partition(" ")
            out[name] = sha
        return out

    def _header(self, commit: str, name: str) -> str | None:
        """The first `name` line of a commit's header."""
        lines = self._commit(commit).partition("\n\n")[0].splitlines()
        return next((ln.split()[1] for ln in lines if ln.startswith(name + " ")), None)

    def tree(self, commit: str) -> str:
        return self._header(commit, "tree")

    def parent(self, commit: str) -> str | None:
        return self._header(commit, "parent")

    def merge(self, commit: str, onto: str) -> tuple[str, list[str]]:
        """What `commit` changed against its parent, applied to `onto`: the tree, and the files
        both changed in the same place (then the tree is of no use). No file on disk is touched.
        Renames are not looked for: two pictures that resemble each other are two files."""
        try:
            out = self._g("-c", "merge.renames=false", "merge-tree", "--write-tree", "--no-messages",
                          "--name-only", "-z", f"--merge-base={self.parent(commit)}", onto, commit, ok=(0, 1))
        except StoreBroken:
            if self._git_version() < _MERGE_GIT:
                raise StoreError("git {}.{} or newer is needed to put a draft on a newer version".format(*_MERGE_GIT)) from None
            raise
        tree, *files = out.decode("utf-8").rstrip("\0").split("\0")
        if not _OBJECT_ID.fullmatch(tree):
            raise StoreBroken("git merge-tree gave no result")
        return tree, sorted(set(files))

    def _git_version(self) -> tuple[int, int]:
        m = re.search(r"(\d+)\.(\d+)", self._s("version"))
        return (int(m.group(1)), int(m.group(2))) if m else (0, 0)

    def commit_tree(self, tree: str, parent: str, trailers: dict[str, str], subject: str) -> str:
        return self._s("commit-tree", tree, "-p", parent, "-F", "-", input=_message(subject, trailers))

    def _commit(self, commit: str) -> str:
        """The commit object `commit` (a full id) names, as text."""
        raw = self._commits.get(commit)
        if raw is None:
            raw = self._g("cat-file", "commit", commit).decode("utf-8")
            if _OBJECT_ID.fullmatch(commit):   # a name (a ref) may move; an id never does
                self._commits[commit] = raw
        return raw

    def _read_commits(self, commits: Iterable[str]) -> None:
        """Read the commit objects `commits` (full ids) not read yet, with one git process for all
        of them: a process each made the first look at a scenario with many versions slow."""
        want = [c for c in dict.fromkeys(commits) if c not in self._commits and _OBJECT_ID.fullmatch(c)]
        if len(want) < 2:
            return   # `_commit` reads one
        out = self._g("cat-file", "--batch", input="".join(f"{c}\n" for c in want).encode())
        at = 0
        while at < len(out):   # "<id> commit <size>\n<object>\n"
            end = out.index(b"\n", at)
            head = out[at:end].split()
            at = end + 1
            if len(head) != 3:   # "<id> missing": `_commit` says what is wrong with it
                continue
            size = int(head[2])
            if head[1] == b"commit":
                self._commits[head[0].decode()] = out[at:at + size].decode("utf-8")
            at += size + 1

    def _commit_message(self, commit: str) -> str:
        return self._commit(commit).partition("\n\n")[2]

    def subject(self, commit: str) -> str:
        return self._commit_message(commit).partition("\n")[0]

    def trailers(self, commit: str) -> dict[str, str]:
        return _parse_trailers("\n\n" + self._commit_message(commit))

    def export(self, commit: str, dest: Path) -> Path:
        dest = Path(dest)
        if dest.is_dir():
            return dest
        data = self._g("archive", "--format=tar", commit)
        # A temp dir of its own per call: concurrent exports of one commit never share one,
        # and `dest` appears only by the rename, complete.
        tmp = dest.with_name(f"{dest.name}.tmp-{uuid.uuid4().hex}")
        tmp.mkdir(parents=True)
        try:
            with tarfile.open(fileobj=io.BytesIO(data)) as tf:
                tf.extractall(tmp, filter="data", members=[
                    m for m in tf if self.source is None or self.by_hand or not for_an_agent(m.name)])
            os.replace(tmp, dest)
        except OSError:
            shutil.rmtree(tmp, ignore_errors=True)  # lost a race to another export
            if not dest.is_dir():
                raise
        except BaseException:
            shutil.rmtree(tmp, ignore_errors=True)
            raise
        return dest

    def has_folder(self, commit: str, folder: str) -> bool:
        """Whether the version has files in `folder`."""
        return bool(self._g("ls-tree", commit, f"{folder}/").strip())

    def dirty(self) -> list[str]:
        out = self._g("status", "--porcelain", "-z").decode("utf-8")
        paths = []
        parts = out.split("\0")
        i = 0
        while i < len(parts):
            e = parts[i]
            i += 1
            if len(e) > 3:
                paths.append(e[3:])
                if e[0] in "RC":
                    i += 1  # the source path follows
        return paths

    def parent_version(self, commit: str, versions: list[Version] | None = None) -> int | None:
        """The version number of the commit's first parent, if it is on main (`versions`: main's,
        when the caller has them)."""
        parent = self.parent(commit)
        if parent is None:
            return None
        return next((v.n for v in (self.versions() if versions is None else versions) if v.commit == parent), None)

    def set_draft(self, n: int, commit: str) -> None:
        self.set_ref(f"refs/heads/draft/{n}", commit)

    def draft_commit(self, n: int) -> str | None:
        return self.refs(f"refs/heads/draft/{n}").get(f"refs/heads/draft/{n}")

    def draft_commits(self) -> dict[int, str]:
        """Every draft's commit, by its number, in order."""
        prefix = "refs/heads/draft/"
        found = dict(sorted((int(name[len(prefix):]), sha) for name, sha in self.refs(prefix).items()
                            if name[len(prefix):].isdigit()))
        self._read_commits(found.values())
        return found

    def delete_draft(self, n: int) -> None:
        self._g("update-ref", "-d", f"refs/heads/draft/{n}")

    def gc_auto(self) -> None:
        """Let git pack and prune what no ref holds any more, when it judges it worth it."""
        self._g("gc", "--auto", "--quiet")

    def draft_numbers(self) -> list[int]:
        return list(self.draft_commits())

    def advance_main(self, commit: str) -> None:
        head = self.head()
        parents = self._s("rev-list", "--parents", "-n", "1", commit).split()[1:]
        if parents == [head]:
            new = commit
        else:
            body = self._commit_message(commit)
            new = self._s("commit-tree", self.tree(commit), "-p", head, "-F", "-",
                          input=body.encode("utf-8"))
        # The files on disk first, the version second: if the files cannot be written (one
        # held open by another program), main has not moved and the tree is put back.
        try:
            self._g("read-tree", "-u", "--reset", new)
        except StoreError:
            try:
                self._g("read-tree", "-u", "--reset", head)
            except StoreError:
                pass  # left as it was; the next go-live reports what is out of step
            raise StoreError("could not write the scenario's files (is one open in another program?); "
                             "nothing went live") from None
        self._g("update-ref", self.main, new, head)
