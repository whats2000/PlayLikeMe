# The inbox keeps dealt-with items 7 days, and watch says when one is withdrawn

Status: built. It now lives in design.md: What the engine stores (the agent's inbox
row) and The agent's inbox; design.md wins where the two differ.

Changed design.md, "What the engine stores" (the agent's inbox row) and "The
agent's inbox": it replaces owner decision 1 of `2026-12-22-agent-inbox.md`
("the rest fill up to 20 in all"). Owner, 2026-12-23: by time, 7 days, set in
Settings > Advanced; no delete for now.

## Why

A limit of 20 items says nothing the author can predict: how long an ended
item stays depends on how many they send later. "Ended more than 7 days ago
goes" can be read and planned for. A withdrawn item also needs time, not a
place in a count: Restore and 重新編寫 work on it until it goes.

## The rule

- **Waiting items never go** (`new`, `read`), as before.
- **A dealt-with item goes 7 days after it was dealt with**: `drafted`,
  `ended`, `withdrawn` (replaced ones included), counted from the time it
  reached that state, not from when it was sent. It goes with its files
  (`pics/<id>/`, `frames/<id>/`, `shots/<id>.png`) and its queue lines.
- **Restore** puts a withdrawn item back to waiting, so its clock stops; dealt
  with again, it starts again.
- **The limit is in Settings > Advanced**: `inbox_keep_days` in
  workspace.json, 1–90, default 7, in the same group and wording as the frame
  and run limits (`GET/PUT /api/settings/frames` carries it, `code: "range"`
  out of range).
- **The engine cleans up at start, after each inbox change, and after a
  settings change**, not only after runs (this also ends the review's minor
  "the limit is enforced only by the clean-up after runs").
- **No delete** of an item by the author for now (owner, 2026-12-23). An
  item that is no longer wanted goes by the limit.

## The time an item was dealt with

The queue's op lines that change state (`answer`, `withdraw`, `unwithdraw`,
`unreplace`) gain an `at` field (ISO local time, as `added`). This is
additive: an older release ignores it.

What an upgrade cannot move: a line written before has no `at`. The first
engine of this version stamps such items as dealt with at its own start (one
`at` line each), so they stay 7 days from the upgrade, never go at once and
never stay forever.

## watch says when an item is withdrawn

`playlikeme inbox watch` (and `inbox wait`) print one line when an item the
agent may be working on is withdrawn or replaced:

- `item N withdrawn by the author: stop work on it`
- `item N replaced by item M: work on item M`

The long-poll `GET /api/inbox/wait` wakes on a withdraw and a replace as well
as on a new item. `/plm-inbox` tells the agent to stop on such a line and to
say so in the chat. A restore wakes it too, as a new waiting item.

## The panel

One row in Settings > Advanced, below the run limit: "Inbox: keep items the
agent dealt with" N days. Demo first (`plm2-inbox-keep`). Built: the row is
in 更多 under the runs kept, 1–90 days, a slider and a box like the runs row. The list itself does
not change; an item simply stops showing once it goes.
