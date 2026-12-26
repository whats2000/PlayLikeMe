---
name: plm-inbox
description: Use when the author types /plm-inbox (now), /plm-inbox watch (keep listening) or /plm-inbox stop, or a plm-inbox line arrives - deal with what the author handed over from the PlayLikeMe panel (handoffs and drafts sent back), and say in the chat what was done with each.
---

# The PlayLikeMe inbox

What the author hands over in the panel (a handoff from the composer, a draft
sent back) waits in the engine's inbox until you deal with it. The panel
shows the author only where each item is: not read, read, a draft handed in,
ended, or withdrawn. What you did and why, and every question, goes in this
chat: the author reads you here and answers here.

## `/plm-inbox`: deal with what waits now

1. Call `get_inbox()`. It lists the waiting items, oldest first, one line
   each. "nothing waits": say so and stop.
2. For each item, oldest first:
   - Read it whole with `get_inbox(id)` (this marks it read; a listing does
     not). Images: `get_handoff_image(id, "mark <n>")`.
   - Deal with it by the authoring rules (`.agents/skills/plm-authoring/SKILL.md`).
     A place on a frame the author says is recognised wrongly is kept with
     `add_mark(..., item=id)`, so no later draft makes that mistake again.
   - End it with **`propose_change(..., item=id)`** (a draft came of it),
     `restore_draft(..., item=id)` or `delete_draft(..., item=id)` (a draft
     sent back), or **`close_item(id)`** (dealt with, no draft).
   - Tell the author in the chat what you did with it, by its number.
   - Unclear what the author means, or a draft sent back with no reason?
     Ask in the chat and leave the item waiting. Asking is not dealing.
3. End by saying in the chat what still waits, and why.

Never act on an item the author withdrew, or one a rewrite replaced: the
engine refuses it ("the author withdrew item N", "item N was replaced by item
M: work on item M"). Work on the replacing item instead. A pile you cannot
deal with now is told to the author, never left silent.

## `/plm-inbox watch`: keep listening, only on the author's word

Start a mailbox only when the author typed `/plm-inbox watch` or said yes when
you offered it in words. Never start it on your own. It lasts for this chat
session.

- **Claude Code**: run `uv run playlikeme inbox watch` under the Monitor tool.
  Monitor lives at most 30 minutes: when it ends, start it again with
  `--after <highest item id seen>` (so it does not announce again what still
  waits), until the author says `/plm-inbox stop`.
- **Any other agent with a background shell**: run
  `uv run playlikeme inbox wait --after <highest item id seen>` in the
  background, and run it again after each line it prints.
- **An agent with neither**: say so; the author uses `/plm-inbox` instead.

Each `plm-inbox: item N, ...` line means a new item (or one the author
restored): run the `/plm-inbox` procedure above at once.
`item N withdrawn by the author: stop work on it` means stop work on item N
now and say so in the chat. `item N replaced by item M: work on item M` means
stop work on item N, say so in the chat, and deal with item M instead.
"plm-inbox: the engine stopped" means the engine
is down: tell the author (the watch tries again every 5 s and says when it is
back). "no engine runs on this folder": tell the author to start it
(`uv run playlikeme serve`).

While a mailbox listens, the panel shows "the agent is listening".

## `/plm-inbox stop`

Stop the mailbox (end the Monitor or the background command) and say so.
