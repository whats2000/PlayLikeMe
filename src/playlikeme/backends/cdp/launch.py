# PlayLikeMe - open the debug Chrome a scenario declares
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Open the page a scenario declares in the debug Chrome, at the size it declares, and say which
tab it is.

One press in the panel does what the author did by hand: start Chrome on the port with its own
profile, open the page, size the window. It never starts a run and never sends input.

Three things can already be there, and each is used rather than fought:

- a debug Chrome on the port: the page is opened in a new window of it;
- the same profile open on ANOTHER port: Chrome would hand the page to that browser and the new
  process would exit, so that browser's port (the profile's DevToolsActivePort, or the command
  line of its process) is used instead;
- the profile open with no debug port at all: nothing can be done from here, and it is said as
  its own error, not as a timeout.

Whatever Chrome this starts is detached: it outlives the daemon."""
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from playlikeme.backends.cdp import chrome
from playlikeme.backends.cdp.transport import CdpError, Transport

# What the panel translates. `code` is the contract; the message is for logs and other callers.
NO_CHROME = "no_chrome"
PORT_BUSY = "port_busy"
PROFILE_OPEN = "profile_open"
TIMEOUT = "timeout"
CODES = (NO_CHROME, PORT_BUSY, PROFILE_OPEN, TIMEOUT)

BLANK = "about:blank"
_FRAME_GUESS = (16, 90)   # the outer window minus the page area, a first guess before it is measured


class LaunchError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Opened:
    port: int   # the debug port the tab is on: not always the one asked for
    tab: str    # the tab's id, as /json/list and the panel know it


# -- what is already there -------------------------------------------------------------------

def answers(port: int) -> bool:
    """A debug Chrome answers on `port`."""
    try:
        chrome.list_targets(port)
        return True
    except CdpError:
        return False


def listening(port: int) -> bool:
    """Something accepts connections on `port` (on this machine)."""
    try:
        socket.create_connection(("127.0.0.1", port), timeout=0.5).close()
        return True
    except OSError:
        return False


def _file_port(profile: Path) -> int | None:
    """The port in the profile's DevToolsActivePort file. Chrome writes it only when it chose the
    port itself (--remote-debugging-port=0)."""
    try:
        return int((Path(profile) / "DevToolsActivePort").read_text(encoding="utf-8").splitlines()[0].strip())
    except (OSError, ValueError, IndexError):
        return None


_PROFILE_ARG = re.compile(r'--user-data-dir=(?:"([^"]*)"|(\S+))')
_PORT_ARG = re.compile(r"--remote-debugging-port=(\d+)")


def _same_path(a: str, b: Path) -> bool:
    norm = lambda p: os.path.normcase(os.path.normpath(str(p)))   # noqa: E731
    return norm(a) == norm(b)


def ports_in(commands: list[str], profile: Path) -> list[int]:
    """The debug ports among Chrome command lines that name `profile` as their profile."""
    found = []
    for cmd in commands:
        m = _PROFILE_ARG.search(cmd)
        port = _PORT_ARG.search(cmd)
        if m and port and _same_path(m.group(1) or m.group(2), profile) and int(port.group(1)) not in found:
            found.append(int(port.group(1)))
    return found


def _chrome_commands() -> list[str]:
    """The command lines of the running Chrome processes (best effort: none when unreadable)."""
    try:
        if sys.platform == "win32":
            out = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command",
                 "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { $_.CommandLine }"],
                capture_output=True, text=True, timeout=10, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        else:
            out = subprocess.run(["ps", "-eo", "args"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return []
    return out.stdout.splitlines()


def other_port(profile: Path, asked: int) -> int | None:
    """The port of a debug Chrome that has `profile` open on a port other than `asked`: from the
    profile's DevToolsActivePort, else from the command lines of the Chrome processes (an
    explicit port leaves no file). None when there is none or nothing answers on it."""
    profile = Path(profile)
    port = _file_port(profile)
    if port is not None and port != asked and 1 <= port <= 65535 and answers(port):
        return port
    if profile_in_use(profile):
        for port in ports_in(_chrome_commands(), profile):
            if port != asked and answers(port):
                return port
    return None


def profile_in_use(profile: Path) -> bool:
    """A running Chrome holds `profile`. Windows: it keeps `lockfile` open without sharing it.
    Elsewhere `SingletonLock` is a link to `host-pid` of the process that holds it."""
    profile = Path(profile)
    if sys.platform == "win32":
        lock = profile / "lockfile"
        if not lock.exists():
            return False
        try:
            with open(lock, "rb"):
                return False
        except PermissionError:
            return True
        except OSError:
            return False
    try:
        pid = int(os.readlink(profile / "SingletonLock").rsplit("-", 1)[1])
        os.kill(pid, 0)
        return True
    except (OSError, ValueError, IndexError):
        return False


# -- opening a page --------------------------------------------------------------------------

def _pages(port: int) -> list[dict]:
    return [t for t in chrome.list_targets(port) if t.get("type") == "page"]


def _same_page(have: str, want: str | None) -> bool:
    if want is None:
        return have in ("", BLANK) or have.startswith("chrome://newtab")
    return have.split("#")[0].rstrip("/") == want.split("#")[0].rstrip("/") or have.startswith(want)


def _browser_ws(port: int) -> str:
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=3) as r:
        return json.load(r)["webSocketDebuggerUrl"]


def _new_window(port: int, url: str | None, window: tuple[int, int]) -> str:
    """A new window of the debug Chrome on `port` showing `url`; its tab's id."""
    try:
        t = Transport.connect(_browser_ws(port), 5)
    except (OSError, ValueError, KeyError) as e:
        raise CdpError(f"cannot reach the browser on debug port {port}: {e}") from None
    try:
        return t.call("Target.createTarget", url=url or BLANK, newWindow=True,
                      width=window[0] + _FRAME_GUESS[0], height=window[1] + _FRAME_GUESS[1])["targetId"]
    finally:
        t.close()


def fit_page_area(ws_url: str, width: int, height: int, sleep=time.sleep, wait_s: float = 3.0,
                  answer_s: float = 10.0) -> tuple[int, int]:
    """Size the window of the tab at `ws_url` until its page area is width x height CSS px: the
    frame (window minus page) is measured, the outer window corrected by the difference, and the
    page area measured again, since bars can come and go. Best effort: a screen too small for the
    window leaves it as large as it can be. A page that gives no size for `answer_s` raises
    CdpError. Returns the page area it ended with."""
    t = Transport.connect(ws_url, 5)

    def measure() -> tuple[int, int, int, int]:
        # A page going from one document to the next refuses the question, or never answers it (the
        # transport then closes itself). Asked again a moment later, on a new connection when the
        # old one closed, it answers.
        nonlocal t
        until = time.monotonic() + answer_s
        while True:
            try:
                if t.closed:
                    t = Transport.connect(ws_url, 5)
                v = t.call("Runtime.evaluate", timeout_s=2,
                           expression="[innerWidth, innerHeight, outerWidth, outerHeight]",
                           returnByValue=True)["result"]["value"]
                return tuple(round(x) for x in v)
            except CdpError:
                if time.monotonic() >= until:
                    raise
            sleep(0.1)
    try:
        got = t.call("Browser.getWindowForTarget")
        wid = got["windowId"]
        if got["bounds"].get("windowState", "normal") != "normal":
            t.call("Browser.setWindowBounds", windowId=wid, bounds={"windowState": "normal"})
            sleep(0.3)
        deadline = time.monotonic() + wait_s
        asked = None
        still = 0
        iw, ih, ow, oh = measure()
        while (iw, ih) != (width, height) and time.monotonic() < deadline and still < 5:
            want = (width + ow - iw, height + oh - ih)
            if want != asked:
                t.call("Browser.setWindowBounds", windowId=wid, bounds={"width": want[0], "height": want[1]})
                asked = want
            sleep(0.15)
            now = measure()
            still = still + 1 if now == (iw, ih, ow, oh) else 0   # not moving: it cannot get closer
            iw, ih, ow, oh = now
        return iw, ih
    finally:
        t.close()


def _settle(port: int, url: str | None, window: tuple[int, int], tab: str | None) -> Opened:
    """The tab is open: size its window and answer."""
    if tab is None:
        pages = _pages(port)
        found = next((p for p in pages if _same_page(p.get("url", ""), url)), pages[0] if pages else None)
        if found is None:
            raise CdpError(f"the debug Chrome on port {port} has no page")
        tab = found["id"]
    ws = next((p.get("webSocketDebuggerUrl") for p in _pages(port) if p.get("id") == tab), None)
    if ws:
        fit_page_area(ws, *window)
    return Opened(port, tab)


def open_chrome(url: str | None, window: tuple[int, int], port: int, profile: Path,
                headless: bool = False, wait_s: float = 15) -> Opened:
    """Open `url` (a blank tab when None) in a debug Chrome with a page area of `window` CSS px,
    starting one on `port` when none is there. Raises LaunchError with a code from CODES."""
    profile = Path(profile)
    if answers(port):
        return _settle(port, url, window, _new_window(port, url, window))
    other = other_port(profile, port)
    if other is not None:
        return _settle(other, url, window, _new_window(other, url, window))
    if listening(port):
        raise LaunchError(PORT_BUSY, f"port {port} is held by something that is not a debug Chrome")
    if profile_in_use(profile):
        raise LaunchError(PROFILE_OPEN, "Chrome is open on PlayLikeMe's profile without a debug port; close it and try again")
    try:
        proc = chrome.spawn_chrome(url or BLANK, port, profile, headless, (window[0] + _FRAME_GUESS[0], window[1] + _FRAME_GUESS[1]),
                                   detached=True)
    except CdpError as e:   # find_chrome: not installed
        raise LaunchError(NO_CHROME, str(e)) from None
    except OSError as e:
        raise LaunchError(NO_CHROME, f"Chrome could not be started: {e}") from None
    deadline = time.monotonic() + wait_s
    while True:
        try:
            pages = _pages(port)
        except CdpError:
            pages = []
        if pages:
            return _settle(port, url, window, None)
        if proc.poll() is not None:
            # It handed the page to a Chrome that already had the profile and went away.
            other = other_port(profile, port)
            if other is not None:
                return _settle(other, url, window, None)
            raise LaunchError(PROFILE_OPEN, "Chrome is open on PlayLikeMe's profile without a debug port; close it and try again")
        if time.monotonic() > deadline:
            proc.kill()   # ours, and not usable
            raise LaunchError(TIMEOUT, f"Chrome did not open debug port {port} within {wait_s:g} s")
        time.sleep(0.2)
