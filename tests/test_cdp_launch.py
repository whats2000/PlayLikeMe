# PlayLikeMe - tests for opening the page a scenario declares in the debug Chrome
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The decisions are tested with stand-ins for Chrome (what is already there, the five ways a
launch fails). The real thing is tested with a headless Chrome on a throwaway profile and a free
port, which the test closes itself; it never touches the everyday Chrome or the default profile."""
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pytest

from playlikeme.backends.cdp import chrome, launch
from playlikeme.backends.cdp.launch import LaunchError, Opened, open_chrome
from playlikeme.backends.cdp.transport import CdpError, Transport


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class FakeProc:
    def __init__(self, exits=False):
        self.exits, self.killed = exits, False

    def poll(self):
        return 0 if self.exits or self.killed else None

    def kill(self):
        self.killed = True


class World:
    """Which debug ports answer, what is open on them, and what Chrome did when it was started."""

    def __init__(self, monkeypatch):
        self.live: dict[int, list[dict]] = {}
        self.spawned: list[dict] = []
        self.opened_on: list[tuple] = []
        self.fitted: list[tuple] = []
        self.proc = FakeProc()
        self.after_spawn = None
        self.in_use = False
        self.elsewhere: int | None = None
        monkeypatch.setattr(chrome, "list_targets", self.list_targets)
        monkeypatch.setattr(chrome, "spawn_chrome", self.spawn)
        monkeypatch.setattr(launch, "_new_window", self.new_window)
        monkeypatch.setattr(launch, "fit_page_area", lambda ws, w, h, **kw: self.fitted.append((ws, w, h)) or (w, h))
        monkeypatch.setattr(launch, "profile_in_use", lambda profile: self.in_use)
        monkeypatch.setattr(launch, "_chrome_commands", lambda: [])
        monkeypatch.setattr(launch, "_file_port", lambda profile: self.elsewhere)

    def list_targets(self, port):
        if port not in self.live:
            raise CdpError(f"no Chrome on debug port {port}")
        return list(self.live[port])

    def spawn(self, url, port, profile, headless=False, window=None, detached=False):
        self.spawned.append(dict(url=url, port=port, profile=profile, window=window, detached=detached))
        if self.after_spawn:
            self.after_spawn(port)
        return self.proc

    def new_window(self, port, url, window):
        self.opened_on.append((port, url, window))
        tab = f"T{len(self.opened_on)}"
        self.live[port].append(page(tab, url or "about:blank"))
        return tab


def page(id, url="about:blank"):
    return {"id": id, "type": "page", "title": id, "url": url, "webSocketDebuggerUrl": f"ws://x/{id}"}


@pytest.fixture
def world(monkeypatch):
    return World(monkeypatch)


PROFILE = Path("profile-that-is-never-created")


# -- what is already there ---------------------------------------------------------------------

def test_a_debug_chrome_on_the_port_gets_the_page_in_a_new_window(world):
    world.live[9333] = [page("old", "https://other.example.test/")]
    got = open_chrome("https://example.test/play", (540, 830), 9333, PROFILE)
    assert got == Opened(9333, "T1")
    assert world.opened_on == [(9333, "https://example.test/play", (540, 830))]
    assert world.spawned == []   # nothing is started: it is there
    assert world.fitted == [("ws://x/T1", 540, 830)]


def test_the_same_profile_open_on_another_port_is_used(world):
    world.live[9444] = []
    world.elsewhere = 9444
    got = open_chrome("https://example.test/play", (540, 830), 9333, PROFILE)
    assert got == Opened(9444, "T1")
    assert world.opened_on[0][0] == 9444 and world.spawned == []


def test_a_stale_active_port_file_is_not_believed(world):
    world.elsewhere = 9444   # the file names a port nothing answers on
    world.after_spawn = lambda port: world.live.setdefault(port, [page("P1", "https://example.test/play")])
    free = free_port()   # a port of this machine's own: a real Chrome may hold 9333 here
    assert open_chrome("https://example.test/play", (540, 830), free, PROFILE).port == free
    assert len(world.spawned) == 1


def test_a_port_held_by_something_else_is_said_before_anything_starts(world):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        s.listen()
        with pytest.raises(LaunchError) as e:
            open_chrome(None, (540, 830), s.getsockname()[1], PROFILE)
    assert e.value.code == "port_busy" and world.spawned == []


def test_a_profile_open_with_no_debug_port_is_its_own_error(world):
    world.in_use = True
    with pytest.raises(LaunchError) as e:
        open_chrome(None, (540, 830), free_port(), PROFILE)
    assert e.value.code == "profile_open" and world.spawned == []


# -- starting one -------------------------------------------------------------------------------

def test_chrome_is_started_detached_on_the_page_with_a_window_guess(world):
    world.after_spawn = lambda port: world.live.setdefault(port, [page("P1", "https://example.test/play")])
    port = free_port()
    got = open_chrome("https://example.test/play", (540, 830), port, PROFILE, headless=True)
    assert got == Opened(port, "P1")
    (call,) = world.spawned
    assert call["url"] == "https://example.test/play" and call["port"] == port
    assert call["profile"] == PROFILE and call["detached"] is True   # it outlives the daemon
    assert call["window"][0] > 540 and call["window"][1] > 830       # the frame is added; then measured
    assert world.fitted == [("ws://x/P1", 540, 830)]


def test_without_a_declared_page_a_blank_tab_opens(world):
    world.after_spawn = lambda port: world.live.setdefault(port, [page("B1")])
    assert open_chrome(None, (540, 830), free_port(), PROFILE).tab == "B1"
    assert world.spawned[0]["url"] == "about:blank"


def test_the_tab_is_the_declared_page_not_a_restored_one(world):
    world.after_spawn = lambda port: world.live.setdefault(port, [page("old", "https://other.example.test/"),
                                                                  page("mine", "https://example.test/play#x")])
    assert open_chrome("https://example.test/play", (540, 830), free_port(), PROFILE).tab == "mine"


def test_no_chrome_installed(world, monkeypatch):
    def none(*a, **k):
        raise CdpError("Chrome not found; looked in: x")
    monkeypatch.setattr(chrome, "spawn_chrome", none)
    with pytest.raises(LaunchError) as e:
        open_chrome(None, (540, 830), free_port(), PROFILE)
    assert e.value.code == "no_chrome"


def test_chrome_that_never_opens_the_port_times_out_and_is_stopped(world):
    with pytest.raises(LaunchError) as e:
        open_chrome(None, (540, 830), free_port(), PROFILE, wait_s=0.4)
    assert e.value.code == "timeout" and world.proc.killed   # our own process is not left behind


def test_chrome_that_hands_the_page_over_and_goes_away_found_its_profile_open(world):
    world.proc = FakeProc(exits=True)
    with pytest.raises(LaunchError) as e:
        open_chrome(None, (540, 830), free_port(), PROFILE, wait_s=5)
    assert e.value.code == "profile_open"   # not "timeout": it did not take 5 s to know


def test_chrome_that_hands_the_page_to_a_debug_chrome_on_another_port_uses_it(world):
    world.proc = FakeProc(exits=True)
    world.live[9444] = [page("P9", "https://example.test/play")]

    def appears(port):   # the profile only shows its port once Chrome has been asked
        world.elsewhere = 9444
    world.after_spawn = appears
    got = open_chrome("https://example.test/play", (540, 830), free_port(), PROFILE, wait_s=5)
    assert got == Opened(9444, "P9")


# -- how Chrome is started ----------------------------------------------------------------------

def test_a_detached_chrome_leaves_the_parent_session(tmp_path, monkeypatch):
    seen = {}

    def popen(argv, **kw):
        seen.update(argv=argv, **kw)
        return FakeProc()
    monkeypatch.setattr(subprocess, "Popen", popen)
    monkeypatch.setattr(chrome, "find_chrome", lambda: Path("chrome-for-test"))
    chrome.spawn_chrome("https://example.test/", 9555, tmp_path / "p", headless=True, window=(560, 920), detached=True)
    assert "--window-size=560,920" in seen["argv"] and seen["argv"][-1] == "https://example.test/"
    if sys.platform == "win32":
        assert seen["creationflags"] & subprocess.DETACHED_PROCESS and seen["creationflags"] & subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        assert seen["start_new_session"] is True
    seen.clear()
    chrome.spawn_chrome(None, 9555, tmp_path / "p")
    assert "creationflags" not in seen or not seen["creationflags"]
    assert "start_new_session" not in seen or seen["start_new_session"] is False


def test_the_profile_is_the_one_asked_for_never_the_everyday_one(tmp_path, monkeypatch):
    seen = {}
    monkeypatch.setattr(subprocess, "Popen", lambda argv, **kw: seen.update(argv=argv) or FakeProc())
    monkeypatch.setattr(chrome, "find_chrome", lambda: Path("chrome-for-test"))
    chrome.spawn_chrome(None, 9555, tmp_path / "p", detached=True)
    assert f"--user-data-dir={tmp_path / 'p'}" in seen["argv"]


# -- finding a Chrome's port from its command line --------------------------------------------

def test_ports_are_read_from_the_command_lines_that_name_the_profile():
    prof = Path("C:/Data/Plm Profile")
    lines = [
        r'"C:\Chrome\chrome.exe" --remote-debugging-port=9444 --user-data-dir="C:\Data\Plm Profile" --no-first-run',
        r'"C:\Chrome\chrome.exe" --type=renderer --user-data-dir="C:\Data\Plm Profile" --lang=en',
        r'"C:\Chrome\chrome.exe" --remote-debugging-port=9222 --user-data-dir="C:\Users\someone\Other"',
        r'"C:\Chrome\chrome.exe" --remote-debugging-port=9444 --user-data-dir="C:\Data\Plm Profile"',
        "",
    ]
    assert launch.ports_in(lines, prof) == ([9444] if sys.platform == "win32" else [])


def test_ports_are_read_from_unquoted_command_lines(tmp_path):
    lines = [f"/usr/bin/chrome --user-data-dir={tmp_path} --remote-debugging-port=9555 about:blank"]
    assert launch.ports_in(lines, tmp_path) == [9555]


# -- a real Chrome (headless, throwaway profile, free port) ----------------------------------

class RealChrome:
    def __init__(self):
        self.profile = Path(tempfile.mkdtemp(prefix="plm-launch-test-"))
        self.port = free_port()
        self.closed = []

    def stop(self, port):
        try:
            t = Transport.connect(launch._browser_ws(port), 5)
            try:
                t.call("Browser.close")
            except CdpError:
                pass   # it goes away before it answers
        except (OSError, ValueError, KeyError, CdpError):
            pass

    def cleanup(self):
        self.stop(self.port)
        for _ in range(50):   # Chrome's children hold the profile a moment after the parent exits
            shutil.rmtree(self.profile, ignore_errors=True)
            if not self.profile.exists():
                return
            time.sleep(0.2)


@pytest.fixture
def real():
    try:
        chrome.find_chrome()
    except CdpError as e:
        pytest.skip(str(e))
    r = RealChrome()
    yield r
    r.cleanup()


def page_area(port, tab):
    ws = next(p["webSocketDebuggerUrl"] for p in chrome.list_targets(port) if p["id"] == tab)
    t = Transport.connect(ws, 5)
    try:
        return tuple(t.call("Runtime.evaluate", expression="[innerWidth, innerHeight]", returnByValue=True)["result"]["value"])
    finally:
        t.close()


@pytest.mark.chrome
def test_a_real_chrome_opens_the_page_at_the_declared_page_area(real):
    got = open_chrome("https://example.test/play", (700, 520), real.port, real.profile, headless=True)
    assert got.port == real.port
    tabs = {t["id"]: t for t in chrome.list_targets(real.port)}
    assert tabs[got.tab]["url"].startswith("https://example.test/play")
    assert page_area(real.port, got.tab) == (700, 520)   # measured in the page, not assumed from the frame

    # a Chrome that is there is used: the page opens in a new window of it, sized on its own
    again = open_chrome(None, (800, 600), real.port, real.profile, headless=True)
    assert again.port == real.port and again.tab != got.tab
    assert page_area(real.port, again.tab) == (800, 600)
    assert page_area(real.port, got.tab) == (700, 520)   # the first window was left alone

    # the same profile asked for on another port: that Chrome's port is answered
    third = open_chrome(None, (640, 480), free_port(), real.profile, headless=True)
    assert third.port == real.port


@pytest.mark.chrome
def test_a_real_chrome_open_on_the_profile_with_no_debug_port_is_found_out(real):
    proc = subprocess.Popen([str(chrome.find_chrome()), f"--user-data-dir={real.profile}", "--headless=new",
                             "--no-first-run", "--no-default-browser-check", "about:blank"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 15
        while not launch.profile_in_use(real.profile) and time.monotonic() < deadline:
            time.sleep(0.2)
        assert launch.profile_in_use(real.profile)
        with pytest.raises(LaunchError) as e:
            open_chrome(None, (640, 480), free_port(), real.profile, headless=True)
        assert e.value.code == "profile_open"
    finally:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/pid", str(proc.pid), "/T", "/F"], capture_output=True)
        else:
            proc.kill()
        proc.wait(10)


class _Page:
    """A page that refuses the first `refused` measures, as Chrome does between two documents."""
    def __init__(self, refused, closes=False):
        self.refused, self.closes, self.closed = refused, closes, False

    def call(self, method, timeout_s=None, **params):
        assert not self.closed
        if method == "Browser.getWindowForTarget":
            return {"windowId": 1, "bounds": {}}
        if self.refused:
            self.refused -= 1
            self.closed = self.closes
            raise CdpError(f"{method}: Cannot find default execution context")
        return {"result": {"value": [700, 520, 716, 610]}}

    def close(self):
        self.closed = True


@pytest.mark.parametrize("closes", [False, True])   # refused, or no reply: the connection closes
def test_a_page_between_two_documents_is_measured_again(monkeypatch, closes):
    page = _Page(refused=2, closes=closes)
    connects = []

    def connect(*a):
        connects.append(a)
        page.closed = False
        return page
    monkeypatch.setattr(launch.Transport, "connect", connect)
    assert launch.fit_page_area("ws", 700, 520, sleep=lambda s: None) == (700, 520)
    assert len(connects) == (3 if closes else 1)
    assert page.closed


def test_a_page_that_never_gives_its_size_is_said(monkeypatch):
    page = _Page(refused=10**9)
    monkeypatch.setattr(launch.Transport, "connect", lambda *a: page)
    with pytest.raises(CdpError):
        launch.fit_page_area("ws", 700, 520, sleep=lambda s: None, answer_s=0)
    assert page.closed
