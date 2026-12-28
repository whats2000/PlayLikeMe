# PlayLikeMe - store
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A thin wrapper over the git CLI. Nothing else in the package spawns git."""
import os
import re
import signal
import subprocess
import sys
import threading
from pathlib import Path

# Who a version is by when git knows no one: a person's own `user.name` and `user.email` (the
# scenario's config, else their global one) come first, so a scenario they share is theirs.
IDENTITY = {
    "GIT_AUTHOR_NAME": "PlayLikeMe", "GIT_AUTHOR_EMAIL": "playlikeme@localhost",
    "GIT_COMMITTER_NAME": "PlayLikeMe", "GIT_COMMITTER_EMAIL": "playlikeme@localhost",
}
# the commands that make a commit, and so need someone to be by
_COMMITS = {"commit-tree"}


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


class CloneCancelled(StoreError):
    pass


# What a clone may speak, wherever an address or a redirect sends it: never a local path, and never
# git's `ext::`, which runs a command.
CLONE_PROTOCOLS = "https:ssh"
_MISSING = re.compile(r"not found|does not exist|does not appear to be a git repository|could not read|"
                      r"authentication failed|permission denied|access denied|could not resolve host|"
                      r"host key verification failed|returned error: 40[134]", re.IGNORECASE)
# Set on the new repository too. No link in it is made a link (one could point out of the folder),
# and a transfer that stands still for a minute is given up.
_CLONE_CONFIG = ("core.autocrlf=false", "core.symlinks=false", "core.longpaths=true",
                 "http.lowSpeedLimit=100", "http.lowSpeedTime=60")


# What the .git of an installed scenario starts with: only the list of files git never writes to
# the folder (they stay in the history, so a version still merges with its remote).
INSTALL_TEMPLATE = Path(__file__).parent / "install_template"
SPARSE_CONFIG = ("core.sparseCheckout=true", "core.sparseCheckoutCone=false")


class CloneFailed(StoreError):
    """`missing`: nothing is at the address, or this person may not read it."""
    def __init__(self, said: str):
        lines = [ln.strip() for ln in said.splitlines() if ln.strip()]
        self.missing = bool(_MISSING.search(said))
        super().__init__(lines[-1] if lines else "git clone failed")


def end_tree(p: subprocess.Popen) -> None:
    """End a process and all it started: `git clone` leaves the transfer to programs of its own."""
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
    else:
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    p.kill()


class Git:
    def __init__(self, exe: str = "git"):
        self.exe = exe

    def run(self, repo: Path, *args: str, input: bytes | None = None,
            env: dict | None = None, ok: tuple[int, ...] = (0,)) -> bytes:
        full = {k: v for k, v in os.environ.items() if k not in _STRAY}
        full["GIT_CONFIG_NOSYSTEM"] = "1"
        if args and args[0] in _COMMITS and not self._known(repo, full):
            full.update(IDENTITY)
        full.update(env or {})
        try:
            p = subprocess.run([self.exe, *args], cwd=str(repo), input=input,
                               capture_output=True, env=full)
        except (FileNotFoundError, NotADirectoryError):
            if not Path(repo).is_dir():      # deleted while it was being read
                raise StoreError(f"{Path(repo).name} is not there any more") from None
            raise GitMissing("git is not installed or not on PATH") from None
        if p.returncode not in ok:
            msg = p.stderr.decode("utf-8", "replace").strip()
            raise StoreBroken(f"git {args[0]} failed: {msg}")
        return p.stdout

    def _known(self, repo: Path, env: dict) -> bool:
        """Whether git has a name and an email for the person, in the repository's config or theirs."""
        for key in ("user.name", "user.email"):
            p = subprocess.run([self.exe, "config", "--get", key], cwd=str(repo), capture_output=True, env=env)
            if p.returncode != 0 or not p.stdout.strip():
                return False
        return True

    def clone(self, address: str, dest: Path, cancel: threading.Event) -> None:
        """Clone `address` into the new folder `dest` until done or `cancel` is set. Signing in is
        git's own (its credential helper, the ssh agent); it never asks on the daemon's console.
        No hook of any kind is put in the repository, submodules stay out, and files meant for a
        coding agent are never written (INSTALL_TEMPLATE)."""
        env = {k: v for k, v in os.environ.items() if k not in _STRAY}
        # (the system's git config counts here: on Windows it names the certificates and the helper)
        env.update(GIT_ALLOW_PROTOCOL=CLONE_PROTOCOLS, GIT_TERMINAL_PROMPT="0", LC_ALL="C")
        if not env.get("GIT_SSH") and not env.get("GIT_SSH_COMMAND"):
            own = self.run(Path(dest).parent, "config", "--get", "core.sshCommand", ok=(0, 1)).decode().strip()
            env["GIT_SSH_COMMAND"] = f"{own or 'ssh'} -oBatchMode=yes"
        args = [self.exe, "clone", "--quiet", f"--template={INSTALL_TEMPLATE}", "--no-recurse-submodules",
                *(x for c in _CLONE_CONFIG + SPARSE_CONFIG for x in ("-c", c)), "--", address, str(dest)]
        try:
            p = subprocess.Popen(args, cwd=str(Path(dest).parent), env=env, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                                 start_new_session=sys.platform != "win32")
        except FileNotFoundError:
            raise GitMissing("git is not installed or not on PATH") from None
        while True:
            try:
                _, err = p.communicate(timeout=0.1)
                break
            except subprocess.TimeoutExpired:
                if cancel.is_set():
                    end_tree(p)
                    p.communicate()
                    raise CloneCancelled("cancelled") from None
            except BaseException:
                end_tree(p)
                raise
        if cancel.is_set():
            raise CloneCancelled("cancelled")
        if p.returncode != 0:
            raise CloneFailed(err.decode("utf-8", "replace"))
