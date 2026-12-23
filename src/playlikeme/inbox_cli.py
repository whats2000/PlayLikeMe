# PlayLikeMe - `playlikeme inbox wait|watch`: an agent's mailbox
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""How an agent hears of what the author hands over, only once the author started it
(`/plm-inbox watch`). Both commands hold the engine's long-poll `GET /api/inbox/wait`, which
answers as soon as an item is added: they poll nothing. Each item is one line telling the
agent to run /plm-inbox. `watch` never exits on its own and says when the engine stops and
when it is back, so its silence never hides a stop."""
import json
import time
import urllib.request
from pathlib import Path

WAIT_S = 60          # the longest the engine holds one request
RETRY_S = 5.0        # between tries while the engine is down
NO_ENGINE = "plm-inbox: no engine runs on this folder."
STOPPED = "plm-inbox: the engine stopped; trying again every 5 s."
BACK = "plm-inbox: the engine is back."
_KINDS = {"handoff": "a handoff", "returned": "a draft sent back"}


def _engine(workspace: Path) -> tuple[int, str] | None:
    """The port and token of the engine on this workspace, from its daemon.json."""
    try:
        held = json.loads((Path(workspace) / "daemon.json").read_text(encoding="utf-8"))
        return int(held["port"]), str(held["token"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def http_get(port: int, token: str, after: int, timeout: int) -> dict:
    """One long-poll. Any failure (refused, timed out, an error status) is an OSError."""
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/inbox/wait?after={after}&timeout={timeout}",
                                 headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=timeout + 15) as r:
        try:
            return json.loads(r.read().decode("utf-8"))
        except ValueError as e:
            raise OSError(f"the engine answered something else: {e}") from None


def line(item: dict) -> str:
    kind = _KINDS.get(item.get("kind"), f"a {item.get('kind')}")
    instead = f" in place of item {item['replaces']}" if item.get("replaces") is not None else ""
    return f'plm-inbox: item {item["id"]}, {kind}: "{item.get("subject", "")}"{instead}. Run /plm-inbox.'


def _say(out, text: str) -> None:
    print(text, file=out)
    out.flush()


def wait(workspace: Path, after: int, out, get=http_get) -> int:
    """Block until a waiting item with an id above `after` exists, print one line per such
    item, and exit 0. No engine (or none reachable): one line, exit 2."""
    while True:
        engine = _engine(workspace)
        try:
            if engine is None:
                raise OSError("no daemon.json")
            body = get(engine[0], engine[1], after, WAIT_S)
        except OSError:
            _say(out, NO_ENGINE)
            return 2
        if body.get("items"):
            for item in body["items"]:
                _say(out, line(item))
            return 0


def watch(workspace: Path, out, get=http_get, retry_s: float = RETRY_S, stop=None, sleep=time.sleep,
          after: int = 0) -> int:
    """`wait` without exiting: every waiting item once (first those already there), then each
    new one. While the engine is down: one line, a try every `retry_s`, one line when it is back.
    `after`: only items with a higher id (started again, it says nothing already said).
    `stop` (for tests) ends it when it says so."""
    down = False
    while not (stop and stop()):
        engine = _engine(workspace)   # read again each time: a restarted engine may move port
        try:
            if engine is None:
                raise OSError("no daemon.json")
            body = get(engine[0], engine[1], after, WAIT_S)
        except OSError:
            if not down:
                _say(out, STOPPED)
                down = True
            sleep(retry_s)
            continue
        if down:
            _say(out, BACK)
            down = False
        for item in body.get("items", []):
            _say(out, line(item))
        after = max(after, int(body.get("top") or 0))
    return 0
