# The agent's inbox

Status: spec, not built. Touches design.md: What the engine stores (the inbox
and drafts rows), The agent's roles > Handing over from the panel, Author
setup (the agent files table), Editing by hand > One write path, and
Compatibility (MCP tools, agent setup files). It replaces the layers of
"Notifying the agent" in `2026-12-07-author-panel-mcp.md`.

Contradictions found, for the owner to settle:

- **What the engine stores, inbox row** says "Of the items dealt with, the
  newest 20 stay" and marks it built. The code (`HandoffQueue.keep_newest`)
  protects only items never listed (`new`). A handoff the agent listed but
  never answered (`seen`) is dropped once 20 newer ones exist. This spec
  keeps every item not dealt with; the row's "built" is true only after that.
- **Handing over from the panel** says `get_handoffs` gives the agent the
  prompt. It still does, but it is deprecated here in favour of `get_inbox`.
- **One write path**: today the agent can answer a handoff and the panel
  cannot even list handoffs (it only adds and withdraws them). Nothing deletes
  an archived draft, from either side. This spec lists the panel parts that
  close those gaps as demo work.

## What the author expects

- They press Send in the composer, or send a draft back, and the agent gets
  it. Nothing they pass is lost, however long the agent takes.
- They can see, in the panel, what the agent has not read yet and what it
  read but has not dealt with. A pile of waiting items is shown, never hidden.
- They can see how each item ended: the agent's answer, the draft it made,
  or that it was restored or deleted.
- The agent acts on its own only if they agreed to it. Without that, the
  agent looks when they type `/plm-inbox`.
- Whatever the agent does to an item, they can do in the panel too.

## Items and their lifecycle

One inbox, `workspace/queue/handoffs.jsonl`, holds every item. Each item has
one id from one counter (today's handoff ids go on) and a kind:

| Kind | Added when | Carries |
|---|---|---|
| `handoff` | the author sends from the composer | as today: prompt, note, marks, pictures, frame copies |
| `returned` | the author sends a draft back (`reject`) | scenario, draft number, the reason (often empty: the panel sends none today) |

Later kinds join the same way: a new `kind`, listed by `get_inbox`.

States: `new` (not read), `read` (shown in full to the agent, not dealt
with), `done` (dealt with), `withdrawn` (the author took it back). `seen` in
old lines reads as `read`; `answered` as `done`.

**Dealt with** means one of these, by the agent or the author:

| How | Through MCP | In the panel |
|---|---|---|
| An answer in words | `reply_item(id, text)` | a reply box on the item |
| A draft | `propose_change(..., item=id)` | not by hand today: a hand edit is a draft (One write path), so it takes `item` too |
| A sent-back draft restored | `restore_draft(scenario, draft, item=id)` | the archive's Restore |
| A sent-back draft deleted | `delete_draft(scenario, draft, item=id)` | the archive's Delete |
| The author withdrew it | none (the author's) | 復原, as today |
| Done, nothing to change | `reply_item(id, text)`: the text says why | Done on the item, with an optional line |

Reasons:

- Reading is not dealing. `get_handoffs` marks items seen today, so an agent
  that listed and then stopped leaves nothing open. Here the panel shows
  `read` items as waiting too, and they are never dropped.
- An explicit done is a reply, not a separate flag. Every closed item then
  says in words why it closed, and the author reads one thing, not a state.
- A draft made for an item closes it. `propose_change` already closes the
  open handoff of the same incident; `item` makes that explicit for every
  kind.
- Asking the author is not dealing. When a sent-back draft has no reason,
  the agent asks in the chat (or says the author can send a handoff that
  marks what is wrong). The item stays `read` until the answer leads to one
  of the actions above.

**Cleaning up** (the inbox row): an item stays until it is dealt with, with
no limit. Of items done or withdrawn, the newest 20 stay; older ones go with
their files. A `returned` item points at a draft in its scenario and owns no
files. If that draft or its scenario is deleted by other means, the item
closes itself with a reply saying so: its subject is gone, and nothing else
could close it.

## Pull: `/plm-inbox`

Every agent has it, and it is how the inbox works without a mailbox. The
command tells the agent to:

1. Call `get_inbox()`: one line per open item, oldest first.
2. For each, oldest first: read it whole (`get_inbox(id)`), deal with it by
   the plm-authoring rules, and close it as the table says. Ask the author
   when it is unclear; that item then waits.
3. End by saying what is still open and why.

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
  wait in get_inbox."
- `get_status` and `list_scenarios` end with `inbox: N open (M not read)`
  when N > 0, so any agent that looks at the engine learns of a pile.

The old spec's prompt hook (`UserPromptSubmit`) and `vscode://` prefill are
dropped: the hook fires on every prompt for one vendor, and the prefill still
needs Enter. The command does both jobs for every vendor.

## Push: the mailbox, only with consent

The mailbox never starts by itself. The author starts it, `/plm-inbox watch`,
or says yes when the agent offers it in words. `/plm-inbox stop` ends it. It
lasts for the chat session.

**How it learns of new items.** A CLI command that waits on the engine:

- `uv run playlikeme inbox wait [--after <id>]` blocks until an open item
  with a higher id exists, prints one line per such item
  (`plm-inbox: item 14, handoff about coins. Run /plm-inbox.`) and exits.
- `uv run playlikeme inbox watch` does the same without exiting: one line
  per new item. It prints one line when the engine stops and one when it
  is back, and retries every 5 s meanwhile, so silence never hides a stop.
- Both read the port from `workspace/daemon.json` and the token from the
  workspace, and call a new long-poll endpoint `GET /api/inbox/wait?after=<id>`
  that holds the request up to 60 s on a bus subscription. They poll nothing.

The daemon publishes `{"type": "inbox", "open": N, "unread": M, "new": id}`
on the bus whenever an item is added or changes state. Today adding a
handoff publishes nothing.

Per vendor: Claude Code runs `inbox watch` under its Monitor tool. Monitor
lives at most 30 minutes, so the skill says to re-arm it on expiry until
`stop`. Other agents with a background shell run `inbox wait` and run it
again after each line. An agent with neither has only `/plm-inbox`.

On a line, the agent tells the author and runs the `/plm-inbox` procedure.

Why not the existing `/ws`: it carries every step of every run, which
Monitor would stop as a firehose, and other vendors cannot open a websocket.
Why not watching the queue file: every read (`seen`) also appends to it, and
watching a file means polling the disk.

## MCP changes and compatibility

New, additive (Compatibility: MCP tools):

| Tool | Does |
|---|---|
| `get_inbox(id=None, include_done=False)` | Without `id`: one line per open item, oldest first, each with its id, kind, state, age and subject. With `id`: the item whole (a handoff as `get_handoffs` writes it; a returned draft as its scenario, draft, reason and what it changed), then marked `read`. Text only: images by `get_handoff_image(id, which)`, which takes any item id |
| `reply_item(id, text)` | Answers any item and closes it |
| `restore_draft(scenario, draft, item=None)` | Takes an archived draft back to pending (the panel's restore); closes `item` |
| `delete_draft(scenario, draft, item=None)` | Deletes an archived draft (branch, trial results, then `git gc --auto`); refuses a pending one; closes `item` |
| `propose_change(..., item=None)` | New optional argument: the draft closes that item |

Kept working, deprecated, removed only in a major version:

- `get_handoffs`: lists only `handoff` items, as now. Its description
  starts "Deprecated: use get_inbox". It no longer counts as dealing.
- `reply_handoff`: same as `reply_item` on a handoff.

The queue file is a workspace file, a public contract. New lines are
additive: a `returned` item's `add` line also carries `incident: null`,
`note` (the reason) and `marks: []`, so an older release reads it as a free
handoff instead of failing. A `done` op is ignored by an older release.
Old `seen` and `answered` lines read as `read` and `done`. Tests cover
reading a queue written today and an older release's read of a new one.

## Skill changes

- New `plm-inbox` skill (procedure above, and the mailbox: start only when
  the author asks, re-arm Monitor on expiry, stop on `stop`).
- plm-authoring: "a handoff from the panel" becomes "an item in the inbox";
  close every item you work on, in one of the listed ways; a pile you
  cannot deal with is told to the author, never left.
- The agent files table in design.md (Author setup) gets the new files.

## What the panel needs (demo items, not designed here)

1. **The inbox list**: every item with kind, state, age, and how it ended
   (the reply, the draft, restored, deleted). Reply and Done on an open item.
2. **The waiting count**: "the agent has not read N items" and "N read, not
   dealt with", somewhere seen without opening the list. Stronger when an
   item has waited long (how long: open question).
3. **A reason when sending a draft back**: an optional line in the review
   bar. The `reject` API already takes `note`.
4. **The draft archive**: drafts sent back or replaced, with Restore (exists
   in the review store) and Delete (new, both sides).
5. Optional: "the agent is listening" while an `inbox wait` request is held.

## How it is checked

- Store: a queue with `new`, `read`, `done` and `withdrawn` items of both
  kinds; `keep_newest` keeps every open one and the newest 20 closed ones;
  old `seen`/`answered` lines read right; a returned item closes itself when
  its draft or scenario goes.
- Each way of dealing with an item closes it, from MCP and from the API;
  reading does not.
- `get_inbox` list and whole item; `get_handoffs` and `reply_handoff`
  unchanged on a queue written today.
- `inbox wait`: returns at once if an item is waiting, blocks otherwise, wakes
  on an add, prints the engine-stopped line when the daemon goes.
- The vendor files name the skill (a test, as for plm-authoring).
- Live: on a running engine, send a handoff and a draft back from the panel
  in VS Code; run `/plm-inbox` in Claude Code and see both closed and shown
  closed in the panel. Then `/plm-inbox watch`, send another, and see the
  agent pick it up within seconds, and again after Monitor is re-armed.

## Open questions for the owner

1. **On a mailbox line, act or only tell?** This spec acts (runs the
   procedure), since the author agreed to the mailbox. The other choice is
   only telling the author and waiting for `/plm-inbox`.
2. **Should the agent offer the mailbox?** This spec lets it offer once in
   words. The other choice: only `/plm-inbox watch` starts it.
3. **Explicit done as a reply.** One tool (`reply_item`) both answers and
   closes. A separate `close_item` would let the agent answer and keep the
   item open, at the cost of a second state to show.
4. **May the agent delete an archived draft?** The drafts row says yes. It
   is the one destructive inbox action; it could ask the author first.
5. **When is a pile a problem?** Any open item is counted. Should the panel
   warn more strongly past an age (a day?) or a count?
6. **A replaced draft as an item.** The drafts row archives a draft replaced
   by a newer one. This spec adds a `returned` item only when the author
   sends one back, not when the agent's own newer draft replaces it.
