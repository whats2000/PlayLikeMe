# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""``playlikeme serve``: one local daemon for the panel and the agent."""
import contextlib
import json
import logging
import logging.handlers
import os
import secrets
import shutil
import socket
import sys
import threading
import time
from collections.abc import Callable
from functools import partial
from pathlib import Path

from playlikeme.daemon import banner
from playlikeme.daemon.errors import NO_GIT
from playlikeme.files import swap_in
from playlikeme.store.janitor import Janitor

LOCK_NAME = "daemon.json"
TOKEN_NAME = "token"
LOG_NAME = "daemon.log"
PING_TIMEOUT_S = 1.0
LOG_BYTES, LOG_FILES = 5 * 1024 * 1024, 3


class AlreadyRunning(Exception):
    def __init__(self, url: str | None, message: str | None = None):
        super().__init__(message or f"PlayLikeMe is already running at {url}")
        self.url = url


class PortBusy(Exception):
    pass


class WorkspaceUnwritable(Exception):
    def __init__(self, workspace: Path):
        super().__init__(f"PlayLikeMe cannot write to the workspace {workspace}")


def _pid_alive(pid: int) -> bool:
    if not isinstance(pid, int) or pid <= 0:
        return False
    if sys.platform == "win32":
        # os.kill(pid, 0) would send CTRL_C_EVENT there, so ask the process table.
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
        kernel.GetExitCodeProcess.restype = wintypes.BOOL
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel.CloseHandle.restype = wintypes.BOOL
        handle = kernel.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return ctypes.get_last_error() == 5  # access denied: it exists, it is not ours
        try:
            code = wintypes.DWORD()
            return bool(kernel.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == 259
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _listening(port: int) -> bool:
    """A listening socket accepts into its backlog before the server answers, so this
    also holds for a daemon that is still starting."""
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=PING_TIMEOUT_S):
            return True
    except OSError:
        return False


MUTEX_NAME = "daemon.lock"
MUTEX_WAIT_S = 5.0
MUTEX_STALE_S = 10.0
_BUSY = "another PlayLikeMe daemon is starting in this workspace (if none is, try again)"


def _clear_stale(path: Path) -> None:
    """Remove a mutex file older than MUTEX_STALE_S without deleting a fresh one that
    replaced it meanwhile: move it aside first, look at what we got, put a fresh one back."""
    aside = path.with_name(f"{path.name}.stale.{os.getpid()}.{secrets.token_hex(4)}")
    try:
        os.rename(path, aside)
    except OSError:
        return
    try:
        if time.time() - aside.stat().st_mtime <= MUTEX_STALE_S:
            try:
                os.link(aside, path)  # fails if a newer lock already exists; then ours is dropped
            except OSError:
                pass
    finally:
        aside.unlink(missing_ok=True)


@contextlib.contextmanager
def _mutex(workspace: Path):
    """Exclusive for the check, bind and write: a file made with O_EXCL, held for milliseconds."""
    path = workspace / MUTEX_NAME
    deadline = time.monotonic() + MUTEX_WAIT_S
    while True:
        try:
            os.close(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
            break
        except FileExistsError:
            try:
                if time.time() - path.stat().st_mtime > MUTEX_STALE_S:
                    _clear_stale(path)
            except OSError:
                pass   # gone meanwhile: try again, within the deadline like every retry
            if time.monotonic() > deadline:
                raise AlreadyRunning(None, _BUSY) from None
        except PermissionError:
            # Windows refuses a file still being deleted (an antivirus scan keeps it
            # open) for a moment; a refusal that lasts is a folder we may not write.
            if time.monotonic() > deadline:
                raise WorkspaceUnwritable(workspace) from None
        time.sleep(0.02)
    try:
        yield
    finally:
        path.unlink(missing_ok=True)


class Lock:
    """The workspace's lock: daemon.json plus the listening socket, bound before the file exists."""
    def __init__(self, path: Path, port: int, pid: int, token: str, sock: socket.socket):
        self.path, self.port, self.pid, self.token, self.sock = path, port, pid, token, sock

    def release(self) -> None:
        """Close the socket; remove the file only if it is still ours (same pid and token)."""
        self.sock.close()
        try:
            with _mutex(self.path.parent):
                self._unlink_if_ours()
        except (AlreadyRunning, WorkspaceUnwritable):
            self._unlink_if_ours()  # the mutex is wedged: still clean up

    def _unlink_if_ours(self) -> None:
        try:
            held = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        if isinstance(held, dict) and held.get("pid") == self.pid and held.get("token") == self.token:
            self.path.unlink(missing_ok=True)


def _create_private(path: Path, text: str, deadline: float) -> None:
    """Write `text` to a new file only we can read (O_EXCL, 0600). A file the OS is
    still deleting (PermissionError on Windows) is retried until `deadline`."""
    while True:
        try:
            path.unlink(missing_ok=True)
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            break
        except (FileExistsError, PermissionError):
            # A file still being deleted clears in a moment; one that does not is a
            # folder we may not write (our own temp name: no other daemon makes it).
            if time.monotonic() > deadline:
                raise WorkspaceUnwritable(path.parent) from None
            time.sleep(0.02)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)


def _token(workspace: Path, deadline: float) -> str:
    """The workspace's token, kept in `token` across starts so the agent's MCP config
    keeps working; deleting the file makes a new one. Called under the mutex."""
    path = workspace / TOKEN_NAME
    try:
        token = path.read_text(encoding="utf-8").strip()
    except OSError:
        token = ""
    if len(token) >= 32 and token.isascii() and token.isprintable() and " " not in token:
        return token
    token = secrets.token_urlsafe(32)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    try:
        _create_private(tmp, token + "\n", deadline)
        swap_in(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    return token


def _bind(port: int) -> socket.socket:
    sock = socket.socket()
    try:
        if os.name != "nt":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", port))
        sock.listen()
    except OSError:
        sock.close()
        raise PortBusy(f"port {port} is in use; pick another with --port") from None
    return sock


def lock(workspace: Path, port: int) -> Lock:
    """Under the mutex: refuse if a live daemon holds the workspace, bind and listen on
    `port`, then write daemon.json. Live means the recorded pid is alive and something
    listens on the recorded port; that also covers a daemon that is still starting."""
    workspace = Path(workspace)
    workspace.mkdir(parents=True, exist_ok=True)
    path = workspace / LOCK_NAME
    with _mutex(workspace):
        try:
            held = json.loads(path.read_text(encoding="utf-8"))
            old_port, pid = held["port"], held["pid"]
        except (OSError, ValueError, KeyError, TypeError):
            pass  # missing or unreadable: nothing is held
        else:
            if _pid_alive(pid) and _listening(old_port):
                raise AlreadyRunning(f"http://127.0.0.1:{old_port}/")
        sock = _bind(port)
        try:
            deadline = time.monotonic() + MUTEX_WAIT_S
            token = _token(workspace, deadline)
            pid = os.getpid()
            started = time.strftime("%Y-%m-%dT%H:%M:%S%z")
            tmp = path.with_name(f"{path.name}.{pid}.tmp")
            try:
                # Created private from the start: the token is never readable by others.
                _create_private(tmp, json.dumps({"port": port, "pid": pid, "token": token,
                                                 "started": started}), deadline)
                swap_in(tmp, path)
            finally:
                tmp.unlink(missing_ok=True)
        except BaseException:
            sock.close()
            raise
    return Lock(path, port, pid, token, sock)


GRACE_S = 2  # how long open connections (an agent's MCP session, the panel's socket) get to close


def _server_class():
    import uvicorn   # here, as in run: only `serve` pays for it

    class _Server(uvicorn.Server):
        """Stops every run the moment an exit is asked for (Ctrl+C or should_exit),
        on its own thread, before uvicorn waits for connections to close."""
        def __init__(self, config, stop_runs: Callable[[], None]):
            super().__init__(config)
            self._stop_runs = stop_runs
            self._stopping = threading.RLock()   # handle_exit runs as a signal handler
            self._stop_thread: threading.Thread | None = None

        def stop_runs(self) -> None:
            with self._stopping:
                if self._stop_thread is None:
                    self._stop_thread = threading.Thread(target=self._stop_runs, daemon=True,
                                                         name="playlikeme-stop-runs")
                    self._stop_thread.start()

        def handle_exit(self, sig, frame) -> None:
            super().handle_exit(sig, frame)
            self.stop_runs()

        async def shutdown(self, sockets=None) -> None:
            self.stop_runs()   # should_exit set directly: the main loop noticed it
            await super().shutdown(sockets)
    return _Server


_LOGGERS = ("playlikeme", "uvicorn")  # uvicorn.error propagates to uvicorn


def _log_to(workspace: Path) -> Callable[[], None]:
    handler = logging.handlers.RotatingFileHandler(
        Path(workspace) / LOG_NAME, maxBytes=LOG_BYTES, backupCount=LOG_FILES, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    loggers = [logging.getLogger(n) for n in _LOGGERS]
    old_level = loggers[0].level
    for logger in loggers:
        logger.addHandler(handler)
    loggers[0].setLevel(logging.INFO)

    def undo() -> None:
        for logger in loggers:
            logger.removeHandler(handler)
        loggers[0].setLevel(old_level)
        handler.close()
    return undo


def _held_elsewhere(folder: Path) -> bool:
    """An engine is running on the workspace `folder` (its daemon.json names a live one)."""
    try:
        held = json.loads((Path(folder) / LOCK_NAME).read_text(encoding="utf-8"))
        return _pid_alive(held["pid"]) and _listening(held["port"])
    except (OSError, ValueError, KeyError, TypeError):
        return False


def _records_in_place(workspace: Path, scenarios: Path | None, before: Path | None,
                      out: Callable[[str], None], before_profile: Path | None = None) -> None:
    """Before anything reads them: a workspace an earlier version kept in the user data folder
    (`before`) and its Chrome profile (`before_profile`) into this one, then the old layout's
    records into their scenarios and runs (once; a second start finds nothing to move), then
    what a crash left half-written swept (store/records.py)."""
    from playlikeme.backends.cdp.launch import profile_in_use
    from playlikeme.store import records
    from playlikeme.store.workspace import Workspace
    ws = Workspace(workspace, scenarios=scenarios)
    moved = records.Moved()
    if before is not None and Path(before).is_dir() and Path(before).resolve() != Path(workspace).resolve():
        if _held_elsewhere(before):
            out(f"an engine is running on {before}: it moves into {workspace} at a start when none is")
        else:
            moved = records.move_workspace(before, workspace, ws.scenarios_dir, profile_in_use)
            if moved.moved:
                out(f"moved the workspace {before} into {workspace}")
    if before_profile is not None:
        moved.failed += records.move_profile(before_profile, workspace, profile_in_use).failed
    found = records.migrate(ws)
    if found.moved:
        out(f"moved {len(found.moved)} runs, incidents, marks and caches into place in their scenarios' folders")
    if found.deleted:
        out(f"deleted {len(found.deleted)} incidents whose run was gone (see the log)")
    if found.orphans:
        out(f"{len(found.orphans)} records name no scenario or run and are not read (see the log)")
    if moved.failed or found.failed:
        out(f"{len(moved.failed) + len(found.failed)} could not move and stay where they were (see the log)")
    records.sweep(ws)


def resolve_chrome_port(flag: int | None, workspace) -> int:
    """The debug Chrome port at start: --chrome-port wins, then the one the workspace
    remembers, then the default. The flag is for this start only and is not saved."""
    from playlikeme.backends.cdp.chrome import DEFAULT_PORT
    return flag if flag is not None else workspace.chrome_port or DEFAULT_PORT


def cdp_backend_factory(chrome):
    """What the host attaches a run with: the debug Chrome's port is read at each start, so a
    change from the panel reaches the next run."""
    def backend_factory(target: str):
        return _cdp_backend(chrome.value)
    backend_factory.isolated = lambda: partial(_cdp_backend, chrome.value)   # made in the run's process
    return backend_factory


def _cdp_backend(port: int):
    from playlikeme.backends.cdp.backend import CdpBackend  # the host attaches it
    from playlikeme.clock import SystemClock
    return CdpBackend(SystemClock(), port=port)


def run(workspace: Path, port: int, chrome_port: int | None, out: Callable[[str], None] = print,
        started: Callable[[object], None] | None = None, ui_dir: Path | None = None,
        scenarios: Path | None = None, agent_root: Path | None = None, before: Path | None = None,
        before_profile: Path | None = None) -> int:
    """Serve until Ctrl+C or ``server.should_exit``. `agent_root`, the clone it runs from, gets
    each coding agent's MCP config (`agent_config`); None writes none. `started` receives the uvicorn
    server once it exists. `ui_dir` (a dev option) is served at / in place of the
    placeholder page. `scenarios` is the folder of scenarios; None takes the one in the
    workspace. `before` and `before_profile`, where an earlier version kept the workspace and the
    debug Chrome's profile, are moved into `workspace` first, and a workspace laid out the old way
    has its records moved into their scenarios (store/records.py). `chrome_port` is the debug Chrome's port; None takes the workspace's
    saved one, else the default. Returns the exit status."""
    import uvicorn
    from playlikeme.authoring.core import Authoring
    from playlikeme.clock import SystemClock
    from playlikeme.daemon.app import create_app
    from playlikeme.daemon.bus import Bus
    from playlikeme.daemon.chrome_port import ChromePort
    from playlikeme.daemon.host import RunnerHost
    from playlikeme.daemon.restart import Restart, resume

    workspace = Path(workspace)
    if shutil.which("git") is None:
        out(NO_GIT)
        return 1
    for folder in (ui_dir, scenarios):
        if folder is not None and not Path(folder).is_dir():
            out(f"no folder {folder}")
            return 1
    workspace.mkdir(parents=True, exist_ok=True)
    try:
        held = lock(workspace, port)
    except (AlreadyRunning, PortBusy, WorkspaceUnwritable) as e:
        out(str(e))
        return 1
    sock = held.sock
    undo_log = None
    host = None
    restart = Restart(workspace)
    rc = 0
    try:
        undo_log = _log_to(workspace)
        _records_in_place(workspace, scenarios, before, out, before_profile)
        auth = Authoring(workspace, SystemClock(), scenarios=scenarios)
        chrome = ChromePort(resolve_chrome_port(chrome_port, auth.ws))
        bus = Bus()
        host = RunnerHost(auth, bus, SystemClock, cdp_backend_factory(chrome), janitor=Janitor())
        # fresh per start: its lifespan runs once
        app = create_app(auth, held.token, port, host, bus, ui_dir=ui_dir, chrome_port=chrome,
                         restart=restart)
        server = _server_class()(
            uvicorn.Config(app, log_level="warning", log_config=None,
                           timeout_graceful_shutdown=GRACE_S), host.shutdown)
        restart.exit = lambda: setattr(server, "should_exit", True)
        resume(workspace, host, chrome)   # a restart stopped a run: it carries on
        if agent_root is not None:
            from playlikeme.daemon.agent_config import write_all
            if changed := write_all(agent_root, port, held.token):
                out(f"MCP config for coding agents written: {', '.join(changed)}")
        # last, so what to open is what the author sees
        for line in banner.show(port, held.token, workspace / TOKEN_NAME, workspace / LOG_NAME):
            out(line)
        if started is not None:
            started(server)
        try:
            server.run(sockets=[sock])
        except KeyboardInterrupt:
            pass
    finally:
        try:
            if host is not None:
                host.shutdown()
        finally:
            held.release()
            try:
                if restart.exiting.is_set():   # the port and the lock are free: the new process takes them
                    restart.spawn()
            except Exception as e:
                logging.getLogger(__name__).exception("could not restart")
                out(f"could not restart: {e}")
                rc = 1
            if undo_log is not None:
                undo_log()
    return rc
