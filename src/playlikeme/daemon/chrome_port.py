# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The debug Chrome's port, held in one place so a change reaches both the tab listing and the
runs started afterwards. Only a port: Chrome is always reached at 127.0.0.1."""

PORT_MIN, PORT_MAX = 1024, 65535
PORT_RANGE = f"a port is a whole number from {PORT_MIN} to {PORT_MAX}"


def check_port(value) -> int:
    """`value` as a port, or ValueError with the sentence that says what is allowed."""
    if isinstance(value, bool) or not isinstance(value, int) or not PORT_MIN <= value <= PORT_MAX:
        raise ValueError(PORT_RANGE)
    return value


class ChromePort:
    def __init__(self, port: int):
        self._port = port   # a start-up flag is the owner's word; only the panel's is checked

    @property
    def value(self) -> int:
        return self._port

    def set(self, port: int) -> None:
        self._port = port
