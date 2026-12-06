# PlayLikeMe - how long the user has been idle
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The user comes first: a run yields while the user is using the computer.

Idleness is read from the operating system's last-input time. Input the
browser backend sends over CDP never reaches the operating system, so a run
cannot mistake itself for the user."""
import sys
from typing import Protocol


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


def default_activity() -> UserActivity:
    return WindowsActivity() if sys.platform == "win32" else NoActivity()
