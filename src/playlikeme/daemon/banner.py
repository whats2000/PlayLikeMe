# PlayLikeMe - what `serve` prints once it is up
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The start banner: the address to open first, then what an agent or a bug report needs."""
import os
import shutil
import sys
from pathlib import Path

from playlikeme import __version__

_ART = [
    r"    ____  __            __    _ __        __  ___",
    r"   / __ \/ /___ ___  __/ /   (_) /_____  /  |/  /__",
    r"  / /_/ / / __ `/ / / / /   / / //_/ _ \/ /|_/ / _ \ ",
    r" / ____/ / /_/ / /_/ / /___/ / ,< /  __/ /  / /  __/",
    r"/_/   /_/\__,_/\__, /_____/_/_/|_|\___/_/  /_/\___/",
    r"              /____/",
]
_VIOLET = "38;5;63"   # the icon's #6C63FF, in the 256 colours every terminal has
_READY, _LINK, _DIM = "1;38;5;42", "1;4", "2"


def lines(port: int, token: str, token_file: Path, log_file: Path, fancy: bool = False,
          columns: int = 80) -> list[str]:
    """`fancy` draws with colours and box characters, for a terminal; otherwise plain ASCII, which
    any code page can write. In fewer `columns` than the box needs there is no box: a wrapped one
    would break the address in two."""
    base = f"http://127.0.0.1:{port}"
    rows = [
        (f"PlayLikeMe ready  v{__version__}", _READY),
        ("", ""),
        ("Open in your browser:", ""),
        (f"{base}/?token={token}", _LINK),
        ("", ""),
        (f"MCP    {base}/mcp", ""),
        (f"Token  {token_file}", ""),
        (f"Log    {log_file}", ""),
        ("", ""),
        ("Press Ctrl+C to stop", _DIM),
    ]

    def paint(text: str, code: str) -> str:
        return f"\x1b[{code}m{text}\x1b[0m" if fancy and code and text else text

    width = max(len(text) for text, _ in rows)
    out = [""]
    if columns > max(map(len, _ART)):
        out += [*(paint(line, _VIOLET) for line in _ART), ""]
    if columns < width + 4:
        return [*out, *(paint(*row) for row in rows), ""]
    tl, tr, bl, br, h, v = "╭╮╰╯─│" if fancy else "++++-|"
    side = paint(v, _VIOLET)
    return [*out, paint(tl + h * (width + 2) + tr, _VIOLET),
            *(f"{side} {paint(text, code)}{' ' * (width - len(text))} {side}" for text, code in rows),
            paint(bl + h * (width + 2) + br, _VIOLET), ""]


def show(port: int, token: str, token_file: Path, log_file: Path) -> list[str]:
    """The lines as this process's stdout can show them."""
    return lines(port, token, token_file, log_file, fancy=_fancy(),
                 columns=shutil.get_terminal_size().columns if sys.stdout.isatty() else 1000)


def _fancy() -> bool:
    """Stdout is a terminal that shows colours, and the user has not turned them off (NO_COLOR)."""
    if (os.environ.get("NO_COLOR") or not sys.stdout.isatty()
            or not (sys.stdout.encoding or "").lower().startswith("utf")):
        return False
    if sys.platform != "win32":
        return os.environ.get("TERM") != "dumb"
    # the classic Windows console prints the codes as text until it is asked to read them
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL("kernel32")
    kernel.GetStdHandle.argtypes = [wintypes.DWORD]
    kernel.GetStdHandle.restype = wintypes.HANDLE
    kernel.GetConsoleMode.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel.SetConsoleMode.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    handle, mode = kernel.GetStdHandle(0xFFFFFFF5), wintypes.DWORD()   # STD_OUTPUT_HANDLE
    return bool(kernel.GetConsoleMode(handle, ctypes.byref(mode))
                and kernel.SetConsoleMode(handle, mode.value | 0x0004))   # VIRTUAL_TERMINAL_PROCESSING
