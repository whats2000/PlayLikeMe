# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A thin wrapper over the git CLI. Nothing else in the package spawns git."""
import os
import subprocess
from pathlib import Path

IDENTITY = {
    "GIT_AUTHOR_NAME": "PlayLikeMe", "GIT_AUTHOR_EMAIL": "playlikeme@localhost",
    "GIT_COMMITTER_NAME": "PlayLikeMe", "GIT_COMMITTER_EMAIL": "playlikeme@localhost",
}


# Inherited from a hook or another tool, these would point git at a different repo.
_STRAY = {"GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR",
          "GIT_OBJECT_DIRECTORY", "GIT_NAMESPACE"}


class StoreError(Exception):
    pass


class GitMissing(StoreError):
    pass


class StoreBroken(StoreError):
    """The store's own machinery failed: not something the caller asked wrongly."""


class DirtyRepo(StoreError):
    def __init__(self, paths: list[str]):
        self.paths = list(paths)
        super().__init__("uncommitted changes in: " + ", ".join(self.paths))


class DraftConflict(StoreError):
    """A draft and a version newer than the one it was made from do not go together."""
    def __init__(self, ref: str, paths: list[str], why: str | None = None):
        self.ref = ref
        self.paths = list(paths)
        what = (f"{ref} does not work with the live version ({why})" if why else
                f"{ref} and a newer version changed the same part of: " + ", ".join(self.paths))
        super().__init__(f"{what}; propose it again from the live version")


class Git:
    def __init__(self, exe: str = "git"):
        self.exe = exe

    def run(self, repo: Path, *args: str, input: bytes | None = None,
            env: dict | None = None, ok: tuple[int, ...] = (0,)) -> bytes:
        full = {k: v for k, v in os.environ.items() if k not in _STRAY}
        full.update(IDENTITY)
        full["GIT_CONFIG_NOSYSTEM"] = "1"
        full.update(env or {})
        try:
            p = subprocess.run([self.exe, *args], cwd=str(repo), input=input,
                               capture_output=True, env=full)
        except FileNotFoundError:
            raise GitMissing("git is not installed or not on PATH") from None
        if p.returncode not in ok:
            msg = p.stderr.decode("utf-8", "replace").strip()
            raise StoreBroken(f"git {args[0]} failed: {msg}")
        return p.stdout
