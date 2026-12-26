# PlayLikeMe - daemon: the coding agents' MCP config in a clone
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Each coding agent's own project config, pointing at this daemon's MCP endpoint with its token,
written at the root of the clone the daemon runs from. The files are gitignored: the token is a
secret of this machine. Only the `playlikeme` entry (and Gemini's `context.fileName`) is written;
whatever else a file holds stays. A file that does not parse is left alone and said in the log.
Written only when something changed, so a start that finds them right touches nothing."""
import json
import logging
import re
import tomllib
from pathlib import Path

log = logging.getLogger(__name__)

NAME = "playlikeme"
# the files `.gitignore` lists; the tests hold the two lists together
FILES = (".mcp.json", ".cursor/mcp.json", ".gemini/settings.json", ".codex/config.toml")
# Gemini reads GEMINI.md only, unless told
_GEMINI_CONTEXT = ["AGENTS.md", "GEMINI.md"]


def clone_root() -> Path | None:
    """The clone this daemon runs from, or None for an installed app (it has no repository)."""
    root = Path(__file__).resolve().parents[3]
    return root if (root / ".git").exists() and (root / "pyproject.toml").is_file() else None


def write_all(root: Path, port: int, token: str) -> list[str]:
    """Write every agent's config under `root`; answers the files that changed."""
    url = f"http://127.0.0.1:{port}/mcp"
    auth = {"Authorization": f"Bearer {token}"}
    changed = []
    for rel, update in (
        (".mcp.json", lambda d: _entry(d, "mcpServers", {"type": "http", "url": url, "headers": auth})),
        (".cursor/mcp.json", lambda d: _entry(d, "mcpServers", {"url": url, "headers": auth})),
        (".gemini/settings.json", lambda d: _gemini(d, url, auth)),
    ):
        if _write_json(root / rel, update):
            changed.append(rel)
    if _write_codex(root / ".codex/config.toml", url, auth):
        changed.append(".codex/config.toml")
    return changed


def _entry(doc: dict, key: str, server: dict) -> dict:
    servers = doc.get(key) if isinstance(doc.get(key), dict) else {}
    return {**doc, key: {**servers, NAME: server}}


def _gemini(doc: dict, url: str, auth: dict) -> dict:
    doc = _entry(doc, "mcpServers", {"httpUrl": url, "headers": auth})
    context = doc.get("context") if isinstance(doc.get("context"), dict) else {}
    names = context.get("fileName")
    names = [names] if isinstance(names, str) else (names if isinstance(names, list) else [])
    return {**doc, "context": {**context, "fileName": names + [n for n in _GEMINI_CONTEXT if n not in names]}}


def _write_json(path: Path, update) -> bool:
    try:
        before = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        before = ""
    except OSError as e:
        log.warning("agent config: cannot read %s: %s", path, e)
        return False
    try:
        doc = json.loads(before) if before.strip() else {}
    except ValueError:
        log.warning("agent config: %s is not JSON; left as it is", path)
        return False
    if not isinstance(doc, dict):
        log.warning("agent config: %s is not a JSON object; left as it is", path)
        return False
    return _save(path, before, json.dumps(update(doc), indent=2, ensure_ascii=False) + "\n")


# the table and its sub-tables: from its header to the next header of another table
_CODEX_TABLE = re.compile(r"^\[mcp_servers\.playlikeme(?:\.[^\]]*)?\][^\n]*\n(?:(?!\[)[^\n]*\n?)*", re.M)


def _write_codex(path: Path, url: str, auth: dict) -> bool:
    try:
        before = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        before = ""
    except OSError as e:
        log.warning("agent config: cannot read %s: %s", path, e)
        return False
    try:
        tomllib.loads(before)
    except tomllib.TOMLDecodeError:
        log.warning("agent config: %s is not TOML; left as it is", path)
        return False
    rest = _CODEX_TABLE.sub("", before).rstrip("\n")
    headers = ", ".join(f"{json.dumps(k)} = {json.dumps(v)}" for k, v in auth.items())
    table = f"[mcp_servers.{NAME}]\nurl = {json.dumps(url)}\nhttp_headers = {{ {headers} }}\n"
    after = (rest + "\n\n" if rest else "") + table
    tomllib.loads(after)   # never write what Codex could not read
    return _save(path, before, after)


def _save(path: Path, before: str, after: str) -> bool:
    if after == before:
        return False
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(after, encoding="utf-8", newline="\n")
        tmp.replace(path)
    except OSError as e:
        log.warning("agent config: cannot write %s: %s", path, e)
        return False
    return True
