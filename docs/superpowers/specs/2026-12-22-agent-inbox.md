# The agent's inbox

Status: built (branch port/inbox). It now lives in design.md: What the engine
stores (the inbox and drafts rows), The agent's inbox, the agent files table and
Compatibility; design.md wins where the two differ. Rewritten 2026-12-23 to the approved demo plm2-inbox
(branch `demo/plm2-inbox`, 9bf5a7c..e7b076d). What changed from the earlier
version of this spec:

- **The panel shows where each item is, not a conversation.** The talk with
  the agent stays in the agent's chat in VS Code. Gone: replies (the
  `reply_item` tool, the reply box, the agent's words on an item), close
  reasons (`close_item(id, why)`), the author's Done.
- **Five states instead of four**: `new`, `read`, `drafted`, `ended`,
  `withdrawn`. `done` is split into `drafted` (a draft came of it) and
  `ended` (dealt with, no draft).
- **No edit in place.** Gone: editing an unread handoff (`PUT`, the `edit`
  op, `compose`, `edited_at`, 更新, the "read meanwhile" line). Instead
  **重新編寫** copies any item into the composer, and sending makes a new
  item, which replaces the original while it still waits, or follows it.
- **20 kept in all**, never counting a waiting item out: every waiting item
  stays and shows (see Owner decisions).

Touches design.md: What the engine stores (the inbox and drafts rows), The
agent's roles > Handing over from the panel (new: The agent's inbox), Author
setup (the agent files table), Editing by hand > One write path, and
Compatibility (MCP tools). It replaces the layers of "Notifying the agent" in
`2026-12-07-author-panel-mcp.md`.

Contradictions with design.md, settled by this spec (the demo decided them):

- **What the engine stores, inbox row** said "Of the items dealt with, the
  newest 20 stay", and the code (`HandoffQueue.keep_newest`) protects only
  `new` items. Now: every waiting item (`new`, `read`) stays; the rest fill
  up to 20 in all, newest first.
- **The inbox row and `docs/ui-data-contract.md`** said a withdrawn handoff
  loses its files at once. Now it keeps them: Restore and 重新編寫 need them.
- **Handing over from the panel** says `get_handoffs` gives the agent the
  prompt. It still does, deprecated in favour of `get_inbox`.

## What the author expects

- They press Send in the composer, or send a draft back, and the agent gets
  it. Nothing they pass is lost, however long the agent takes.
- They see in the panel, for each thing they handed over, only where it is:
  not read yet, read, a draft handed in (which they can open to review),
  ended with no draft, or withdrawn. What they talk about with the agent is
  in the agent's chat, where they talk.
- What still waits is on top, never hidden.
- A thing handed over wrongly or too soon can be withdrawn, or rewritten and
  sent again, without losing what was sent.
- The agent acts on its own only if they agreed to it. Without that, the
  agent looks when they type `/plm-inbox`.

## Items and their states

One inbox, `workspace/queue/handoffs.jsonl`, holds every item. Each item has
one id from one counter (today's handoff ids go on) and a kind:

| Kind | Added when | Carries |
|---|---|---|
| `handoff` | the author sends from the composer | as today: prompt, note (the words), marks, context (with the marks' targets and the header line's parts), pictures, frame copies; and `replaces` or `follows` when sent from 重新編寫 |
| `returned` | the author sends a draft back (`reject`) | scenario, draft number, the reason (may be empty) |

States, and who moves an item there:

| State | Panel word | Means | Reached by |
|---|---|---|---|
| `new` | 未讀 | the agent has not read it | add, 復原 of a withdraw |
| `read` | 已讀 | the agent read it whole, no result yet | `get_inbox(id)` (and the deprecated `get_handoffs`); a listing is not reading |
| `drafted` | 已提交 · 草稿 N | the agent made a draft of it | `propose_change(..., item=id)`; `propose_change(incident=)` on the open handoff of that incident (as today); `restore_draft(..., item=id)` |
| `ended` | 已結束 | dealt with, no draft | `close_item(id)`; `delete_draft(..., item=id)`; the engine, when a `returned` item's draft or scenario is gone; the deprecated `reply_handoff` |
| `withdrawn` | 已撤回 | the author took it back, or a rewrite replaced it | 撤回 in the open item; sending a rewrite of a waiting item |

`new` and `read` are **waiting**. Old lines read as: `seen` → `read`;
`answered` with a draft → `drafted`, without → `ended`.

Reasons:

- **Reading is not dealing.** `get_handoffs` marks items seen today, so an
  agent that listed and stopped leaves nothing open. Here `read` items are
  waiting too, on top in the panel, never dropped.
- **No words on the item.** The author reads the agent in the chat, where
  they can answer; the panel showing half of that talk made two places to
  look. An item says only its state, and for `drafted` the draft, with
  **審閱草稿 N**, which opens that draft's review.
- **Asking the author is not dealing.** When it is unclear (a draft sent
  back with no reason, words that could mean two things), the agent asks in
  the chat. The item stays `read` until one of the actions above.
- **A drafted item's draft follows its replacements.** When the agent
  replaces that draft (`propose_change(replaces=n)`), the item points at the
  newer draft, so 審閱草稿 always opens the one that waits. A draft that is
  gone (deleted) leaves "草稿 N" without the button.
- **The author's own restore or delete of a sent-back draft** (in the
  draft archive) withdraws the open `returned` item about it: the author
  settled it, and the agent must not act on it.

### What the agent may do to an item

| Item is | `get_inbox(id)` | `propose_change(item=)` | `close_item` | `restore_draft`/`delete_draft(item=)` |
|---|---|---|---|---|
| waiting | shows it, `new` → `read` | drafted | ended | drafted / ended |
| `drafted` | shows it, says the draft | only with `replaces` = its draft (the item follows); else refused | refused | refused |
| `ended` | shows it | refused | refused (no change) | refused |
| `withdrawn` by the author | says "withdrawn by the author: do not act on it" | refused: "the author withdrew item N" | refused, same | refused, same |
| `withdrawn`, replaced | says "replaced by item M: work on M" | refused: "item N was replaced by item M: work on item M" | refused, same | refused, same |

Every refusal happens before anything is written: `propose_change` refuses
before it makes a draft or uses a draft number.

## The author's side

### Withdraw and restore

- **撤回** is in the open item (× icon), on a waiting item only. The list
  rows have no hover icon. The item becomes `withdrawn` at once and the
  agent sees it so (`get_inbox`, the mailbox's next look); its toast's 復原
  puts it back as it was (`new` or `read`).
- **復原** (Restore) in a withdrawn item does the same later, as long as the
  item is kept. A replaced item has no restore of its own (its replacement
  holds its place; see below).
- A withdrawn item keeps its files until it falls out of the 20: Restore
  and 重新編寫 need them. Its note on the incident goes at withdraw and comes
  back at restore, as today.

### 重新編寫 (rewrite)

On **any** item, 重新編寫 copies its words and marks (with their pictures)
into the composer, setting the author's unsent words and marks aside (they
come back after). The title bar says 重新編寫 #N with ←; ← or Esc sends
nothing and goes back to the item, with a toast 沒有重交 #N · 復原 that
reopens the rewrite with what was typed. The composer works as usual (marks,
預覽). Sending makes a **new item**:

- **The original still waits** (`new`, `read`): the new item carries
  `replaces: N`, and the original becomes `withdrawn`, replaced, shown as
  由 #M 取代; the new one shows 取代 #N. Send's tooltip says so (交出新的一則，
  取代 #N). The send toast says 已交給 Agent，取代 #N · 復原, and 復原 undoes
  both: the new item withdrawn, the original back as it was.
- **The original is `drafted`, `ended` or `withdrawn` by the author**: it
  stays as it is; the new item carries `follows: N` and shows 接著 #N. The
  send toast is the usual one; 復原 withdraws the new item.
- **Withdrawing a replacing item later** (撤回 in it, while it waits) gives
  the original back as it was, as the toast's 復原 does. Restoring that
  withdrawn replacing item puts it back replacing the original again when
  the original still waits; when the original no longer waits, it is
  restored as following it (接著 #N).

A frame a rewritten mark points at is read from the original item's copy
when its run is gone, and the new item copies it again: a rewrite never
depends on the run.

Why a new item and not an edit: the agent may have read the original. An
edit would change words under an agent that already acts on them; a new
item is news the mailbox wakes for, and a replaced one is refused with the
new item's number, so the agent never works from words that changed.

### The list

- Waiting items (`new`, `read`) on top under 還在等 N, with the hint row:
  在 VS Code 的 Agent 對話輸入 `/plm-inbox` 「現在」 and `/plm-inbox watch`
  「持續」; a click copies the command (toast 已複製 …, or, when the host
  keeps the clipboard, 沒能複製：請在 VS Code 的 Agent 對話輸入 …). While a
  mailbox is listening the hint row is "Agent 正在聽" instead.
- Then the rest, newest first, under 處理過的 N.
- Each row: kind icon, the words (a returned draft: 退回草稿 N：reason),
  under them how it stands (草稿 N, 取代 #N, 接著 #N, 由 #M 取代), the state
  dot and word, the age (full time in the tooltip).
- The inbox icon carries a quiet count of waiting items.

## Cleaning up (the inbox row)

Every waiting item stays, with no limit: a pile is shown, never expired.
The rest (`drafted`, `ended`, `withdrawn`) fill up to 20 items in all,
newest first; older ones go with their files (`pics/<id>/`, `frames/<id>/`,
`shots/<id>.png`) and their queue lines. When 20 or more wait, nothing else
is kept. A `returned` item owns no files; its draft is the draft's own row.
If that draft or its scenario is deleted by other means, the engine ends
the item: nothing else could. Files of no item go at start (as today).

An upgrade cannot move: an older release's lines for things this design
dropped. There are none written by a release (`reply_item`, `edit`,
`compose`, `edited_at` were never built); a released `answer` line's text
(from `reply_handoff`, or `restored draft/N` from `restore_draft(item=)`)
is kept on its line, folded to `ended`, and shown to nobody in the panel.
It goes with its item. `get_handoffs` (deprecated) still shows it.

## Pull: `/plm-inbox`

Every agent has it, and it is how the inbox works without a mailbox. The
command tells the agent to:

1. Call `get_inbox()`: one line per waiting item, oldest first.
2. For each, oldest first: read it whole (`get_inbox(id)`), deal with it by
   the plm-authoring rules, and end it with `propose_change(item=)` or
   `close_item`. Tell the author in the chat what was done, and ask where
   it is unclear; that item then waits.
3. End by saying in the chat what still waits and why.

Where it lives. One procedure, `.agents/skills/plm-inbox/SKILL.md`, and a thin
file per vendor that names it, all committed; a test keeps them alike, as it
does for plm-authoring:

| Agent | File | Typed as |
|---|---|---|
| Claude Code | `.claude/skills/plm-inbox/SKILL.md` | `/plm-inbox` |
| Codex | `.agents/skills/plm-inbox/SKILL.md` (itself) | `$plm-inbox`, or by naming it |
| Gemini CLI | `.gemini/commands/plm-inbox.toml` | `/plm-inbox` |
| Cursor | `.cursor/commands/plm-inbox.md` | `/plm-inbox` |
| VS Code (Copilot) | `.github/prompts/plm-inbox.prompt.md` | `/plm-inbox` |

Each vendor's project-command format is checked against its current docs
when built. A vendor with none still has the skill and the AGENTS.md line.

- `AGENTS.md` gets one line: what the author passes from the panel is in the
  inbox, read with `/plm-inbox`.
- The MCP server's instructions add: "Items the author passed from the panel
  wait in get_inbox. Tell the author in the chat what you did with each."
- `get_status` and `list_scenarios` end with `inbox: N waiting (M not read)`
  when N > 0, so any agent that looks at the engine learns of a pile.

The old spec's prompt hook (`UserPromptSubmit`) and `vscode://` prefill are
dropped: the hook fires on every prompt for one vendor, and the prefill still
needs Enter. The command does both jobs for every vendor.

## Push: the mailbox, only with consent

The mailbox never starts by itself. The author starts it, `/plm-inbox watch`,
or says yes when the agent offers it in words. `/plm-inbox stop` ends it. It
lasts for the chat session.

**How it learns of new items.** A CLI command that waits on the engine:

- `uv run playlikeme inbox wait [--after <id>]` blocks until a waiting item
  with a higher id exists, prints one line per such item
  (`plm-inbox: item 14, a handoff: "coins are not read". Run /plm-inbox.`)
  and exits.
- `uv run playlikeme inbox watch` does the same without exiting: one line
  per new item. It prints one line when the engine stops and one when it
  is back, and retries every 5 s meanwhile, so silence never hides a stop.
- Both read the port from `workspace/daemon.json` and the token from the
  workspace, and call a long-poll endpoint `GET /api/inbox/wait?after=<id>`
  that holds the request up to 60 s on a bus subscription. They poll nothing.

A rewrite is a new item with a higher id, so the mailbox wakes for it; its
line says `in place of item N` when it replaces one.

The daemon publishes `{"type": "inbox", "waiting": N, "unread": M, "new":
id|null, "listening": bool}` on the bus whenever an item is added or
changes state, and when `listening` changes (true while a wait request is
held, and 5 s after). Today adding a handoff publishes nothing.

Per vendor: Claude Code runs `inbox watch` under its Monitor tool. Monitor
lives at most 30 minutes, so the skill says to re-arm it on expiry until
`stop`. Other agents with a background shell run `inbox wait` and run it
again after each line. An agent with neither has only `/plm-inbox`.

On a line, the agent runs the `/plm-inbox` procedure at once (owner's
decision): it deals with what is clear, and asks the author where it is not.

Why not the existing `/ws`: it carries every step of every run, which
Monitor would stop as a firehose, and other vendors cannot open a websocket.
Why not watching the queue file: every read also appends to it, and
watching a file means polling the disk.

## MCP changes and compatibility

New, additive (Compatibility: MCP tools):

| Tool | Does |
|---|---|
| `get_inbox(id=None, include_all=False)` | Without `id`: one line per waiting item, oldest first: id, kind, state, age, subject, and `in place of item N` / `follows item N`. `include_all` adds the others kept, each with its state (and draft). With `id`: the item whole (a handoff as `get_handoffs` writes it; a returned draft as its scenario, draft, reason and what it changed), then `new` → `read`. A withdrawn one says so (table above). Text only: images by `get_handoff_image(id, which)`, which takes any item id |
| `close_item(id)` | Ends a waiting item with no draft. The agent tells the author in the chat why |
| `propose_change(..., item=None)` | New optional argument: the draft makes that item `drafted` |

Changed, same signature:

- `restore_draft(scenario, draft, item=None)`: `item` becomes `drafted`
  (with that draft), not answered with words. Refusals as the table above.
- `delete_draft(scenario, draft, item=None)`: `item` becomes `ended`.

Kept working, deprecated, removed only in a major version:

- `get_handoffs`: lists only `handoff` items, as now, with `seen`/`answered`
  words. Its description starts "Deprecated: use get_inbox". It still marks
  what it shows read. It no longer counts as dealing.
- `reply_handoff(id, text)`: still ends the handoff (`ended`), keeping the
  text on its queue line for older readers; the answer tells the agent
  "Deprecated: the author does not see this text in the panel. Tell them in
  the chat; end items with close_item or propose_change(item=)."

Never built, so dropped with no deprecation: `reply_item`, close reasons
(`why`), the inbox edit route and its fields (`compose`, `edited_at`).

The queue file is a workspace file, a public contract. New lines are
additive:

- A `returned` item's `add` line also carries `incident: null`, `note` (the
  reason) and `marks: []`, so an older release reads it as a free handoff.
- `drafted` and `ended` are written as today's `answer` op (`draft` set or
  null, `text` null, plus `by`), so an older release reads them as answered.
- A rewrite's `add` carries `replaces` or `follows`; a replacing add is
  followed by a `withdraw` line for the original with `by: <new id>`, which
  an older release reads as a plain withdraw. The new fold takes the
  replace from the `add` line alone, so a crash between the two lines
  leaves the original replaced.
- `unwithdraw` and `unreplace` are new ops; an older release ignores them
  (it only matters across a downgrade, and leaves an item withdrawn).
- Old `seen` and `answer` lines fold as said above.

Tests cover reading a queue written by today's release and an older
release's fold of a new one (a frozen copy of today's fold).

## Skill changes

- New `plm-inbox` skill (procedure above, and the mailbox: start only when
  the author asks or agrees, re-arm Monitor on expiry, stop on `stop`).
- plm-authoring: "a handoff from the panel" becomes "an item in the inbox";
  end every item you work on with `propose_change(item=)` or `close_item`,
  and say what you did in the chat; a replaced item is not worked on, its
  replacement is; a pile you cannot deal with is told to the author.
- The agent files table in design.md (Author setup) gets the new files.

## How it is checked

- Store: a queue with every state of both kinds; `keep_newest` keeps every
  waiting item and fills to 20 with the newest of the rest; old `seen` and
  `answer` lines fold right; a released queue loads; an older release reads
  a new queue; a returned item ends when its draft or scenario goes.
- Each agent action moves the item as the tables say, from MCP and from the
  API; reading does not; every refusal writes nothing.
- Rewrite: replaces a waiting original, follows an ended one, the undo
  brings the original back as it was, withdrawing the replacement does too,
  restoring it replaces again.
- `inbox wait`: returns at once if an item waits, blocks otherwise, wakes
  on an add, prints the engine-stopped line when the daemon goes.
- The vendor files name the skill (a test, as for plm-authoring).
- Live: on a running engine, send a handoff and a draft back from the panel
  in VS Code; run `/plm-inbox` in Claude Code and see both leave 還在等 in
  the panel. Rewrite a waiting item and see the agent refused on the old
  one. Then `/plm-inbox watch`, send another, and see it picked up within
  seconds, and again after Monitor is re-armed.

## Owner's decisions

2026-12-22, kept:

1. **On a mailbox line the agent acts**: it deals with what is clear and
   asks the author where it is not.
2. **The agent may offer the mailbox**, and it starts only when the author
   agrees.
3. **The agent may delete an archived draft** when it is clearly of no use
   (replaced, out of date), and asks the author when that is not clear.
4. **A pile is shown, not alarmed**: what the author handed over is listed,
   the waiting items on top, with how to get the agent to take them
   (`/plm-inbox` now, `/plm-inbox watch` ongoing).
5. **A draft the agent's own newer draft replaced is not an item.**

2026-12-22, replaced by the demo plm2-inbox (2026-12-23): "closing is its
own step, apart from `reply_item`" (there is no reply; `close_item` is the
agent's end), the author's Done, and editing an unread handoff.

2026-12-23 (demo plm2-inbox): the five states; the conversation stays in the
chat; 重新編寫 makes a new item that replaces a waiting original or follows
another; withdraw only in the open item; 20 kept.

## Owner decisions (2026-12-23)

1. **Every waiting item stays and shows; the rest fill up to 20 in all.**
   (Replaced 2026-12-23: the rest go 7 days after they were dealt with,
   spec `2026-12-23-inbox-time-limit.md`.)
   The demo's list cut at 20, which would hide waiting items past 20
   (against decision 4). The owner chose to keep and show every waiting
   item; only items dealt with (drafted, ended, withdrawn) are dropped, the
   oldest first, once there are more than 20 items in all.
2. **The author ends an item by withdrawing it.** The approved demo has no
   author's Done: an end is the agent's report, a withdraw is the author's
   end, so no operation on an item is only the agent's.
