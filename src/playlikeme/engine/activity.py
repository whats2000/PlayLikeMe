# PlayLikeMe - how long the user has been idle
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The user comes first: a run yields while the user is using what it drives.

Idleness is read from the operating system's last-input time. Input the
browser backend sends over CDP never reaches the operating system, so a run
cannot mistake itself for the user. A backend that drives its own window
(CDP) yields only to input made while that window is in front: the user
working in another program does not stop it."""
import sys
import time
from typing import Callable, Protocol

FAR_MS = 10 ** 9   # "never touched": far longer than any resume delay


class UserActivity(Protocol):
    def idle_ms(self) -> int | None: ...   # None: unknown on this platform


class NoActivity:
    """No signal: the run never yields (and says so once in its trace)."""

    def idle_ms(self) -> int | None:
        return None


class FakeActivity:
    """For tests: a fixed idle time, or a function returning one."""

    def __init__(self, idle=0):
        self.idle = idle

    def idle_ms(self) -> int | None:
        return self.idle() if callable(self.idle) else self.idle


class WindowsActivity:
    def __init__(self):
        import ctypes
        from ctypes import wintypes

        class LASTINPUTINFO(ctypes.Structure):
            _fields_ = [("cbSize", wintypes.UINT), ("dwTime", wintypes.DWORD)]
        self._ctypes = ctypes
        self._info = LASTINPUTINFO()
        self._info.cbSize = ctypes.sizeof(LASTINPUTINFO)
        self._user32 = ctypes.windll.user32
        self._kernel32 = ctypes.windll.kernel32
        self._kernel32.GetTickCount.restype = wintypes.DWORD

    def idle_ms(self) -> int | None:
        if not self._user32.GetLastInputInfo(self._ctypes.byref(self._info)):
            return None
        # Both are 32-bit millisecond tick counts; the difference survives wrap-around.
        return (self._kernel32.GetTickCount() - self._info.dwTime) & 0xFFFFFFFF

    def foreground_title(self) -> str | None:
        hwnd = self._user32.GetForegroundWindow()
        if not hwnd:
            return None
        n = self._user32.GetWindowTextLengthW(hwnd)
        buf = self._ctypes.create_unicode_buffer(n + 1)
        self._user32.GetWindowTextW(hwnd, buf, n + 1)
        return buf.value


class ForegroundActivity:
    """Input counts as the user's only while the window showing `tab_title`
    is the foreground window. The time of the last such input is kept, so
    leaving the game still waits the resume delay from the last touch there."""
    reason_key = "pause.user_in_tab"

    def __init__(self, tab_title: Callable[[], str | None],
                 foreground_title: Callable[[], str | None] | None = None,
                 os_idle_ms: Callable[[], int | None] | None = None,
                 now: Callable[[], float] = time.monotonic):
        self.tab_title = tab_title
        if foreground_title is None or os_idle_ms is None:
            win = WindowsActivity()
            foreground_title = foreground_title or win.foreground_title
            os_idle_ms = os_idle_ms or win.idle_ms
        self.foreground_title, self.os_idle_ms, self.now = foreground_title, os_idle_ms, now
        self._last: float | None = None   # when the user last touched the game window

    def idle_ms(self) -> int | None:
        tab = (self.tab_title() or "").strip()
        idle = self.os_idle_ms()
        if not tab or idle is None:
            return None
        now = self.now()
        if tab in (self.foreground_title() or ""):
            touched = now - idle / 1000
            if self._last is None or touched > self._last:
                self._last = touched
        if self._last is None:
            return FAR_MS
        return max(0, round((now - self._last) * 1000))


def default_activity() -> UserActivity:
    return WindowsActivity() if sys.platform == "win32" else NoActivity()
