# PlayLikeMe - start a debug Chrome and find its tabs
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Start the debug Chrome and find the tab to drive.

The debug Chrome has its own profile: Chrome 136+ refuses a debug port on the
user's default profile. The default port is 9333, because 9222 is what
Chrome's own "remote debugging" toggle opens on the everyday browser."""
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from playlikeme.backends.cdp.transport import CdpError

DEFAULT_PORT = 9333
# Without these, Chrome stops painting a covered window and throttles its timers.
BACKGROUND_FLAGS = ("--disable-backgrounding-occluded-windows",
                    "--disable-renderer-backgrounding",
                    "--disable-background-timer-throttling")


def find_chrome() -> Path:
    tried = []
    if sys.platform == "win32":
        for var in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"):
            root = os.environ.get(var)
            if root:
                p = Path(root) / "Google" / "Chrome" / "Application" / "chrome.exe"
                tried.append(str(p))
                if p.is_file():
                    return p
    elif sys.platform == "darwin":
        p = Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
        tried.append(str(p))
        if p.is_file():
            return p
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        tried.append(name)
        found = shutil.which(name)
        if found:
            return Path(found)
    raise CdpError("Chrome not found; looked in: " + ", ".join(tried))


def user_data_dir() -> Path:
    """The user data folder. The engine writes nothing there: only where an earlier version
    kept its workspace (`PlayLikeMe/`), moved into the app's folder once (store/records.py)."""
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share"))


PROFILE = "chrome-profile"


def profile_in(workspace: Path) -> Path:
    """The debug Chrome's profile: `chrome-profile/` in the workspace, never cleared (clearing it
    would sign the author out of the game)."""
    return Path(workspace) / PROFILE


def old_profile() -> Path:
    """Where an earlier version kept the profile (on Windows the local app data); only read, to
    move it into the workspace once."""
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
        return base / "PlayLikeMe" / "chrome-profile"
    return user_data_dir() / "PlayLikeMe" / "chrome-profile"


def chrome_args(port: int, profile: Path, url: str | None, headless: bool = False,
                window: tuple[int, int] | None = None) -> list[str]:
    args = [f"--remote-debugging-port={port}", f"--user-data-dir={profile}",
            *BACKGROUND_FLAGS, "--no-first-run", "--no-default-browser-check"]
    if headless:
        args.append("--headless=new")
    if window:   # the outer window, a first guess: the caller measures the page area and corrects
        args.append(f"--window-size={window[0]},{window[1]}")
    if url:
        args.append(url)
    return args


def list_targets(port: int = DEFAULT_PORT) -> list[dict]:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=2) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise CdpError(f"port {port} is held by something that is not a debug Chrome "
                       f"(HTTP {e.code})") from None
    except (OSError, ValueError) as e:
        raise CdpError(f"no Chrome on debug port {port}; start one with: playlikeme chrome "
                       f"({e})") from None


_BREAKAWAY = getattr(subprocess, "CREATE_BREAKAWAY_FROM_JOB", 0)
_DETACHED = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)


def spawn_chrome(url: str | None, port: int, profile: Path, headless: bool = False,
                 window: tuple[int, int] | None = None, detached: bool = False) -> subprocess.Popen:
    """Start the debug Chrome and return at once. `detached`: it does not belong to this process,
    so ending this one (Ctrl+C, a restart) leaves it open: its own session, or on Windows its own
    process group and, where the job object allows, outside the job."""
    profile = Path(profile)
    profile.mkdir(parents=True, exist_ok=True)
    argv = [str(find_chrome()), *chrome_args(port, profile, url, headless, window)]
    kw: dict = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if not detached:
        return subprocess.Popen(argv, **kw)
    if sys.platform != "win32":
        return subprocess.Popen(argv, start_new_session=True, close_fds=True, **kw)
    if _BREAKAWAY:
        try:
            return subprocess.Popen(argv, creationflags=_DETACHED | _BREAKAWAY, close_fds=True, **kw)
        except OSError:
            pass   # the job does not allow breakaway: it starts inside, as it is
    return subprocess.Popen(argv, creationflags=_DETACHED, close_fds=True, **kw)


def launch_chrome(url: str | None, port: int, profile: Path,
                  headless: bool = False, wait_s: float = 15) -> subprocess.Popen:
    profile = Path(profile)
    proc = spawn_chrome(url, port, profile, headless)
    deadline = time.monotonic() + wait_s
    while True:
        try:
            list_targets(port)
            return proc
        except CdpError:
            if time.monotonic() > deadline or proc.poll() is not None:
                proc.kill()
                raise CdpError(f"Chrome did not open debug port {port} within {wait_s:g} s") from None
            time.sleep(0.2)


def pick_target(targets: list[dict], pattern: str) -> dict:
    """The page tab whose id is pattern (what the panel sends), else the one page tab
    whose URL or title contains pattern (case-insensitive; the CLI's --target)."""
    pages = [t for t in targets if t.get("type") == "page"]
    by_id = [t for t in pages if t.get("id") == pattern]
    if by_id:
        return by_id[0]
    want = pattern.lower()
    found = [t for t in pages if want in (t.get("url", "") + " " + t.get("title", "")).lower()]
    if len(found) == 1:
        return found[0]
    if not found:
        names = ", ".join(repr(t.get("title", "")) for t in pages) or "none"
        raise CdpError(f"no tab matches {pattern!r}; open tabs: {names}")
    names = ", ".join(repr(t.get("title", "")) for t in found)
    raise CdpError(f"{len(found)} tabs match {pattern!r}: {names}; use a pattern only one matches")
