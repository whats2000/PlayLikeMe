# PlayLikeMe - tests for the command-line interface
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
from playlikeme import __version__
from playlikeme.cli import main


def test_version_flag(capsys):
    assert main(["--version"]) == 0
    assert capsys.readouterr().out.strip() == f"playlikeme {__version__}"
