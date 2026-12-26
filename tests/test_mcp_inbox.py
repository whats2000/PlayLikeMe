# PlayLikeMe - the agent's inbox through MCP: get_inbox, close_item, item on propose, old names
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import shutil
from pathlib import Path

import anyio
import pytest
from mcp.server.fastmcp.exceptions import ToolError

from playlikeme.authoring.drafts import Author
from playlikeme.mcp import tools
from playlikeme.mcp.server import INSTRUCTIONS, build_mcp
from playlikeme.store.handoffs import HandoffQueue

from test_authoring_drafts import yaml_with
from test_handoff_pictures import _pic
from test_mcp_tools import _text, auth  # noqa: F401 (auth: a fixture)

FIXTURE = Path(__file__).parent / "fixtures" / "queue_2026_12_21.jsonl"


def _send(auth, words):
    return auth.handoff(None, words, [], scenario="toy")


def _returned(auth, reason):
    ref = auth.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "tune", Author("agent", "a"))
    auth.reject("toy", ref, reason)
    return next(h.id for h in auth.inbox() if h.kind == "returned")


def test_get_inbox_lists_waiting_items_oldest_first(auth):
    one = _send(auth, "the start button is not found")
    auth.clock.advance(5 * 60_000)
    two = _send(auth, "x" * 100)
    three = _send(auth, "done already")
    auth.close_item(three)
    four = auth.handoff(None, "better words", [], scenario="toy", rewrites=two)
    lines = _text(tools.get_inbox(auth)).splitlines()
    assert lines[0] == f"#{one} handoff new 5 min ago the start button is not found"
    assert lines[1] == f"#{four} handoff new just now better words in place of item {two}"
    assert not any(f"#{three} " in ln or f"#{two} " in ln for ln in lines)
    assert "get_inbox(id)" in lines[-1] and "close_item" in lines[-1]
    every = _text(tools.get_inbox(auth, include_all=True))
    assert f"#{three} handoff ended" in every and f"#{two} handoff withdrawn" in every
    assert f"replaced by item {four}" in every
    long = _send(auth, "y" * 100)
    assert f"#{long} handoff new just now {'y' * 79}…" in _text(tools.get_inbox(auth))


def test_get_inbox_says_when_nothing_waits(auth):
    assert _text(tools.get_inbox(auth)) == "nothing waits"


def test_get_inbox_whole_item_marks_read_listing_does_not(auth):
    i = _send(auth, "look at the menu")
    tools.get_inbox(auth)
    assert HandoffQueue(auth.ws.queue_file).item(i).state == "new"
    text = _text(tools.get_inbox(auth, i))
    assert "look at the menu" in text and f"item {i}" in text
    assert f"propose_change(..., item={i})" in text and f"close_item({i})" in text
    assert HandoffQueue(auth.ws.queue_file).item(i).state == "read"
    with pytest.raises(ToolError, match="^no item 99$"):
        tools.get_inbox(auth, 99)


def test_get_inbox_returned_item_says_the_reason_or_asks(auth):
    i = _returned(auth, "too loose")
    line = _text(tools.get_inbox(auth)).splitlines()[0]
    assert line.endswith('draft 1 of toy sent back: "too loose"') and line.startswith(f"#{i} returned new")
    whole = _text(tools.get_inbox(auth, i))
    assert "draft/1 of toy" in whole and '"too loose"' in whole and "title:" in whole
    auth.close_item(i)
    _returned(auth, "")
    assert _text(tools.get_inbox(auth)).splitlines()[0].endswith(
        "draft 2 of toy sent back, no reason given: ask the author in the chat")


def test_close_item_and_propose_item(auth):
    i = _send(auth, "look")
    assert _text(tools.close_item(auth, i)) == f"item {i} ended. Tell the author in the chat what you did."
    j = _send(auth, "fix it")
    out = _text(tools.propose_change(auth, "toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "fix", None,
                                     "agent", None, j))
    assert f"item {j} drafted" in out
    h = HandoffQueue(auth.ws.queue_file).item(j)
    assert (h.state, h.draft) == ("drafted", "draft/1")
    k = _returned(auth, "no")
    assert f"item {k} drafted" in _text(tools.restore_draft(auth, "toy", 2, k))
    auth.reject("toy", "draft/2", "still no")
    m = next(h.id for h in auth.inbox() if h.kind == "returned")
    assert f"item {m} ended" in _text(tools.delete_draft(auth, "toy", 2, m))
    assert HandoffQueue(auth.ws.queue_file).item(m).state == "ended"


def test_refusals_reach_the_agent(auth):
    w = _send(auth, "taken back")
    auth.withdraw_item(w)
    assert _text(tools.get_inbox(auth, w)) == f"item {w} was withdrawn by the author: do not act on it"
    with pytest.raises(ToolError, match=f"^the author withdrew item {w}$"):
        tools.close_item(auth, w)
    n = _send(auth, "first")
    m = auth.handoff(None, "second", [], scenario="toy", rewrites=n)
    assert _text(tools.get_inbox(auth, n)) == f"item {n} was replaced by item {m}: work on item {m}"
    with pytest.raises(ToolError, match=f"^item {n} was replaced by item {m}: work on item {m}$"):
        tools.propose_change(auth, "toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "fix", None, "agent", None, n)
    assert auth._repo("toy").draft_numbers() == []


def test_get_handoffs_and_reply_handoff_on_todays_queue(auth):
    q = HandoffQueue(auth.ws.queue_file)
    q.path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(FIXTURE, q.path)
    text = _text(tools.get_handoffs(auth))
    assert "handoff 8 (new," in text and "handoff 4 (seen," in text and "handoff 5" not in text
    assert q.item(8).state == "read"
    every = _text(tools.get_handoffs(auth, include_answered=True))
    assert "handoff 6 (answered," in every and "reply: not a bug: the wait is on purpose" in every
    assert "handoff 5 (answered," in every and "answered by draft/2" in every
    out = _text(tools.reply_handoff(auth, 4, "it is fine"))
    assert out.startswith("Deprecated: the author does not see this text in the panel.")
    assert q.item(4).state == "ended"


def test_status_ends_with_inbox_line(auth):
    assert "inbox:" not in _text(tools.get_status(auth))
    i = _send(auth, "a")
    _send(auth, "b")
    auth.read_item(i)
    assert _text(tools.get_status(auth)).splitlines()[-1] == "inbox: 2 waiting (1 not read)"
    assert _text(tools.list_scenarios(auth)).splitlines()[-1] == "inbox: 2 waiting (1 not read)"


def test_instructions_name_get_inbox():
    assert "Items the author passed from the panel wait in get_inbox. Tell the author in the chat " \
           "what you did with each." in INSTRUCTIONS


def test_no_reply_item_tool(auth):
    names = {t.name: t for t in anyio.run(build_mcp(auth).list_tools)}
    assert {"get_inbox", "close_item"} <= set(names) and "reply_item" not in names
    assert names["get_handoffs"].description.startswith("Deprecated: use get_inbox.")
    assert names["reply_handoff"].description.startswith("Deprecated: tell the author in the chat, then close_item.")
    assert "item" in names["propose_change"].inputSchema["properties"]


def test_a_rewrite_says_what_its_original_was(auth):
    """A rewritten draft sent back is a plain handoff: get_inbox on it names the original (which
    draft of which scenario), since the original itself only points back at it."""
    i = _returned(auth, "too loose")
    m = auth.handoff(None, "too loose, raise it less", [], scenario="toy", rewrites=i)
    whole = _text(tools.get_inbox(auth, m))
    assert f"it replaces item {i}, which the author rewrote: draft 1 of toy: too loose" in whole
    auth.close_item(m)
    f = auth.handoff(None, "once more", [], scenario="toy", rewrites=m)
    assert f"it follows item {m}, which the author rewrote: too loose, raise it less" in _text(tools.get_inbox(auth, f))


def test_a_sent_back_draft_carries_the_composers_text_and_pictures(auth):
    ref = auth.propose("toy", {"toy.yaml": yaml_with(go_threshold=0.8)}, "tune", Author("agent", "a"))
    prompt = '<handoff>\n@image1 (the status · get_handoff_image(<id>, "mark 1")) is wrong\n</handoff>'
    auth.reject("toy", ref, "@image1 is wrong", prompt=prompt, pictures={1: _pic(8, 8)},
                context={"marks": [{"n": 1, "target": {"kind": "dom", "ref": "status", "name": "status"}}]})
    [h] = auth.inbox()
    text = _text(tools.get_inbox(auth, h.id))
    assert 'reason: "@image1 is wrong"' in text
    assert f'get_handoff_image({h.id}, "mark 1")' in text and "<id>" not in text
    assert tools.get_handoff_image(auth, h.id, "mark 1")[0]["type"] == "image"
