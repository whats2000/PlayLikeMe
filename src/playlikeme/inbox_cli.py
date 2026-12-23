# PlayLikeMe - `playlikeme inbox wait|watch`: an agent's mailbox
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""How an agent hears of what the author hands over, only once the author started it
(`/plm-inbox watch`). Both commands hold the engine's long-poll `GET /api/inbox/wait`, which
answers as soon as an item is added, withdrawn, replaced or restored: they poll nothing. Each
item is one line telling the agent to run /plm-inbox (a restored one is said again); an item it
may be working on that the author withdrew or a rewrite replaced is one line telling it to stop.
`watch` never exits on its own and says when the engine stops and when it is back, so its silence
never hides a stop."""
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


def http_get(port: int, token: str, after: int, timeout: int, known: list[int] | None = None) -> dict:
    """One long-poll; `known`, the waiting items already said (the engine tells which of them
    went). Any failure (refused, timed out, an error status) is an OSError."""
    query = f"after={after}&timeout={timeout}" + (f"&known={','.join(map(str, known))}" if known is not None else "")
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/inbox/wait?{query}",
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


def gone_line(item: dict) -> str:
    if item.get("replaced_by") is not None:
        return f"item {item['id']} replaced by item {item['replaced_by']}: work on item {item['replaced_by']}"
    return f"item {item['id']} withdrawn by the author: stop work on it"


def _say(out, text: str) -> None:
    print(text, file=out)
    out.flush()


def _tell(out, body: dict, after: int) -> bool:
    """Print what one answer holds: first each item withdrawn or replaced (also a replace the
    engine gives only by the new item, when the old one was said: its id is up to `after`), then
    each waiting item. Whether anything was said."""
    said = False
    told = set()
    for g in body.get("withdrawn") or []:
        _say(out, gone_line(g))
        told.add(g["id"])
        said = True
    for item in body.get("items") or []:
        old = item.get("replaces")
        if old is not None and old <= after and old not in told:
            _say(out, gone_line({"id": old, "replaced_by": item["id"]}))
            told.add(old)
        _say(out, line(item))
        said = True
    return said


def wait(workspace: Path, after: int, out, get=http_get) -> int:
    """Block until a waiting item with an id above `after` exists, or one of those up to `after`
    is withdrawn, replaced or restored while it waits; print one line each, and exit 0. No engine
    (or none reachable): one line, exit 2."""
    while True:
        engine = _engine(workspace)
        try:
            if engine is None:
                raise OSError("no daemon.json")
            body = get(engine[0], engine[1], after, WAIT_S)
        except OSError:
            _say(out, NO_ENGINE)
            return 2
        if _tell(out, body, after):
            return 0


def watch(workspace: Path, out, get=http_get, retry_s: float = RETRY_S, stop=None, sleep=time.sleep,
          after: int = 0) -> int:
    """`wait` without exiting: every waiting item once (first those already there), then each
    new or restored one, and each one withdrawn or replaced. While the engine is down: one line, a
    try every `retry_s`, one line when it is back. `after`: only items with a higher id (started
    again, it says nothing already said). `stop` (for tests) ends it when it says so."""
    down = False
    known = None   # the waiting items said, as the engine last gave them: a withdraw between two waits is told
    while not (stop and stop()):
        engine = _engine(workspace)   # read again each time: a restarted engine may move port
        try:
            if engine is None:
                raise OSError("no daemon.json")
            body = get(engine[0], engine[1], after, WAIT_S, **({"known": known} if known is not None else {}))
        except OSError:
            if not down:
                _say(out, STOPPED)
                down = True
            sleep(retry_s)
            continue
        if down:
            _say(out, BACK)
            down = False
        _tell(out, body, after)
        if isinstance(body.get("open"), list):   # an older engine gives none: it is asked as before
            known = body["open"]
        after = max(after, int(body.get("top") or 0))
    return 0
