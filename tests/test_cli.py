# PlayLikeMe - tests for the command-line interface
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import pytest

from fixtures.toy import render, write_toy_scenario
from playlikeme import __version__
from playlikeme.cli import main
from playlikeme.imageio import write_image


def test_version_flag(capsys):
    assert main(["--version"]) == 0
    assert capsys.readouterr().out.strip() == f"playlikeme {__version__}"


@pytest.fixture
def toy_path(tmp_path):
    return write_toy_scenario(tmp_path / "toy")


def test_check_ok(toy_path, capsys):
    assert main(["check", str(toy_path)]) == 0
    assert capsys.readouterr().out.startswith("ok toy ")


def test_check_error(tmp_path, capsys):
    bad = tmp_path / "bad.yaml"
    bad.write_text("schema_version: 9\nrequires: '3.0'\nid: x\n", encoding="utf-8")
    assert main(["check", str(bad)]) == 1
    assert "needs PlayLikeMe 3.0 or later" in capsys.readouterr().out


def test_replay_observe(toy_path, tmp_path, capsys):
    frames = tmp_path / "frames"
    for i, screen in enumerate(["menu", "menu", "list"]):
        write_image(frames / f"{i:03d}.png", render(screen))
    assert main(["replay", str(toy_path), str(frames), "--mode", "observe"]) == 0
    lines = capsys.readouterr().out.strip().splitlines()
    assert len(lines) == 3
    assert lines[0].split()[:2] == ["0", "menu"] and lines[2].split()[:2] == ["2", "list"]


def test_replay_pause_exit_code(toy_path, tmp_path, capsys):
    frames = tmp_path / "frames"
    write_image(frames / "000.png", render("blank"))
    incidents = tmp_path / "incidents"
    code = main(["replay", str(toy_path), str(frames), "--max-steps", "100",
                 "--incidents", str(incidents)])
    out = capsys.readouterr().out
    assert code == 2
    assert "paused" in out.splitlines()[-1]
    assert any(incidents.iterdir())
