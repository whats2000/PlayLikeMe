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
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share"))


def default_profile() -> Path:
    """Chrome's profile is large cache data: on Windows it goes under the
    local (not roaming) app data, so managed machines do not sync it."""
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
        return base / "PlayLikeMe" / "chrome-profile"
    return user_data_dir() / "PlayLikeMe" / "chrome-profile"


def chrome_args(port: int, profile: Path, url: str | None, headless: bool = False) -> list[str]:
    args = [f"--remote-debugging-port={port}", f"--user-data-dir={profile}",
            *BACKGROUND_FLAGS, "--no-first-run", "--no-default-browser-check"]
    if headless:
        args.append("--headless=new")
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


def launch_chrome(url: str | None = None, port: int = DEFAULT_PORT, profile: Path | None = None,
                  headless: bool = False, wait_s: float = 15) -> subprocess.Popen:
    profile = Path(profile or default_profile())
    profile.mkdir(parents=True, exist_ok=True)
    proc = subprocess.Popen([str(find_chrome()), *chrome_args(port, profile, url, headless)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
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
