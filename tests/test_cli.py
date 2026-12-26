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


def test_run_requires_target(toy_path, capsys):
    assert main(["run", str(toy_path)]) == 2
    assert "--target" in capsys.readouterr().err


def test_run_default_mode_is_observe():
    from playlikeme.cli import build_parser
    assert build_parser().parse_args(["run", "x.yaml", "--target", "y"]).mode == "observe"


def test_run_reports_missing_chrome(toy_path, capsys):
    import socket
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    assert main(["run", str(toy_path), "--target", "x", "--port", str(port)]) == 1
    assert "playlikeme chrome" in capsys.readouterr().out


def test_chrome_command_when_already_running(capsys, monkeypatch):
    monkeypatch.setattr("playlikeme.backends.cdp.chrome.list_targets", lambda port: [])
    assert main(["chrome", "--port", "9999"]) == 0
    assert "already running on port 9999" in capsys.readouterr().out


def test_chrome_command_opens_what_the_scenario_declares(toy_path, capsys, monkeypatch):
    from playlikeme.backends.cdp import launch
    asked = []
    monkeypatch.setattr(launch, "open_chrome",
                        lambda url, window, port, profile: asked.append((url, window, port)) or launch.Opened(port + 1, "T"))
    assert main(["chrome", "--scenario", str(toy_path), "--port", "9999"]) == 0
    assert asked == [(None, (640, 360), 9999)]   # the toy declares nothing: a blank tab at its recorded view
    assert "port 10000" in capsys.readouterr().out   # the port it ended on, not the one asked for


def test_chrome_command_says_why_a_launch_failed(toy_path, capsys, monkeypatch):
    from playlikeme.backends.cdp import launch

    def refuse(*a):
        raise launch.LaunchError("profile_open", "Chrome is open on PlayLikeMe's profile without a debug port")
    monkeypatch.setattr(launch, "open_chrome", refuse)
    assert main(["chrome", "--scenario", str(toy_path)]) == 1
    assert "without a debug port" in capsys.readouterr().out


@pytest.mark.chrome
def test_run_against_toy_page(toy_page, capsys):
    backend, loaded, _, port = toy_page
    path = loaded.root / "toy.yaml"
    code = main(["run", str(path), "--target", backend.toy_token, "--port", str(port), "--max-steps", "2"])
    lines = capsys.readouterr().out.strip().splitlines()
    assert code == 0, lines
    assert [line.split()[1] for line in lines] == ["menu", "menu"]



def test_run_ctrl_c_exits_130(toy_path, capsys, monkeypatch):
    from playlikeme.backends.cdp.backend import CdpBackend
    from playlikeme.engine.runner import Runner
    monkeypatch.setattr(CdpBackend, "attach", lambda self, target: None)
    monkeypatch.setattr(CdpBackend, "detach", lambda self: None)

    def interrupted(self):
        raise KeyboardInterrupt
    monkeypatch.setattr(Runner, "step", interrupted)
    assert main(["run", str(toy_path), "--target", "x"]) == 130
    assert capsys.readouterr().out.strip().endswith("stopped")


def test_run_ctrl_c_during_attach(toy_path, capsys, monkeypatch):
    from playlikeme.backends.cdp.backend import CdpBackend

    def interrupted(self, target):
        raise KeyboardInterrupt
    monkeypatch.setattr(CdpBackend, "attach", interrupted)
    assert main(["run", str(toy_path), "--target", "x"]) == 130



def test_cli_port_matches_backend_default():
    from playlikeme.backends.cdp.chrome import DEFAULT_PORT
    from playlikeme.cli import DEFAULT_PORT as CLI_PORT
    assert CLI_PORT == DEFAULT_PORT


def test_run_yields_only_to_the_user_in_the_target_window(toy_path, monkeypatch):
    # Same signal as a daemon run: watching the panel or working in another
    # window must not hold the run back.
    from playlikeme.backends.cdp.backend import CdpBackend
    from playlikeme.engine import activity as activity_mod
    from playlikeme.engine.runner import Runner
    marker = activity_mod.FakeActivity(idle=123)
    monkeypatch.setattr(activity_mod, "default_activity", lambda: activity_mod.FakeActivity(idle=0))
    monkeypatch.setattr(CdpBackend, "user_activity", lambda self: marker)
    monkeypatch.setattr(CdpBackend, "attach", lambda self, target: None)
    monkeypatch.setattr(CdpBackend, "detach", lambda self: None)
    seen = {}
    original = Runner.__init__

    def spy(self, *a, **kw):
        seen["activity"] = kw.get("activity")
        original(self, *a, **kw)
    monkeypatch.setattr(Runner, "__init__", spy)
    monkeypatch.setattr(Runner, "step", lambda self: (_ for _ in ()).throw(KeyboardInterrupt))
    assert main(["run", str(toy_path), "--target", "x"]) == 130
    assert seen["activity"] is marker


def test_serve_from_a_clone_uses_its_scenarios_and_built_panel(tmp_path, monkeypatch):
    from playlikeme import folder
    from playlikeme.cli import clone_defaults
    clone = tmp_path / "PlayLikeMe"
    clone.mkdir()
    monkeypatch.setattr(folder, "app_folder", lambda: clone)
    assert clone_defaults(clone, None, None) == (None, clone / "scenarios")
    assert (clone / "scenarios").is_dir()  # a fresh clone has none: gitignored
    dist = clone / "panel" / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html>", encoding="utf-8")
    assert clone_defaults(clone, None, None) == (dist, clone / "scenarios")


def test_serve_options_win_over_the_clone(tmp_path, monkeypatch):
    from playlikeme import folder
    from playlikeme.cli import clone_defaults
    ui, sc = tmp_path / "ui", tmp_path / "sc"
    assert clone_defaults(tmp_path / "PlayLikeMe", ui, sc) == (ui, sc)
    assert not (tmp_path / "PlayLikeMe").exists()
    app = tmp_path / "app"
    monkeypatch.setattr(folder, "app_folder", lambda: app)
    # not a clone (the released app): no panel build to find, the scenarios in the app's folder
    assert clone_defaults(None, None, None) == (None, app / "scenarios")
