# PlayLikeMe - everything the engine writes is in the app's folder
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""docs/design.md, What the engine stores: one folder, the app's own, and no second place."""
import sys
from pathlib import Path

from playlikeme import cli, folder

REPO = Path(__file__).resolve().parents[1]


def test_run_from_a_clone_the_folder_is_the_clone():
    assert folder.app_folder() == REPO
    assert folder.default_workspace() == REPO / "workspace"
    assert folder.default_scenarios() == REPO / "scenarios"


def test_the_released_app_keeps_everything_beside_its_executable(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "executable", str(tmp_path / "PlayLikeMe" / "PlayLikeMe.exe"))
    assert folder.app_folder() == tmp_path / "PlayLikeMe"
    assert folder.default_workspace() == tmp_path / "PlayLikeMe" / "workspace"


def test_options_name_other_folders(tmp_path):
    assert folder.default_workspace(tmp_path / "w") == tmp_path / "w"
    assert folder.default_scenarios(tmp_path / "s") == tmp_path / "s"


def test_nothing_defaults_to_the_user_data_folder(monkeypatch, tmp_path):
    monkeypatch.setenv("APPDATA", str(tmp_path / "roaming"))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "local"))
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "share"))
    for path in (folder.default_workspace(), folder.default_scenarios()):
        assert tmp_path not in path.parents


def test_serve_without_options_uses_the_app_folder_and_moves_the_old_one(monkeypatch, tmp_path):
    from playlikeme.backends.cdp import chrome
    from playlikeme.daemon import serve
    app = tmp_path / "app"
    monkeypatch.setattr(folder, "app_folder", lambda: app)
    monkeypatch.setattr(chrome, "user_data_dir", lambda: tmp_path / "data")
    monkeypatch.setattr(chrome, "old_profile", lambda: tmp_path / "local" / "PlayLikeMe" / "chrome-profile")
    seen = {}
    monkeypatch.setattr(serve, "run", lambda workspace, port, chrome_port, **kw: seen.update(kw, workspace=workspace) or 0)
    assert cli.main(["serve"]) == 0
    assert seen["workspace"] == app / "workspace" and seen["scenarios"] == app / "scenarios"
    assert seen["before"] == tmp_path / "data" / "PlayLikeMe"
    assert seen["before_profile"] == tmp_path / "local" / "PlayLikeMe" / "chrome-profile"
    assert cli.main(["serve", "--workspace", str(tmp_path / "w")]) == 0
    assert seen["workspace"] == tmp_path / "w" and seen["before"] is None and seen["before_profile"] is None


def test_the_chrome_command_opens_the_workspaces_profile(monkeypatch, tmp_path, capsys):
    from playlikeme.backends.cdp import chrome
    from playlikeme.backends.cdp.transport import CdpError
    monkeypatch.setattr(folder, "app_folder", lambda: tmp_path)
    monkeypatch.setattr(chrome, "list_targets", lambda port: (_ for _ in ()).throw(CdpError("none")))
    asked = []
    monkeypatch.setattr(chrome, "launch_chrome", lambda url, port, profile: asked.append(profile))
    assert cli.main(["chrome", "--port", "9999"]) == 0
    assert asked == [tmp_path / "workspace" / "chrome-profile"]
