# PlayLikeMe - `playlikeme inbox wait|watch` tell an agent of new items
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
import io
import json

from playlikeme import inbox_cli
from playlikeme.cli import build_parser


def _ws(tmp_path, port=47777, token="tok"):
    (tmp_path / "daemon.json").write_text(json.dumps({"port": port, "pid": 1, "token": token}), encoding="utf-8")
    return tmp_path


def _item(id, subject="coins are not read", kind="handoff", replaces=None):
    return {"id": id, "kind": kind, "subject": subject, "replaces": replaces}


class Flushes(io.StringIO):
    def __init__(self):
        super().__init__()
        self.flushed = []

    def flush(self):
        self.flushed.append(self.getvalue())


def test_wait_prints_waiting_items_and_exits(tmp_path):
    calls, out = [], io.StringIO()

    def get(port, token, after, timeout):
        calls.append((port, token, after))
        return {"items": [_item(14), _item(15, "draft 3 of toy: too loose", "returned"),
                          _item(16, "better words", replaces=12)], "top": 16}
    assert inbox_cli.wait(_ws(tmp_path), 13, out, get=get) == 0
    assert calls == [(47777, "tok", 13)]
    assert out.getvalue().splitlines() == [
        'plm-inbox: item 14, a handoff: "coins are not read". Run /plm-inbox.',
        'plm-inbox: item 15, a draft sent back: "draft 3 of toy: too loose". Run /plm-inbox.',
        "item 12 replaced by item 16: work on item 16",   # 12 may have been said: it is up to `after`
        'plm-inbox: item 16, a handoff: "better words" in place of item 12. Run /plm-inbox.']


def test_wait_blocks_until_an_add(tmp_path):
    answers = iter([{"items": [], "top": 0}, {"items": [], "top": 0}, {"items": [_item(1)], "top": 1}])
    out = io.StringIO()
    assert inbox_cli.wait(_ws(tmp_path), 0, out, get=lambda *a: next(answers)) == 0
    assert out.getvalue().count("plm-inbox: item 1,") == 1


def test_wait_says_when_no_engine(tmp_path):
    out = io.StringIO()
    assert inbox_cli.wait(tmp_path, 0, out, get=lambda *a: {"items": [], "top": 0}) == 2
    assert out.getvalue() == "plm-inbox: no engine runs on this folder.\n"

    def down(*a):
        raise ConnectionRefusedError("refused")
    out = io.StringIO()
    assert inbox_cli.wait(_ws(tmp_path), 0, out, get=down) == 2
    assert out.getvalue() == "plm-inbox: no engine runs on this folder.\n"


def test_watch_says_stop_and_back(tmp_path):
    ws = _ws(tmp_path)
    script = [
        {"items": [_item(1)], "top": 1},
        ConnectionRefusedError(), ConnectionRefusedError(), ConnectionRefusedError(),
        {"items": [_item(2), _item(3)], "top": 3},          # added while the engine was down
        {"items": [], "top": 3},
    ]
    afters, sleeps, out = [], [], io.StringIO()

    def get(port, token, after, timeout):
        afters.append(after)
        step = script.pop(0)
        if isinstance(step, Exception):
            raise step
        return step
    assert inbox_cli.watch(ws, out, get=get, sleep=sleeps.append, stop=lambda: not script) == 0
    assert out.getvalue().splitlines() == [
        'plm-inbox: item 1, a handoff: "coins are not read". Run /plm-inbox.',
        "plm-inbox: the engine stopped; trying again every 5 s.",
        "plm-inbox: the engine is back.",
        'plm-inbox: item 2, a handoff: "coins are not read". Run /plm-inbox.',
        'plm-inbox: item 3, a handoff: "coins are not read". Run /plm-inbox.']
    assert afters == [0, 1, 1, 1, 1, 3] and sleeps == [5.0, 5.0, 5.0]


def test_watch_reads_the_port_again_after_a_restart(tmp_path):
    ws = _ws(tmp_path, port=47001)
    ports, out = [], io.StringIO()

    def get(port, token, after, timeout):
        ports.append(port)
        if len(ports) == 1:
            _ws(tmp_path, port=47002)
            raise ConnectionRefusedError()
        return {"items": [], "top": 0}
    inbox_cli.watch(ws, out, get=get, sleep=lambda s: None, stop=lambda: len(ports) >= 2)
    assert ports == [47001, 47002]


def test_lines_flush(tmp_path):
    out = Flushes()
    inbox_cli.wait(_ws(tmp_path), 0, out, get=lambda *a: {"items": [_item(1), _item(2)], "top": 2})
    assert len(out.flushed) >= 2 and "item 1" in out.flushed[0] and "item 2" not in out.flushed[0]


def test_the_commands_parse():
    a = build_parser().parse_args(["inbox", "wait", "--after", "4", "--workspace", "w"])
    assert (a.command, a.action, a.after, str(a.workspace)) == ("inbox", "wait", 4, "w")
    a = build_parser().parse_args(["inbox", "watch"])
    assert (a.action, a.workspace) == ("watch", None)


def test_watch_rearmed_after_the_highest_seen_says_only_what_is_new(tmp_path, monkeypatch):
    """Monitor ends every 30 minutes and the skill starts the watch again: with --after it does not
    announce again every item still waiting (which the agent may have left to ask the author)."""
    ws = _ws(tmp_path)
    afters, out = [], io.StringIO()
    script = [{"items": [_item(8)], "top": 8}]

    def get(port, token, after, timeout):
        afters.append(after)
        return script.pop(0)
    assert inbox_cli.watch(ws, out, get=get, stop=lambda: not script, after=7) == 0
    assert afters == [7]
    from playlikeme import cli
    seen = {}
    monkeypatch.setattr(inbox_cli, "watch", lambda w, o, after=0: seen.setdefault("after", after) and 0)
    cli.main(["inbox", "watch", "--after", "7", "--workspace", str(ws)])
    assert seen["after"] == 7


def _gone(id, replaced_by=None):
    return {"id": id, "replaced_by": replaced_by}


def test_wait_says_when_an_item_is_withdrawn_or_replaced(tmp_path):
    out = io.StringIO()
    body = {"items": [_item(9, "better words", replaces=4)], "top": 9,
            "withdrawn": [_gone(3), _gone(4, 9)], "open": [5, 9]}
    assert inbox_cli.wait(_ws(tmp_path), 8, out, get=lambda *a, **k: body) == 0
    assert out.getvalue().splitlines() == [
        "item 3 withdrawn by the author: stop work on it",
        "item 4 replaced by item 9: work on item 9",
        'plm-inbox: item 9, a handoff: "better words" in place of item 4. Run /plm-inbox.']


def test_wait_exits_on_a_withdraw_alone(tmp_path):
    out = io.StringIO()
    answers = iter([{"items": [], "top": 5, "withdrawn": [], "open": [5]},
                    {"items": [], "top": 5, "withdrawn": [_gone(5)], "open": []}])
    assert inbox_cli.wait(_ws(tmp_path), 5, out, get=lambda *a, **k: next(answers)) == 0
    assert out.getvalue() == "item 5 withdrawn by the author: stop work on it\n"


def test_a_replace_told_only_by_the_new_item_is_said_too(tmp_path):
    """The replace came between two waits: the engine gives the new item only. One the mailbox
    had already said is told replaced; one it never said is not."""
    out = io.StringIO()
    body = {"items": [_item(9, "again", replaces=4), _item(10, "and again", replaces=9)], "top": 10,
            "withdrawn": [], "open": [10]}
    inbox_cli.wait(_ws(tmp_path), 8, out, get=lambda *a, **k: body)
    assert out.getvalue().splitlines() == [
        "item 4 replaced by item 9: work on item 9",
        'plm-inbox: item 9, a handoff: "again" in place of item 4. Run /plm-inbox.',
        'plm-inbox: item 10, a handoff: "and again" in place of item 9. Run /plm-inbox.']


def test_watch_passes_what_it_knows_and_never_repeats_a_line(tmp_path):
    ws = _ws(tmp_path)
    script = [
        {"items": [_item(1), _item(2)], "top": 2, "withdrawn": [], "open": [1, 2]},
        {"items": [], "top": 2, "withdrawn": [_gone(1)], "open": [2]},
        {"items": [_item(3, "new words", replaces=2)], "top": 3, "withdrawn": [_gone(2, 3)], "open": [3]},
        {"items": [_item(1, "back")], "top": 3, "withdrawn": [], "open": [1, 3]},   # restored
    ]
    calls, out = [], io.StringIO()

    def get(port, token, after, timeout, known=None):
        calls.append((after, known))
        return script.pop(0)
    assert inbox_cli.watch(ws, out, get=get, stop=lambda: not script) == 0
    assert calls == [(0, None), (2, [1, 2]), (2, [2]), (3, [3])]
    assert out.getvalue().splitlines() == [
        'plm-inbox: item 1, a handoff: "coins are not read". Run /plm-inbox.',
        'plm-inbox: item 2, a handoff: "coins are not read". Run /plm-inbox.',
        "item 1 withdrawn by the author: stop work on it",
        "item 2 replaced by item 3: work on item 3",
        'plm-inbox: item 3, a handoff: "new words" in place of item 2. Run /plm-inbox.',
        'plm-inbox: item 1, a handoff: "back". Run /plm-inbox.']


def test_the_query_carries_known(monkeypatch):
    seen = {}

    class Answer:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return b'{"items": [], "top": 0}'

    def urlopen(req, timeout):
        seen["url"] = req.full_url
        return Answer()
    monkeypatch.setattr(inbox_cli.urllib.request, "urlopen", urlopen)
    inbox_cli.http_get(47777, "tok", 4, 60, known=[2, 4])
    assert seen["url"].endswith("/api/inbox/wait?after=4&timeout=60&known=2,4")
    inbox_cli.http_get(47777, "tok", 4, 60)
    assert "known" not in seen["url"]


def test_the_words_are_utf_8_whatever_the_system_prints_in(tmp_path, monkeypatch):
    """An agent reads the lines from a pipe, where Windows gives a program the system's old code page."""
    import sys
    from playlikeme import cli
    raw = io.BytesIO()
    monkeypatch.setattr(sys, "stdout", io.TextIOWrapper(raw, encoding="cp950", errors="replace"))
    monkeypatch.setattr(inbox_cli, "wait", lambda w, after, out: inbox_cli._say(out, inbox_cli.line(_item(1, "這張圖 한국어"))) or 0)
    assert cli.main(["inbox", "wait", "--workspace", str(_ws(tmp_path))]) == 0
    assert raw.getvalue().decode("utf-8").strip() == 'plm-inbox: item 1, a handoff: "這張圖 한국어". Run /plm-inbox.'
