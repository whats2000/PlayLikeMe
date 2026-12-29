# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The daemon restarting itself on the version now on disk, and the live run carrying on.

``POST /api/restart`` claims the restart, answers 202, and then (off the request) stops the
live runs at their next step with the stop reason ``restart``, writes ``restart.json`` for
the one that was going, and asks the server to exit. ``serve.run`` spawns the new process
once the old one has let go of the port and the lock. The new process reads ``restart.json``
at start-up, deletes it first (a crash loop must not repeat it), and starts the run again.
"""
import json
import logging
import os
import subprocess
import sys
import threading
from collections.abc import Callable
from pathlib import Path

from playlikeme.engine.runner import Mode
from playlikeme.files import swap_in

log = logging.getLogger(__name__)

RESTART_NAME = "restart.json"
_BREAKAWAY = getattr(subprocess, "CREATE_BREAKAWAY_FROM_JOB", 0)


class AlreadyRestarting(Exception):
    pass


def spawn_self() -> None:
    """Start this daemon again: the same interpreter, arguments, folder and environment (so the
    same port, workspace, UI folder and token). The child keeps the console and standard streams
    it inherits and outlives this process. A function of its own so a test can replace it."""
    orig = getattr(sys, "orig_argv", None)
    argv = [sys.executable, *(orig[1:] if orig else sys.argv)]
    kw = dict(cwd=os.getcwd(), env=os.environ.copy(), close_fds=True)
    if sys.platform == "win32" and _BREAKAWAY:
        try:   # leave a job object that would end the child with its parent, where one allows it
            subprocess.Popen(argv, creationflags=_BREAKAWAY, **kw)
            return
        except OSError:
            pass   # the job does not allow breakaway: start it inside, as it is
    subprocess.Popen(argv, **kw)


class Restart:
    """One restart per process: the daemon that has started one only ends. `exit` asks the server
    to stop; `serve.run` sets it once the server exists."""

    def __init__(self, workspace: Path, exit: Callable[[], None] | None = None,
                 spawn: Callable[[], None] | None = None):
        self.workspace = Path(workspace)
        self.exit = exit or (lambda: None)
        self._spawn = spawn
        self._lock = threading.Lock()
        self.requested = False
        self.exiting = threading.Event()    # the runs are stopped, restart.json written: the server is told to end
        self.finished = threading.Event()   # and it has been told

    def spawn(self) -> None:
        (self._spawn or spawn_self)()

    def claim(self) -> None:
        with self._lock:
            if self.requested:
                raise AlreadyRestarting("the daemon is already restarting")
            self.requested = True

    def go(self, host, chrome) -> None:
        """Do the restart on a thread of its own: the request that asked has been answered."""
        threading.Thread(target=self._go, args=(host, chrome), name="playlikeme-restart",
                         daemon=True).start()

    def _go(self, host, chrome) -> None:
        try:
            going = host.stop_for_restart() if host is not None else []
            if going:
                if len(going) > 1:
                    log.warning("restarting with %d live runs going; only %s continues", len(going), going[0]["run"])
                self._write({**{k: going[0][k] for k in ("scenario", "mode", "tab")},
                             "chrome_port": chrome.value, "run": going[0]["run"]})
        except Exception:
            log.exception("could not stop the runs for the restart")
        finally:
            try:
                self.exiting.set()
                self.exit()
            finally:
                self.finished.set()

    def _write(self, note: dict) -> None:
        path = self.workspace / RESTART_NAME
        tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
        try:
            tmp.write_text(json.dumps(note), encoding="utf-8")
            swap_in(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def resume(workspace: Path, host, chrome) -> str | None:
    """At start-up: carry on the run a restart stopped. ``restart.json`` is deleted before
    anything is tried; one that cannot be used is dropped with a line in the log. Answers the new
    run's id, or None when there was nothing to continue."""
    path = Path(workspace) / RESTART_NAME
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError:
        return None
    try:
        path.unlink()
    except OSError:
        log.warning("could not delete %s; not continuing the run", path)
        return None
    try:
        note = json.loads(raw)
        scenario, mode, tab, previous = (note[k] for k in ("scenario", "mode", "tab", "run"))
        port = note.get("chrome_port")
        if not all(isinstance(x, str) and x for x in (scenario, mode, tab, previous)):
            raise ValueError("a field is not text")
        Mode(mode)
    except (ValueError, KeyError, TypeError) as e:
        log.warning("%s was not usable (%s); not continuing", RESTART_NAME, e)
        return None
    if isinstance(port, int) and not isinstance(port, bool) and port > 0:
        chrome.set(port)   # the port the run had, for this start only (not saved)
    try:
        run = host.start(scenario, tab, mode, continues=previous)
    except Exception as e:   # a scenario that is gone, a store that is broken: the daemon still starts
        log.warning("could not continue %s after the restart: %s", previous, e)
        return None
    log.info("run %s continues %s after a restart", run, previous)
    return run
