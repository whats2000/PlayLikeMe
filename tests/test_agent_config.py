# PlayLikeMe - agent config tests
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import json
import tomllib
from pathlib import Path

from playlikeme.daemon import agent_config
from playlikeme.daemon.agent_config import FILES, write_all

ROOT = Path(__file__).resolve().parents[1]
TOKEN = "t" * 43
URL = "http://127.0.0.1:47615/mcp"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def _json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def test_every_agent_gets_the_endpoint_and_token(tmp_path):
    assert sorted(write_all(tmp_path, 47615, TOKEN)) == sorted(FILES)
    assert _json(tmp_path / ".mcp.json") == {"mcpServers": {"playlikeme": {"type": "http", "url": URL, "headers": AUTH}}}
    assert _json(tmp_path / ".cursor/mcp.json") == {"mcpServers": {"playlikeme": {"url": URL, "headers": AUTH}}}
    gemini = _json(tmp_path / ".gemini/settings.json")
    assert gemini["mcpServers"] == {"playlikeme": {"httpUrl": URL, "headers": AUTH}}
    assert gemini["context"] == {"fileName": ["AGENTS.md", "GEMINI.md"]}
    codex = tomllib.loads((tmp_path / ".codex/config.toml").read_text(encoding="utf-8"))
    assert codex == {"mcp_servers": {"playlikeme": {"url": URL, "http_headers": AUTH}}}


def test_a_start_that_finds_them_right_writes_nothing(tmp_path):
    write_all(tmp_path, 47615, TOKEN)
    stamps = {f: (tmp_path / f).stat().st_mtime_ns for f in FILES}
    assert write_all(tmp_path, 47615, TOKEN) == []
    assert {f: (tmp_path / f).stat().st_mtime_ns for f in FILES} == stamps


def test_another_port_rewrites_the_entry(tmp_path):
    write_all(tmp_path, 47615, TOKEN)
    assert sorted(write_all(tmp_path, 47700, TOKEN)) == sorted(FILES)
    assert _json(tmp_path / ".mcp.json")["mcpServers"]["playlikeme"]["url"] == "http://127.0.0.1:47700/mcp"
    codex = tomllib.loads((tmp_path / ".codex/config.toml").read_text(encoding="utf-8"))
    assert codex["mcp_servers"]["playlikeme"]["url"] == "http://127.0.0.1:47700/mcp"


def test_what_else_the_files_hold_stays(tmp_path):
    (tmp_path / ".mcp.json").write_text(json.dumps({"mcpServers": {"other": {"url": "x"}}, "note": 1}), encoding="utf-8")
    (tmp_path / ".gemini").mkdir()
    (tmp_path / ".gemini/settings.json").write_text(
        json.dumps({"theme": "dark", "context": {"fileName": "NOTES.md", "x": 1}}), encoding="utf-8")
    (tmp_path / ".codex").mkdir()
    (tmp_path / ".codex/config.toml").write_text(
        'model = "m"\n\n[mcp_servers.playlikeme]\nurl = "old"\n\n[mcp_servers.playlikeme.env]\nA = "1"\n\n'
        '[mcp_servers.other]\nurl = "y"\n', encoding="utf-8")
    write_all(tmp_path, 47615, TOKEN)
    mcp = _json(tmp_path / ".mcp.json")
    assert mcp["note"] == 1 and mcp["mcpServers"]["other"] == {"url": "x"} and "playlikeme" in mcp["mcpServers"]
    gemini = _json(tmp_path / ".gemini/settings.json")
    assert gemini["theme"] == "dark"
    assert gemini["context"] == {"fileName": ["NOTES.md", "AGENTS.md", "GEMINI.md"], "x": 1}
    codex = tomllib.loads((tmp_path / ".codex/config.toml").read_text(encoding="utf-8"))
    assert codex["model"] == "m" and codex["mcp_servers"]["other"] == {"url": "y"}
    assert codex["mcp_servers"]["playlikeme"] == {"url": URL, "http_headers": AUTH}


def test_a_file_that_does_not_parse_is_left_alone(tmp_path, caplog):
    (tmp_path / ".mcp.json").write_text("{ not json", encoding="utf-8")
    (tmp_path / ".codex").mkdir()
    (tmp_path / ".codex/config.toml").write_text("not = = toml", encoding="utf-8")
    changed = write_all(tmp_path, 47615, TOKEN)
    assert ".mcp.json" not in changed and ".codex/config.toml" not in changed
    assert (tmp_path / ".mcp.json").read_text(encoding="utf-8") == "{ not json"
    assert "left as it is" in caplog.text


def test_the_clone_gitignores_every_file_written():
    ignored = (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
    assert all(f in ignored for f in FILES)


def test_the_clone_is_found_from_source_and_an_install_has_none(tmp_path, monkeypatch):
    assert agent_config.clone_root() == ROOT
    fake = tmp_path / "site-packages/playlikeme/daemon/agent_config.py"
    monkeypatch.setattr(agent_config, "__file__", str(fake))
    assert agent_config.clone_root() is None


def test_both_skill_entries_are_offered_alike():
    def head(p: Path) -> str:
        return p.read_text(encoding="utf-8").split("---")[1]
    rules = ROOT / ".agents/skills/plm-authoring/SKILL.md"
    assert head(rules) == head(ROOT / ".claude/skills/plm-authoring/SKILL.md")
    assert ".agents/skills/plm-authoring/SKILL.md" in (ROOT / ".claude/skills/plm-authoring/SKILL.md").read_text(encoding="utf-8")
    assert ".agents/skills/plm-authoring/SKILL.md" in (ROOT / "AGENTS.md").read_text(encoding="utf-8")


INBOX = ".agents/skills/plm-inbox/SKILL.md"
INBOX_COMMANDS = [".claude/skills/plm-inbox/SKILL.md", ".gemini/commands/plm-inbox.toml",
                  ".cursor/commands/plm-inbox.md", ".github/prompts/plm-inbox.prompt.md"]


def test_inbox_command_files_name_the_skill():
    import subprocess
    def head(p: Path) -> str:
        return p.read_text(encoding="utf-8").split("---")[1]
    assert (ROOT / INBOX).is_file()
    for f in INBOX_COMMANDS:
        assert INBOX in (ROOT / f).read_text(encoding="utf-8"), f
    assert head(ROOT / INBOX) == head(ROOT / INBOX_COMMANDS[0])
    gemini = tomllib.loads((ROOT / ".gemini/commands/plm-inbox.toml").read_text(encoding="utf-8"))
    assert set(gemini) == {"description", "prompt"} and "{{args}}" in gemini["prompt"]
    assert "/plm-inbox" in (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    for f in [INBOX, *INBOX_COMMANDS]:   # committed, never ignored like the MCP config beside them
        assert subprocess.run(["git", "check-ignore", "-q", f], cwd=ROOT).returncode == 1, f
