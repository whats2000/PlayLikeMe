# Agent inbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Rewritten 2026-12-23 to the approved demo plm2-inbox: no replies, close reasons, author's Done
or edit in place; five states; 重新編寫 sends a new item that replaces or follows.

**Goal:** Everything the author hands to the agent (a handoff, a draft sent back) is one inbox
item in one of five states (`new`, `read`, `drafted`, `ended`, `withdrawn`) that nobody loses:
the agent reads and ends items through MCP (`get_inbox`, `close_item`, `propose_change(item=)`),
hears of new ones through `/plm-inbox` or a mailbox the author started (`playlikeme inbox
wait|watch` on `GET /api/inbox/wait`), and the author sees where each item is, withdraws,
restores and rewrites items in the composer's inbox view.

**Architecture:** The queue file `workspace/queue/handoffs.jsonl` stays the one store: append-only
op lines folded on read, gaining a `kind`, `replaces`/`follows` on `add`, a `by` on `answer` and
`withdraw`, and the new ops `unwithdraw` and `unreplace`; `drafted`/`ended` are written as
today's `answer` op so an older release reads them as answered. The authoring core owns every
inbox rule (what is refused when, which action moves an item where) and calls one hook whenever
the inbox changes; the daemon turns the hook into the bus `inbox` item, serves the panel's
routes and the long-poll. MCP tools and the CLI are thin layers over the core and the route. The
panel ports demo plm2-inbox onto a real `inbox` store fed by `GET /api/inbox` and the bus.

**Tech Stack:** Python 3 (Starlette, FastMCP, anyio), uv; Vue 3 + TypeScript + PrimeVue + Pinia,
Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-agent-inbox.md` (all of it); design.md "The agent's
inbox", "What the engine stores" (inbox and drafts rows), "Handing over from the panel", "Author
setup" (agent files table), "One write path", "Compatibility"; `docs/ui-data-contract.md`. Demo
(read-only, the UX to match): `demo/plm2-inbox` in `.worktrees/demo-inbox-list`
(`git diff demo/mirror..demo/plm2-inbox -- . ':!panel/demo'`); its `panel/src/stores/inbox.ts`
fakes the engine and is never copied.

**Starts after plm2-marks.** `port/marks` changes `core.py` (`_store_mark(..., via)` records the
handoff id or sent-back draft on each mark), `api.py`, `mcp/server.py`, `mcp/tools.py`. Begin
only once it is on `feat/ship-panel`; rebase `port/inbox` onto it first and build on its
signatures.

## Global Constraints

- Work only in `.worktrees/port-inbox` (branch `port/inbox`). No push, merge or cherry-pick;
  never merge or cherry-pick `demo/*`.
- Public contracts (AGENTS.md "Contracts and code", design.md Compatibility): the queue file,
  MCP tools, routes. A queue written by today's release loads unchanged; an older release reading
  a new queue reads a `returned` item as a free handoff, `drafted`/`ended` as answered, and ignores
  ops it does not know. `get_handoffs` and `reply_handoff` keep working, deprecated (their
  description says so); `GET /api/handoffs` and `POST /api/handoffs/{id}/withdraw` keep their
  shape and old `state` words (`seen`, `answered`).
- **MCP contract decision:** additive within the major version, no schema bump. `get_inbox`,
  `close_item` and `propose_change(item=)` are new; `restore_draft`/`delete_draft` keep their
  signature, only the state their `item` reaches changes; `get_handoffs`/`reply_handoff` are
  deprecated aliases. `reply_item`, close reasons, `compose`, `edited_at` and the edit route were
  never released: nothing to deprecate, they are not built.
- Storage (design.md inbox row): every waiting item (`new`, `read`) stays; the rest fill up to
  `HANDOFFS_KEEP = 20` in all, newest first, each going with its files and lines; a withdrawn
  item keeps its files until then. Each thing an item owns goes with it, and a test shows it.
- Ids: one counter for every kind (`next_id`, as today).
- Five languages together (en, zh-TW, zh-CN, ja, ko) for every panel string, from the demo's `ib.*`
  keys; README line in all five, `grep -c '^## ' README*.md` one number. Users see "engine".
  Agent-facing text (tool descriptions, refusals, CLI lines) is English.
- Panel host is VS Code's built-in browser: key handlers ask `takenHere(e)`, never
  `e.defaultPrevented`; the clipboard may be refused (the 沒能複製 toast).
- Reuse, never re-make: toasts `useToasts().show(text, {label, undo, busy, gone})`
  (`panel/src/stores/toasts.ts`); tooltips `vTooltip` (`panel/src/directives/tooltip.ts`); Esc
  layers `register` (`panel/src/domain/escStack.ts`); marks `useMarks().swap(text, kept)`; list
  motion Vue `<TransitionGroup>` / `<Transition>` as the demo; PrimeVue `Button`.
- Live checks on an engine of their own, ports 47700-47790 only; never 9333, 47695, 5179, 8791.
  Stop only processes this work started. Temporary folders are deleted when done.
- Commits `type(scope): summary`, staged by explicit path, trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; before each commit the staged diff
  passes the private-name grep the brief gives (its pattern is never written into the repo).
- Gates before each commit that touches them: `UV_NO_SYNC=1 PYTHONPATH=src uv run pytest -q`,
  `uv run pyflakes src tests`; panel: `pnpm -C panel test`, `pnpm -C panel typecheck`,
  `pnpm -C panel build`, `pnpm -C panel e2e`.

## Open for the owner (stop before the task that needs it)

From the spec's "Owner questions":

1. **20 in all, or 20 dealt with?** Default: every waiting item stays and shows; the rest fill to
   20 in all. Task 1 Step 3 waits for the answer (only `keep_newest` and its test change).
2. **Only the agent ends an item** (no author's Done). Default: as the demo. If the owner wants
   a Done back, it is a new demo first; no task here waits.

## Review Focus

- A rewrite of a waiting item while the agent reads it: the agent's `propose_change(item=N)`
  after the replace is refused with "replaced by item M" and makes no draft and uses no draft
  number (`test_replaced_item_refuses_before_any_write`, Task 4).
- A queue written by today's release (`seen`, `answer` with text, with draft, `withdraw`,
  `next`) folds to the same ids and words, `seen` → `read`, `answer` → `drafted`/`ended`, and
  `keep_newest` keeps a `read` item 25 items back (`test_queue_written_today_loads`, Task 1).
- The send toast's 復原 after a replace, when the agent read the new item meanwhile: the new item
  is withdrawn and the original comes back as it was (`read` stays `read`), one `unreplace` line
  (`test_unreplace_brings_the_original_back_as_it_was`, Task 4).
- Rewriting an item whose run is gone: its frame marks still have frames, read from the
  original's `frames/<id>/` copy, and the new item copies them again
  (`test_rewrite_frames_come_from_the_originals_copy`, Task 4).
- The engine stops while `inbox watch` runs: one stopped line, one back line, each item added
  meanwhile printed once (`test_watch_says_stop_and_back`, Task 7).

---

### Task 1: Store: kinds, five states, the fold and the keep rule

**Files:** Modify `src/playlikeme/store/handoffs.py`; Test `tests/test_inbox_store.py` (new),
`tests/fixtures/queue_2026_12_21.jsonl` (new: a queue as today's release writes it, generic
words), `tests/legacy_queue.py` (new: a frozen copy of today's `HandoffQueue.items` fold).

**Interfaces (produces, `store/handoffs.py`):**
- `Kind = Literal["handoff", "returned"]`;
  `State = Literal["new", "read", "drafted", "ended", "withdrawn"]`; `WAITING = ("new", "read")`.
- `Handoff` (name kept; `Item = Handoff`) gains `kind: Kind = "handoff"`,
  `returned: int | None = None` (the sent-back draft's number), `made: str | None = None`
  (`draft/<n>` of a drafted item), `replaces: int | None = None`, `follows: int | None = None`,
  `replaced_by: int | None = None`, `before: State | None = None` (a withdrawn item's state
  before); `state: State`. `reply` (last `answer` text) and `draft` (= `made`) stay as properties
  for today's readers.
- `HandoffQueue.add(..., kind="handoff", returned=None, replaces=None, follows=None) -> int`;
  a `returned` add also writes `incident: None`, `note` (reason), `marks: []`, `scenario`.
- `mark_read(ids)` writes the old `seen` op (`mark_seen` stays an alias).
- `answer(id, text, draft, by="agent")`: `draft` set → `drafted` (`made`), else `ended`. On a
  `drafted` item a later `answer` with a draft moves `made` (the draft followed its replacement).
- `withdraw(id, by=None)` (`by`: the replacing item), `unwithdraw(id)` (back to `before`),
  `unreplace(id)` (item `id` withdrawn; the item it replaces back to its `before`).
- `item(id) -> Handoff | None`; `items()` newest first, as today.
- `keep_newest(keep=HANDOFFS_KEEP)`: every waiting item stays; the rest kept newest first while
  the total is under `keep`; dropped ones lose their lines and files (`drop_files`).
- Withdraw no longer drops files (the core stops calling `drop_files` on withdraw, Task 2).

Fold: `add` with `replaces: N` makes N `withdrawn` (`before` its state, `replaced_by` the new
id) when N is waiting, and otherwise turns `replaces` into `follows` (a crash between the `add`
and the courtesy `withdraw` line leaves the replace done); a `withdraw` with `by` does the
same replace on a waiting item (so after the courtesy line it changes nothing, and restoring a
withdrawn replacement writes `unwithdraw` + `withdraw(original, by)` to replace again);
`unwithdraw` on `withdrawn` → `before` (not on a replaced item, whose way back is `unreplace`); `answer` on `drafted`/`ended`/`withdrawn` is
ignored except the `made` move above; `seen` only moves `new` → `read`.

- [ ] **Step 1: Write the failing tests**
  - `test_queue_written_today_loads`: fold the fixture: ids, notes, marks unchanged; `seen` →
    `read`; `answer` with draft → `drafted` with `made` = it; `answer` with text only → `ended`,
    `reply` = the text; `withdraw` → `withdrawn`; `next_id()` one past `next`. Append 25 ended
    items, `keep_newest(20)`: the fixture's `read` item survives.
  - `test_older_release_reads_new_queue`: write every new op; `legacy_queue.fold` returns every
    item, a `returned` one as a free handoff (`incident None`, `note` the reason), `drafted`/
    `ended` as `answered`, a replaced original as `withdrawn`; nothing raises.
  - `test_states_follow_the_ops`: new → read → answer(draft) → drafted; answer again with a newer
    draft moves `made`; ended ignores a later answer; withdraw from read, unwithdraw → read.
  - `test_replace_in_the_add_line_alone`: an `add` with `replaces` and no `withdraw` line → the
    original is withdrawn with `replaced_by`; `replaces` of an ended item folds to `follows`.
  - `test_unreplace`: original back to `before`, the new item withdrawn, `replaced_by` cleared.
  - `test_keep_newest_keeps_every_waiting_item`: 25 waiting and 30 others → 25 waiting stay and
    none of the others; 5 waiting and 30 others → 5 + the newest 15; the dropped ones' `pics/`,
    `frames/`, `shots/` gone, the kept ones' remain.
  - `test_withdrawn_keeps_its_files_until_dropped`.
- [ ] **Step 2:** `UV_NO_SYNC=1 PYTHONPATH=src uv run pytest tests/test_inbox_store.py -q` → FAIL.
- [ ] **Step 3:** Implement in `store/handoffs.py` (keep rule per owner question 1); update the
  module docstring to the new cleanup rule.
- [ ] **Step 4:** Same command → PASS; then the whole suite. Update `tests/test_store_handoffs.py`
  and `tests/test_handoff_storage.py` where they assert `"seen"`/`"answered"` or "withdrawn
  loses its files at once" (say so in the commit body).
- [ ] **Step 5:** Commit `feat(store): inbox items with kinds and five states; old queues fold to them`.

### Task 2: Authoring core: reading, ending, withdrawing, refusals and the change hook

**Files:** Modify `src/playlikeme/authoring/core.py`, `src/playlikeme/daemon/errors.py`; Test
`tests/test_inbox_authoring.py` (new).

**Interfaces (produces, on `Authoring`):**
- `on_inbox: Callable[[dict], None] | None = None`; private `_inbox_changed(new: int | None = None)`
  after every queue write, calling the hook with `{"type": "inbox", "waiting": N, "unread": M,
  "new": id | None}`; a raising hook is logged, never the caller's error.
- `inbox(include_all: bool = False) -> list[Handoff]` (oldest first; waiting only unless
  `include_all`), `inbox_counts() -> tuple[int, int]` (waiting, unread).
- `read_item(id) -> Handoff`: `new` → `read`; any other state returned as it is.
- `close_item(id, by="agent") -> None`: waiting → `ended`.
- `withdraw_item(id) -> None` (waiting only, any kind; takes the incident note back as
  `withdraw_handoff` does; keeps the files; a replacing item is `unreplace`d instead, so its
  original comes back); `unwithdraw_item(id) -> None` (to `before`; puts the note back with
  `add_feedback(..., id)`; a replacing item whose original still waits replaces it again, else
  it follows it).
- `withdraw_handoff = withdraw_item`; `reply_handoff(id, text)` → `answer(id, text, None)` on a
  waiting item (ended).
- `class ItemRefused(StoreError)` with `code`: `"withdrawn"` ("the author withdrew item N"),
  `"replaced"` ("item N was replaced by item M: work on item M"), `"dealt"` ("item N is already
  drafted (draft/K)" / "already ended"), `"not_waiting"` (withdraw/unwithdraw on the wrong
  state). `daemon/errors.py` maps it to 409 with the code.
- `_check_open(queue, id) -> Handoff`: raises the right `ItemRefused`; every agent action calls
  it before any write.

- [ ] **Step 1: Write the failing tests**: `test_reading_marks_read_listing_does_not`;
  `test_close_ends_a_waiting_item`; `test_withdraw_and_restore_keep_the_state_and_files`
  (state back, files still there, incident note back); `test_refusals_name_the_reason`
  (withdrawn, replaced with M's number, drafted, ended: each message as above, nothing appended
  to the queue); `test_hook_hears_every_change` (add, read, close, withdraw, unwithdraw each
  call it once with the right counts; `new` only on add); `test_reply_handoff_still_ends`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS, whole suite PASS.
- [ ] **Step 5:** Commit `feat(authoring): read, end, withdraw and restore inbox items, refused with a reason`.

### Task 3: Returned drafts, and every draft action moving its item

**Files:** Modify `src/playlikeme/authoring/core.py`; Test `tests/test_inbox_drafts.py` (new).

**Interfaces:**
- `reject(scenario, ref, note, marks=())` adds a `returned` item (`scenario`, `returned=n`,
  `note`); `propose(..., replaces=n)` adds none (owner's decision 5).
- `propose(..., item: int | None = None)`: `_check_open` before any git write, except that a
  `drafted` item is accepted when `replaces` is its draft; the item becomes `drafted` with the
  new draft. Also any drafted item whose `made` is the replaced draft follows it (an `answer`
  line). The existing incident auto-close writes `answer(..., by="agent")` as today.
- `restore(scenario, ref, item=None, by="author")`: with `item` (agent) → `drafted` with `ref`;
  by the author → the waiting `returned` item of that scenario and draft is withdrawn.
- `delete_draft(scenario, ref, item=None, by="author")`: with `item` → `ended`; by the author →
  that `returned` item withdrawn.
- `sweep_returned() -> list[int]`: ends (`by="engine"`) waiting `returned` items whose scenario
  or draft is gone; called by `inbox()` and `tidy_handoffs()`.

- [ ] **Step 1: Write the failing tests**: `test_reject_adds_a_returned_item` (kind, draft,
  reason, empty reason allowed, hook `new` set); `test_replace_adds_no_item`;
  `test_draft_actions_move_the_item` (parametrised: propose(item) → drafted, restore(item) →
  drafted, delete_draft(item) → ended, close → ended); `test_drafted_item_follows_its_draft`
  (propose(replaces=k) with and without `item`); `test_authors_restore_or_delete_withdraws_the_returned_item`;
  `test_refused_propose_uses_no_draft_number` (withdrawn item: `last_draft` unchanged, no
  branch); `test_returned_item_ends_when_its_draft_goes` and `..._when_its_scenario_goes`;
  `test_what_an_item_owns_goes_with_it` (a handoff pushed out of the 20: its `pics/`, `frames/`
  gone; a returned one dropped leaves the draft record alone).
- [ ] **Step 2-4:** Run → FAIL, implement, PASS.
- [ ] **Step 5:** Commit `feat(authoring): a draft sent back is an inbox item, and draft actions move their item`.

### Task 4: Rewrite: a new item that replaces or follows

**Files:** Modify `src/playlikeme/authoring/core.py`; Test `tests/test_inbox_rewrite.py` (new).

**Interfaces:**
- `handoff(..., rewrites: int | None = None) -> int`: under the core lock, if item `rewrites` is
  waiting the add carries `replaces` and a courtesy `withdraw(rewrites, by=new)` follows (its
  incident note taken back); otherwise `follows`. Unknown id → `StoreError`. The hook gets one
  call with `new`.
- `undo_rewrite(id) -> None`: the send toast's 復原: `unreplace(id)` when it replaced, else
  `withdraw_item(id)`; the original's incident note comes back.
- Frame copies: when a frame `handoff()` copies is gone from its run, `HandoffQueue.find_frame`
  supplies the earlier item's copy.

- [ ] **Step 1: Write the failing tests**: `test_rewrite_of_waiting_replaces` (original
  withdrawn, `replaced_by`, new `replaces`); `test_rewrite_of_ended_or_drafted_or_withdrawn_follows`;
  `test_replaced_item_refuses_before_any_write` (Review Focus); `test_unreplace_brings_the_original_back_as_it_was`
  (Review Focus); `test_withdraw_of_a_replacement_gives_the_original_back_and_restore_replaces_again`;
  `test_rewrite_frames_come_from_the_originals_copy` (Review Focus: delete the run first).
- [ ] **Step 2-4:** Run → FAIL, implement, PASS.
- [ ] **Step 5:** Commit `feat(authoring): a rewrite is a new item that replaces a waiting one or follows another`.

### Task 5: Daemon: inbox routes, the bus item and the long-poll

**Files:** Modify `src/playlikeme/daemon/api.py`, `src/playlikeme/daemon/app.py`,
`src/playlikeme/daemon/ws.py` (snapshot), `src/playlikeme/daemon/wire.py`; Create
`src/playlikeme/daemon/inbox_wait.py`; Modify `docs/ui-data-contract.md`; Test
`tests/test_inbox_api.py` (new).

**Interfaces:**
- `inbox_wait.Listeners`: `enter()`, `leave()`, `listening -> bool` (true while a wait is held and
  5 s after the last ends); calls back on change.
- `app.py` sets `auth.on_inbox` to publish on the bus with `"listening"` added; `Listeners`
  changes publish the same item.
- `wire.item_json(h) -> dict`: `id, kind, state, added, scenario, incident, returned, note,
  marks, context, pics, made, replaces, follows, replaced_by`. No `reply` text.

| Route | Does |
|---|---|
| `GET /api/inbox` | the kept items, waiting first then newest first; never marks read |
| `GET /api/inbox/{id}` | one item; never marks read |
| `GET /api/inbox/{id}/pics/{n}` | mark n's own picture (PNG), 404 when none |
| `POST /api/inbox/{id}/withdraw`, `/unwithdraw` | Task 2; 409 `not_waiting` |
| `POST /api/inbox/{id}/undo` | `undo_rewrite` or withdraw (the send toast's 復原) |
| `GET /api/inbox/wait?after=<id>&timeout=<s>` | waiting items with a higher id at once, else held on a bus subscription until one is added or `timeout` (default and max 60) → `{"items": [{id, kind, subject, replaces}], "top": id}` |

  `POST /api/handoffs` takes `rewrites` and answers `{id, replaces?}`. `GET /api/handoffs` and
  `POST /api/handoffs/{id}/withdraw` keep today's shape (`read` → `seen`, `drafted`/`ended` →
  `answered`). `/ws` snapshot gains `"inbox": {waiting, unread, listening}`. Draft restore and
  delete routes pass `by="author"`.

- [ ] **Step 1: Write the failing tests**: each route's happy path and refusal;
  `test_old_handoffs_route_keeps_its_words`; `test_send_with_rewrites_replaces`;
  `test_wait_returns_at_once_when_waiting`; `test_wait_blocks_then_wakes_on_add` (a thread adds
  after 0.3 s; answered within 1 s); `test_wait_times_out_empty` (`timeout=1`);
  `test_listening_is_published_and_lingers`; `test_inbox_item_on_every_change` (send, reject,
  withdraw, unwithdraw, undo each publish one `inbox` item); `test_snapshot_has_inbox_counts`.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS.
- [ ] **Step 5:** ui-data-contract: the routes, the bus item, `rewrites` on `POST /api/handoffs`.
- [ ] **Step 6:** Commit `feat(daemon): inbox routes, the bus inbox item and the inbox wait long-poll`.

### Task 6: MCP: get_inbox, close_item, item on propose, deprecated aliases

**Files:** Modify `src/playlikeme/mcp/tools.py`, `src/playlikeme/mcp/server.py`; Test
`tests/test_mcp_inbox.py` (new), `tests/test_mcp_tools.py` (aliases).

**Interfaces (tools.py; descriptions in English):**
- `get_inbox(auth, id=None, include_all=False)`: without `id`, one line per waiting item, oldest
  first: `#<id> <kind> <state> <age> <subject>` (+ ` in place of item N` / ` follows item N`;
  subject: a handoff's words, 80 characters; a returned one `draft <n> of <scenario> sent back:
  "<reason>"` or `... no reason given: ask the author in the chat`); `include_all` adds the
  others kept with their state and draft; `nothing waits` when none. With `id`: `read_item`; a
  handoff as `_handoff_block` (without `reply:` lines), a returned one as its scenario, draft,
  reason and the `get_draft_changes` title and places; a withdrawn or replaced one says so
  (spec table) and nothing else.
- `close_item(auth, id)`: "item N ended. Tell the author in the chat what you did."
- `propose_change(..., item=None)`; `restore_draft`/`delete_draft` pass `item` and `by="agent"`
  (`_close_item` goes).
- `get_handoffs`: description starts `Deprecated: use get_inbox.`; behaviour as today.
  `reply_handoff`: description starts `Deprecated: tell the author in the chat, then close_item.`;
  ends the item; answers with the spec's deprecation sentence.
- `get_handoff_image(id, which)` takes any item id.
- `get_status` and `list_scenarios` end with `inbox: N waiting (M not read)` when N > 0.
- `INSTRUCTIONS` adds `Items the author passed from the panel wait in get_inbox. Tell the author
  in the chat what you did with each.`

- [ ] **Step 1: Write the failing tests**: `test_get_inbox_lists_waiting_items_oldest_first`;
  `test_get_inbox_whole_item_marks_read_listing_does_not`; `test_get_inbox_returned_item_says_the_reason_or_asks`;
  `test_close_item_and_propose_item`; `test_refusals_reach_the_agent` (withdrawn, replaced);
  `test_get_handoffs_and_reply_handoff_on_todays_queue` (Task 1's fixture: today's text but
  the deprecation line); `test_status_ends_with_inbox_line`; `test_instructions_name_get_inbox`;
  `test_no_reply_item_tool` (the server lists no `reply_item`).
- [ ] **Step 2-4:** Run → FAIL, implement, PASS.
- [ ] **Step 5:** Commit `feat(mcp): get_inbox and close_item; get_handoffs and reply_handoff deprecated`.

### Task 7: CLI: `playlikeme inbox wait|watch`

**Files:** Modify `src/playlikeme/cli.py`; Create `src/playlikeme/inbox_cli.py`; Test
`tests/test_cli_inbox.py` (new; the HTTP call injected).

**Interfaces:**
- `inbox_cli.wait(workspace: Path, after: int, out, get=...) -> int` and
  `watch(workspace, out, get=..., retry_s=5.0, stop=None) -> int`; port and token from
  `workspace/daemon.json` and the workspace; `Authorization: Bearer`.
- Lines (exact): `plm-inbox: item <id>, a <kind>: "<subject>"[ in place of item <n>]. Run /plm-inbox.`;
  `plm-inbox: the engine stopped; trying again every 5 s.`; `plm-inbox: the engine is back.`;
  `plm-inbox: no engine runs on this folder.`
- `wait`: long-polls from `after` (default 0), prints one line per item, exits 0; unreachable →
  the stopped line, exit 2. `watch`: from 0, then the highest id seen; never exits on its own;
  one stopped line, retry every 5 s, one back line; flush after each line.
- `playlikeme inbox wait [--after N] [--workspace DIR]`, `playlikeme inbox watch [--workspace DIR]`.

- [ ] **Step 1: Write the failing tests**: `test_wait_prints_waiting_items_and_exits`;
  `test_wait_blocks_until_an_add`; `test_wait_says_when_no_engine`;
  `test_watch_says_stop_and_back` (Review Focus); `test_lines_flush`.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS.
- [ ] **Step 5:** Commit `feat(cli): inbox wait and watch tell an agent of new items`.

### Task 8: `/plm-inbox` skill, vendor command files, authoring skill, README

**Files:** Create `.agents/skills/plm-inbox/SKILL.md`, `.claude/skills/plm-inbox/SKILL.md`,
`.gemini/commands/plm-inbox.toml`, `.cursor/commands/plm-inbox.md`,
`.github/prompts/plm-inbox.prompt.md`; Modify `.agents/skills/plm-authoring/SKILL.md`,
`.claude/skills/plm-authoring/SKILL.md`, `AGENTS.md` (one line), `README.md` and
`README.{zh-TW,zh-CN,ja,ko}.md` (one sentence after the "keep your coding agent's chat next to
it" paragraph), `docs/design.md` (Author setup rows: "To build" off); Test
`tests/test_agent_config.py`.

- [ ] **Step 1:** Check each vendor's current project-command format in its docs; note the URLs
  in the commit body. A vendor with none: skip its file, say so in design.md's table.
- [ ] **Step 2: Write the failing test** `test_inbox_command_files_name_the_skill`: each vendor
  file exists and names `.agents/skills/plm-inbox/SKILL.md`; the two SKILL.md heads are equal;
  `AGENTS.md` names `/plm-inbox`; `git check-ignore` returns 1 for each.
- [ ] **Step 3:** Write the skill: the procedure (spec "Pull"); end every item with
  `propose_change(item=)` or `close_item` and say in the chat what was done; never act on a
  withdrawn or replaced item; `watch` only when the author typed it or agreed (Claude Code:
  `uv run playlikeme inbox watch` under Monitor, re-armed on expiry until `stop`; others: `inbox
  wait` in a background shell, again after each line); on a line run the procedure at once; on
  the stopped line tell the author; may offer the mailbox in words, never start it. plm-authoring:
  "an item in the inbox"; a pile you cannot deal with is told to the author.
- [ ] **Step 4:** Run → PASS; `grep -c '^## ' README*.md` one number.
- [ ] **Step 5:** Commit `feat(agents): /plm-inbox for every agent, and the mailbox only on the author's word`.

### Task 9: Panel: the inbox store, API and bus

**Files:** Modify `panel/src/api/contract.ts`, `panel/src/api/client.ts`,
`panel/src/stores/connection.ts` (`WsType` gains `'inbox'`), `panel/src/stores/agent.ts`;
Create `panel/src/stores/inbox.ts`; Test `panel/src/stores/inbox.test.ts`.

**Interfaces:**
- contract.ts: `InboxItem` (Task 5's JSON), `InboxState`, `InboxEvent`, `HandoffBody.rewrites?: number`,
  `HandoffAnswer { id: number; replaces?: number }`.
- client.ts: `inbox()`, `inboxItem(id)`, `inboxPic(id, n)` (URL), `withdrawItem(id)`,
  `unwithdrawItem(id)`, `undoSend(id)`.
- `useInbox`: `items` (from the engine, in its order), `view: 'compose' | 'list' | 'item'`,
  `openId`, `current`, `waiting`, `listening`, `rewriting: { id, text, incident, kept } | null`,
  `show(id)`, `back(): boolean`, `withdraw(id)` (sent at once; toast `ib.withdrawn` with 復原 →
  `unwithdrawItem`), `restore(id)`, `rewrite(id)`, `cancelRewrite()`, `putBack()`, `refresh()`
  on `inbox` bus items and `snapshot`.
- `rewrite(id)`: sets aside the composer's words, incident and marks, then rebuilds `Kept` marks
  from the item's `context.marks` (targets) and `inboxPic` thumbnails, words from `note`, via
  `useMarks().swap`; tells the engine to keep the frames as a mark does today.
- agent.ts `send()`: sends `rewrites` while `rewriting`; toast `ib.sentReplacing` when the answer
  has `replaces`; its 復原 calls `undoSend(id)` and puts the words back as today; `putBack()`
  after sending.

- [ ] **Step 1: Write the failing tests** (Vitest, api mocked as `versions.test.ts` does):
  `waiting first, then newest first`; `withdraw and its undo`; `an inbox bus item rereads the
  list`; `rewrite sets the composer aside and brings it back`; `a rewrite send carries rewrites
  and its toast undo calls undoSend`.
- [ ] **Step 2:** `pnpm -C panel test -- inbox` → FAIL. **Step 3:** Implement. **Step 4:** PASS;
  `pnpm -C panel typecheck`.
- [ ] **Step 5:** Commit `feat(panel): the inbox store on the engine's inbox routes and bus item`.

### Task 10: Panel: the inbox list and item view

**Files:** Create `panel/src/components/InboxView.vue`, `panel/src/components/InboxView.test.ts`;
Modify `panel/src/components/AgentComposer.vue`, `panel/src/i18n/locales/{en,zh-TW,zh-CN,ja,ko}.json`.

Match demo `demo/plm2-inbox` (benchmark its UX with framework idioms, never copy demo code;
every behaviour is required, any omission told to the owner first):
- the inbox icon left of × in the composer's title bar, with a quiet count of waiting items
  (`ib.waitTip`); the title bar becomes `Agent 收件匣` or `#id · kind` with ←; the composer's
  unsent words stay.
- list: 還在等 N with the hint row (`ib.say`, `/plm-inbox` 「現在」 `ib.cmdTip`, `/plm-inbox watch`
  「持續」 `ib.watchTip`; click copies, toast `ib.copied`, or `ib.typeIt` when the host refuses);
  while `listening` the hint row is `ib.listening` with a slow pulsing dot (`ib.listenTip`); then
  處理過的 N, newest first. One grid per row: kind icon, words (returned: `ib.returnedWhy`/
  `ib.returned`) with the second line (`ib.made`, `ib.replaces`, `ib.follows`, `ib.replacedBy`),
  state dot and word (`ib.st.*`, tips `ib.stTip.*`), age (tabular digits, full time in the
  tooltip). No hover icon on rows. ↑/↓ move, Enter/Space open, focus back to the row on return.
- item: the header line from `context`, the words with @圖片N chips, the marks' pictures
  (`inboxPic`); foot: 審閱草稿 N (`drafted`, draft still there: opens the review, composer
  closes), 重新編寫 (`ib.rewriteTip`), 撤回 × (waiting), 復原 (withdrawn, not replaced).
- colours: blue waiting (new solid, read hollow), green drafted, grey ended, grey dashed withdrawn.
- motion: views slide 150 ms with fade, reversed going back; rows moving between groups 180 ms
  (`TransitionGroup`); the box moves under the title bar while the inbox shows so toasts stay
  reachable.
- Esc: one layer at a time (item → list → compose → closed), through `register` and `takenHere(e)`.
- strings: the demo's `ib.*` keys in all five locales.

- [ ] **Step 1: Write the failing component tests**: groups and rows in order; Enter opens and
  Esc steps back one layer at a time; 撤回 shows only on waiting, 復原 only on withdrawn not
  replaced; 審閱草稿 calls `review.enter(n)`; the copy fallback toast; the badge counts waiting;
  `listening` swaps the hint row.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS; typecheck and build.
- [ ] **Step 5:** Commit `feat(panel): the composer's inbox lists where each item is and opens one`.

### Task 11: Panel: rewrite in the composer

**Files:** Modify `panel/src/components/AgentComposer.vue`, `panel/src/stores/inbox.ts`,
`panel/src/stores/agent.ts`, locales, tests.

Match demo `demo/plm2-inbox`:
- 重新編寫 opens the composer with the item's words and marks; title `ib.editing` (#id) in accent
  with ← (`ib.cancelEditTip`); every composer function (marks, 預覽) works.
- Send's tooltip `ib.replaceTip` while the original waits; the send toast `ib.sentReplacing` · 復原
  (undoes both) or the usual one; the set-aside words come back after.
- ← or Esc: nothing sent, back to the item, toast `ib.editDropped` · 復原 that reopens the
  rewrite with what was typed.
- closing the composer with × keeps the rewrite; reopening shows it.

- [ ] **Step 1: Write the failing tests**: rewrite of a waiting item sends `rewrites` and shows
  the replacing toast; of an ended item the usual toast; cancel's toast undo reopens with the
  typed words; the set-aside words are back after send and after cancel.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS; typecheck and build.
- [ ] **Step 5:** Commit `feat(panel): rewrite any inbox item as a new one from the composer`.

### Task 12: e2e, live check, and the docs say it is built

**Files:** Modify `panel/e2e/fixture.py` (scenario `toy-inbox`: items `new`, `read`, `drafted`,
`ended`, one returned draft, one withdrawn; generic words); Create `panel/e2e/inbox.spec.ts`;
Modify `docs/design.md`, `docs/ui-data-contract.md`, the spec's first line.

- [ ] **Step 1: e2e** (serial, one daemon): list order and groups; open an item, withdraw and
  undo (API state round trip); restore later; rewrite a waiting item, send, the API shows the
  original withdrawn with `replaced_by` and the toast's 復原 puts it back; rewrite an ended
  item: `follows`; 審閱草稿 opens the review; the copy fallback (clipboard denied); listening
  shows while the test holds a `GET /api/inbox/wait` and fades after; a `vscode-keys`-style host
  marker on Esc still steps back one layer. Motion measured (150 ms views, 180 ms rows).
- [ ] **Step 2:** `pnpm -C panel e2e` → PASS, with `pnpm -C panel test`, `typecheck`, `build`,
  `UV_NO_SYNC=1 PYTHONPATH=src uv run pytest -q` and `uv run pyflakes src tests`.
- [ ] **Step 3: Live check** on its own engine: `uv run playlikeme serve --port 47711
  --workspace <temp> --scenarios <temp>`, panel in VS Code's built-in browser at 600 px and
  750 px wide, light and dark: rows and columns aligned, nothing cut, measured, not judged by
  screenshot. Send a handoff and a draft back; in Claude Code run `/plm-inbox`: both leave
  還在等. Rewrite a waiting item; the agent is refused on the old one. `/plm-inbox watch`, send
  another, picked up within seconds; again after Monitor is re-armed; `/plm-inbox stop`. Stop the
  engine (stopped line), start it (back line). Stop only that engine; delete the temp folders.
  Record what was seen in the PR body.
- [ ] **Step 4: Docs:** design.md inbox row and "The agent's inbox" → built; the drafts row's
  "To build (the inbox)" removed; ui-data-contract matches the routes as built; the spec's first
  line names the chapters that now hold it; the owner's answers written into design.md.
- [ ] **Step 5:** Commit `test(panel): e2e of the inbox` and `docs: the inbox is built`.
