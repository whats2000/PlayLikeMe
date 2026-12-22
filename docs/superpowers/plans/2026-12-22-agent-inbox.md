# Agent inbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything the author hands to the agent (a handoff from the composer, a draft sent
back) is one inbox item with a state (`new`, `read`, `done`, `withdrawn`) that nobody loses: the
agent reads and closes items through MCP (`get_inbox`, `reply_item`, `close_item`,
`propose_change(item=)`), hears of new ones through `/plm-inbox` or a mailbox the author started
(`playlikeme inbox wait|watch` on `GET /api/inbox/wait`), and the author sees, answers, closes,
withdraws and edits them in the composer's inbox view.

**Architecture:** The queue file `workspace/queue/handoffs.jsonl` stays the one store: append-only
op lines folded on read, gaining a `kind`, new ops (`reply`, `done`, `unwithdraw`, `edit`) and a
fold that maps old `seen`/`answered` to `read`/`done`. The authoring core owns every inbox rule
(what is refused when, what closes an item) and calls one hook whenever the inbox changes; the
daemon turns that hook into the bus `inbox` item and serves the panel's routes and the long-poll.
MCP tools and the CLI are thin layers over the core and the route. The panel ports the three
approved demos onto a real `inbox` store fed by `GET /api/inbox` and the bus.

**Tech Stack:** Python 3 (Starlette, FastMCP, anyio), uv; Vue 3 + TypeScript + PrimeVue + Pinia,
Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-agent-inbox.md` (all of it, with "The author's own
changes to an item" and "Owner's decisions"); design.md "What the engine stores" (inbox and drafts
rows), "Handing over from the panel", "The agent's roles", "Author setup" (agent files table),
"One write path", "Compatibility"; `docs/ui-data-contract.md`. Demos (read-only, the UX to match):
`demo/plm2-inbox-list`, `demo/plm2-inbox-waiting`, `demo/plm2-handoff-edit`
(`git diff demo/mirror..demo/<id> -- . ':!panel/demo'`), ticket texts in
`.claude/demo/features/p2il.js`, `p2iw.js`, `p2he.js` ("移植時要補" lists what the engine lacks).

**Starts after plm2-marks.** `port/marks` changes `core.py` (`_store_mark(..., via)` records the
handoff id or sent-back draft on each mark), `api.py`, `mcp/server.py`, `mcp/tools.py`. Begin only
once it is on `feat/ship-panel`; rebase `port/inbox` onto it first and build on its signatures.

## Global Constraints

- Work only in `.worktrees/port-inbox` (branch `port/inbox`). No push, merge or cherry-pick.
- Public contracts (AGENTS.md, design.md Compatibility): the queue file, MCP tools, routes. Old
  queue lines keep loading; an older release reading a new queue reads every `returned` item as a
  free handoff and ignores ops it does not know. `get_handoffs` and `reply_handoff` keep working,
  deprecated; `GET /api/handoffs` keeps its old `state` words (`seen`, `answered`).
- **Storage rule first:** design.md's inbox row is rewritten (Task 1) before any code writes a new
  op, field or file. Each thing an item owns goes with it, and a test shows it.
- Ids: one counter for every kind (`next_id`, as today).
- Five languages together (en, zh-TW, zh-CN, ja, ko) for every panel string; README line in all
  five, `grep -c '^## ' README*.md` one number. Users see "engine", never "daemon".
- Panel host is VS Code's built-in browser: key handlers ask `takenHere(e)`, never
  `e.defaultPrevented`; the clipboard may be refused (the demo's "type it" toast).
- Live checks on an engine of their own, ports 47700-47790 only; never 9333, 47695, 5179, 8791.
  Stop only processes this work started. Temporary folders are deleted when done.
- Commits `type(scope): summary`, staged by explicit path, trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; before each commit the staged diff
  passes the private-name grep the brief gives (its pattern is never written into the repo).
- Gates: `UV_NO_SYNC=1 PYTHONPATH=src uv run pytest -q`, `uv run pyflakes src tests`;
  panel: `pnpm -C panel test`, `typecheck`, `build`, `e2e`.

## Open for the owner (stop before the task that needs it)

The spec and the demos disagree or are silent here (listed in the report too). The plan names a
default, but the owning task waits for the owner's word:

1. **"已編輯"**: the spec keeps `edited_at` "for the panel (已編輯)"; demo plm2-handoff-edit shows
   no such marker. Default: store `edited_at`, show nothing until the owner asks (Task 11).
2. **Where the agent asks the author.** Spec: "the agent asks in the chat"; demo plm2-inbox-list
   shows the agent's question and the author's answer as lines on the item (#15, #18), and a
   reply box for the author. Spec does not say whether the agent sees the author's reply lines,
   nor how it learns of one (the mailbox wakes only on new items). Default: `get_inbox(id)` shows
   every line; an author reply on a `read` item publishes `inbox` but wakes no mailbox (Tasks 3, 6).
3. **Withdrawing a returned item.** Demo plm2-inbox-waiting offers 撤回 on #18 (a draft sent
   back); the spec's withdraw is written for handoffs. Default: allowed on any kind; the draft
   stays in the archive untouched (Task 3).
4. **The marks a handoff saved into its scenario** (`scenarios/<s>/.plm/marks/`, via the
   handoff id since plm2-marks) when the author edits the handoff: the ticket says the old
   pictures and frames go; the spec is silent on the saved marks. Default: they stay (as on
   withdraw today), the edit's marks are saved beside them (Task 4).
5. The demo's fake mailbox takes the newest unread item; the spec says oldest first. The port
   follows the spec (no task change; noted only).

## Review Focus

- An edit racing the agent's read: the agent reads between the panel's GET and its PUT. The PUT
  must be refused (409, code `read`) and nothing of the item, its pictures or frame copies
  changed (test `test_edit_refused_once_read_changes_nothing`, Task 4).
- A queue written by today's release, with `seen`, `answer` (text and draft), `withdraw` and
  `next` lines, folds to the same ids, words and the mapped states, and `keep_newest` on it keeps
  a `seen` item 25 items back (test `test_queue_written_today_loads`, Task 2).
- The engine stops while `inbox watch` runs: one "stopped" line, one "back" line when it returns,
  and every item added meanwhile is printed once (test `test_watch_says_stop_and_back`, Task 8).
- The author withdraws an item the agent is working on: `reply_item`, `close_item` and
  `propose_change(item=)` all refuse with "the author withdrew it", and `propose_change` refuses
  before it makes a draft (test `test_withdrawn_item_refuses_every_close`, Task 5).
- The panel is closed while a Done toast is up: nothing is closed (test in `inbox.test.ts`,
  `done is sent only when its toast is gone`, Task 10).

---

### Task 1: design.md and the data contract say what the inbox stores, before it stores it

**Files:** Modify `docs/design.md` ("What the engine stores": inbox and drafts rows; "Handing
over from the panel"; "Author setup" agent files table; "One write path"; "Compatibility"),
`docs/ui-data-contract.md` (handoff storage paragraph near "Handoffs clean up after themselves",
the withdraw row, the draft archive MCP paragraph).

- [ ] **Step 1:** Rewrite the inbox row: Where `workspace/queue/` (`handoffs.jsonl`, `pics/<id>/`,
  `frames/<id>/`, `shots/<id>.png`); Parent none; How it goes: an open item (`new`, `read`) stays
  with no limit; of items `done` or `withdrawn` the newest 20 stay and older ones go with their
  files; a withdrawn item keeps its files until then (its undo needs them); an edit replaces the
  item's pictures and frame copies in one step and leaves no old copy; staging folders
  (`pics/<id>.next`, `frames/<id>.next`) and files of no item go at start; a `returned` item owns
  no files and closes itself when its draft or scenario is gone. Status: "to build" with the
  list of this plan's parts. Drafts row: "To build (the inbox): the returned draft as an inbox
  item" stays until Task 14.
- [ ] **Step 2:** "Handing over from the panel": `get_inbox` gives the agent the prompt
  (`get_handoffs` deprecated); one paragraph on edit-while-new, withdraw/unwithdraw and the
  author's Done applied when its toast is gone (the spec's "The author's own changes"). Author
  setup table: rows for `.agents/skills/plm-inbox/SKILL.md`, `.claude/skills/plm-inbox/SKILL.md`,
  `.gemini/commands/plm-inbox.toml`, `.cursor/commands/plm-inbox.md`,
  `.github/prompts/plm-inbox.prompt.md` (committed). Compatibility: MCP tools row names
  `get_handoffs`/`reply_handoff` as deprecated aliases. One write path: the panel lists, replies,
  closes, withdraws and edits items.
- [ ] **Step 3:** ui-data-contract: the routes of Task 6 and the bus item
  `{"type": "inbox", "open", "unread", "new", "listening"}`; "a withdrawn one loses its files at
  once" becomes "keeps them until it is one of the 20 closed ones dropped".
- [ ] **Step 4:** Commit `docs: the inbox row and routes, before the inbox stores anything`.

### Task 2: Store: items, kinds, states and the fold

**Files:** Modify `src/playlikeme/store/handoffs.py`; Test `tests/test_inbox_store.py` (new),
`tests/fixtures/queue_2026_12_21.jsonl` (new: a queue as today's release writes it, hand-made with
generic words), `tests/legacy_queue.py` (new: a frozen copy of today's `HandoffQueue.items` fold,
the "older release").

**Interfaces:**
- Produces, in `store/handoffs.py`:
  - `Kind = Literal["handoff", "returned"]`, `State = Literal["new", "read", "done", "withdrawn"]`
  - `@dataclass(frozen=True) class Line: who: Literal["agent", "author"]; text: str; at: str`
  - `@dataclass(frozen=True) class End: how: Literal["reply", "draft", "restored", "deleted", "closed", "gone"]; by: Literal["agent", "author", "engine"]; at: str | None; draft: str | None = None; why: str | None = None`
  - `Handoff` (kept name, `Item = Handoff`) gains `kind: Kind = "handoff"`, `lines: tuple[Line, ...] = ()`,
    `end: End | None = None`, `edited_at: str | None = None`, `returned: int | None = None` (the
    draft number), `before: State | None = None` (a withdrawn item's state before), `compose: dict | None = None`;
    `state: State`. Properties `reply` (last agent line's text) and `draft` (`end.draft` when
    `how == "draft"`) keep today's readers working.
  - `HandoffQueue.add(..., kind="handoff", returned=None, compose=None) -> int`
  - `mark_read(ids)` (writes the old `seen` op, so an older release reads it as seen; `mark_seen` stays as alias)
  - `reply(id, who, text, at)`, `close(id, end: End)`, `withdraw(id, at)`, `unwithdraw(id)`,
    `edit(id, fields: dict, at)` (fields: `note`, `marks`, `context`, `prompt`, `scenario`, `compose`)
  - `item(id) -> Handoff | None`; `items()` newest first as today.
  - `keep_newest(keep=HANDOFFS_KEEP)`: drops only `done`/`withdrawn` items beyond the newest
    `keep` of them (by id); every open item stays.
  - `drop_strays()` also removes `pics/*.next` and `frames/*.next`.

Op lines (new ones additive; an older release skips ops it does not know):
`add` (+ `kind`, `returned`, `compose`; a `returned` add also writes `incident: null`,
`note` = reason, `marks: []`, `scenario`), `seen` → `read`, `answer` (old) → an agent line when
`text`, then `End("draft" if draft else "reply", "agent", None, draft)`, `reply`, `done`,
`withdraw` (remembers `before`), `unwithdraw` (back to `before`), `edit` (applied only while
`new`; sets `edited_at`). A `done` or `withdrawn` item ignores later ops, except `unwithdraw` on
`withdrawn`.

- [ ] **Step 1: Write the failing tests**
  - `test_queue_written_today_loads`: fold the fixture: ids, notes, marks unchanged; `seen` →
    `read`, `answered` → `done` with `end.how` `"reply"` or `"draft"` and the old `reply`/`draft`
    properties equal to the fixture's; a `withdraw` → `withdrawn`; `next_id()` one past the `next`
    line. Then append 25 closed items and `keep_newest(20)`: the fixture's `read` item survives.
  - `test_older_release_reads_new_queue`: write each new op through the queue; `legacy_queue.fold`
    returns every item, the `returned` one as a free handoff (`incident None`, `note` the reason),
    and raises nothing.
  - `test_states_follow_the_ops`: new → read → reply keeps read → close → done; a later reply or
    seen on done changes nothing; withdraw from read then unwithdraw → read; edit after read is
    ignored by the fold.
  - `test_keep_newest_keeps_every_open_item`: 30 open and 30 closed: 30 open + newest 20 closed
    stay; the dropped ones' `pics/`, `frames/`, `shots/` files are gone, the kept ones' remain.
  - `test_withdrawn_keeps_its_files_until_dropped`.
  - `test_strays_and_staging_go_at_start`: `pics/7.next/`, `frames/7.next/` and files of a missing
    id are removed by `drop_strays()`; an existing item's files stay.
- [ ] **Step 2:** `UV_NO_SYNC=1 PYTHONPATH=src uv run pytest tests/test_inbox_store.py -q` → FAIL.
- [ ] **Step 3:** Implement the fold and methods above in `store/handoffs.py`; update the module
  docstring to the new cleanup rule.
- [ ] **Step 4:** Same command → PASS; then the whole suite: `tests/test_store_handoffs.py` and
  `tests/test_handoff_storage.py` assertions on `"seen"`/`"answered"` and "withdrawn loses its
  files at once" are updated to the new words and rule (say so in the commit body).
- [ ] **Step 5:** Commit `feat(store): one inbox of items with kinds and states; old queues fold to the new states`.

### Task 3: Authoring core: reading, replying, closing, withdrawing, and the change hook

**Files:** Modify `src/playlikeme/authoring/core.py`; Test `tests/test_inbox_authoring.py` (new).

**Interfaces:**
- Consumes: Task 2's queue.
- Produces on `Authoring`:
  - `on_inbox: Callable[[dict], None] | None = None`; private `_inbox_changed(new: int | None = None)`
    called after every queue write, with `{"type": "inbox", "open": N, "unread": M, "new": id|None}`;
    a raising hook is logged, never the caller's error.
  - `inbox(include_closed: bool = False) -> list[Handoff]` (oldest first), `inbox_counts() -> tuple[int, int]`
  - `read_item(id) -> Handoff`: the item; marks it `read` when `new`; a withdrawn item is
    returned as is.
  - `reply_item(id, text, who="agent") -> None`
  - `close_item(id, why=None, by="agent", how="closed", draft=None) -> None`
  - `withdraw_item(id) -> None` (on `new` or `read`; any kind; takes the incident note back as
    `withdraw_handoff` does today; keeps the files); `unwithdraw_item(id) -> None` (state back to
    `before`; puts the incident note back with `add_feedback(..., hid)`)
  - `withdraw_handoff` stays, now `withdraw_item`; `reply_handoff(id, text)` = `reply_item` then
    `close_item(how="reply")`.
  - `class ItemClosed(StoreError)` with `code` `"withdrawn"` ("the author withdrew it"), `"done"`
    ("item N is already closed") or `"read"` (Task 4), mapped to 409 by `daemon/errors.py`.

- [ ] **Step 1: Write the failing tests**: `test_reading_marks_read_listing_does_not`;
  `test_reply_keeps_item_open`; `test_close_records_how_and_why`; `test_withdraw_on_new_and_read_then_undo`
  (state back to what it was, incident note back); `test_withdrawn_item_refuses_reply_and_close`
  (message contains "the author withdrew it"); `test_closed_item_refuses_reply`;
  `test_hook_hears_every_change` (add, read, reply, close, withdraw, unwithdraw each call the hook
  once with the right counts; `new` set only on add); `test_returned_item_can_be_withdrawn`
  (open question 3's default; the draft stays archived).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS, whole suite PASS.
- [ ] **Step 5:** Commit `feat(authoring): read, reply, close, withdraw and take back inbox items`.

### Task 4: Authoring core: edit while new, atomically

**Files:** Modify `src/playlikeme/authoring/core.py`; Test `tests/test_inbox_edit.py` (new).

**Interfaces:**
- Produces: `Authoring.edit_item(id, note, marks, context=None, prompt=None, scenario=None,
  pictures=None, compose=None) -> None`; raises `ItemClosed(code="read")` when the item is no
  longer `new` (or is not a handoff). The input checks of `handoff()` move into
  `_check_handoff_input(...)`, shared by both.
- `handoff()` gains `compose: dict | None = None` (the panel's composer snapshot: words, incident,
  marks without pictures, the header line; at most 256 KB with `context`), stored on the `add`
  line and never shown to the agent.

Under the core lock: check `new`; validate; save new marks into the scenario (via
`{"kind": "handoff", "handoff": id}`; old ones stay, open question 4); write pictures and frame
copies into `pics/<id>.next` and `frames/<id>.next`; swap each with the live folder (old one
renamed aside, new one in, old one removed); replace the incident note; append the `edit` op.
Any failure before the op line restores the old folders and the note.

- [ ] **Step 1: Write the failing tests**: `test_edit_replaces_words_marks_pictures_and_frames`
  (old picture and frame copy gone, no `.next` left, `edited_at` set, `get` shows new words);
  `test_edit_refused_once_read_changes_nothing` (read, then edit → `ItemClosed` code `read`;
  files byte-identical, no new op line); `test_edit_failure_leaves_the_item_as_it_was` (monkeypatch
  `HandoffQueue.edit` to raise: old files back, note back); `test_compose_is_kept_and_not_in_the_prompt`.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS.
- [ ] **Step 5:** Commit `feat(authoring): an unread handoff can be edited, in one step that refuses once read`.

### Task 5: Returned drafts, and every way of dealing closing its item

**Files:** Modify `src/playlikeme/authoring/core.py`; Test `tests/test_inbox_dealing.py` (new).

**Interfaces:**
- `reject(scenario, ref, note, marks=())` adds a `returned` item (`scenario`, `returned=n`,
  `note`); `propose(..., replaces=n)` adds none (owner's decision 6).
- `propose(..., item: int | None = None)`: refuses through `ItemClosed` before any git write when
  `item` is withdrawn or done; closes it with `End("draft", "agent", at, f"draft/{n}")`. The
  existing incident auto-close stays.
- `restore(scenario, ref, item=None, by="author")` and `delete_draft(scenario, ref, item=None, by="author")`:
  close `item` (`how` `"restored"`/`"deleted"`, `draft` ref) and also any open `returned` item of
  that scenario and draft number.
- `sweep_returned() -> list[int]`: closes open `returned` items whose scenario or draft is gone
  (`End("gone", "engine", at, ref, why="draft N of S is gone")` / "scenario S is gone"). Called
  by `inbox()` and `tidy_handoffs()`.

- [ ] **Step 1: Write the failing tests**: `test_reject_adds_a_returned_item` (kind, draft, reason,
  empty reason allowed, `new` set in the hook call); `test_replace_adds_no_item`;
  `test_each_way_of_dealing_closes` (parametrised: reply+close, propose(item), restore(item),
  delete_draft(item), close(why), panel restore/delete without item closing the returned item of
  that draft); `test_reading_is_not_dealing`; `test_withdrawn_item_refuses_every_close`
  (Review Focus; no new draft number used); `test_returned_item_closes_when_its_draft_goes` and
  `..._when_its_scenario_goes`; `test_what_an_item_owns_goes_with_it` (a handoff with pictures
  and frame copies, closed and pushed past the 20: its `pics/`, `frames/` gone; a returned item
  dropped the same way leaves the draft record alone).
- [ ] **Step 2-4:** Run → FAIL, implement, PASS.
- [ ] **Step 5:** Commit `feat(authoring): a draft sent back is an inbox item, and every way of dealing closes its item`.

### Task 6: Daemon: inbox routes, the bus item and the long-poll

**Files:** Modify `src/playlikeme/daemon/api.py`, `src/playlikeme/daemon/app.py`,
`src/playlikeme/daemon/ws.py` (snapshot), `src/playlikeme/daemon/errors.py`, `src/playlikeme/daemon/wire.py`;
Create `src/playlikeme/daemon/inbox_wait.py`; Test `tests/test_inbox_api.py` (new).

**Interfaces:**
- `inbox_wait.Listeners`: `enter()`, `leave()`, `listening -> bool` (true while a wait is held and
  for 5 s after the last one ends, so `watch` re-requesting does not flicker); calls back on change.
- `app.py` sets `auth.on_inbox` to publish on the bus with `"listening"` added; `Listeners`
  changes publish the same item.
- Routes (JSON per `wire.item_json(h)`: `id, kind, state, added, edited_at, scenario, incident,
  returned, note, compose, marks, pics, lines, end`):

| Route | Does |
|---|---|
| `GET /api/inbox` | every item, newest first (the panel's list); never marks read |
| `GET /api/inbox/{id}` | one item, whole; never marks read |
| `GET /api/inbox/{id}/pics/{n}` | mark n's own picture (PNG), 404 when none |
| `PUT /api/inbox/{id}` | edit (handoff body + `compose`); 409 code `read` once read |
| `POST /api/inbox/{id}/reply` `{text}` | an author line |
| `POST /api/inbox/{id}/close` `{why?}` | closed by the author |
| `POST /api/inbox/{id}/withdraw`, `/unwithdraw` | as Task 3 |
| `GET /api/inbox/wait?after=<id>&timeout=<s>` | open items with a higher id at once, else held on a bus subscription until one is added or `timeout` (default and max 60) → `{"items": [{id, kind, subject}], "top": id}` |

  `POST /api/handoffs` takes `compose`. `POST /api/handoffs/{id}/withdraw` stays (calls
  `withdraw_item`). `GET /api/handoffs` keeps today's shape: handoff items only, `state` mapped
  back (`read` → `seen`, `done` → `answered`, `reply`, `draft`). `/ws` snapshot gains
  `"inbox": {open, unread, listening}`. `ItemClosed` → 409 with its code.

- [ ] **Step 1: Write the failing tests**: each route's happy path and refusal;
  `test_old_handoffs_route_keeps_its_words`; `test_wait_returns_at_once_when_waiting`;
  `test_wait_blocks_then_wakes_on_add` (a thread adds after 0.3 s; answered within 1 s);
  `test_wait_times_out_empty` (`timeout=1`); `test_listening_is_published_and_lingers`;
  `test_inbox_item_on_every_change` (subscribe the bus; a POST handoff, reject, reply, close each
  publish one `inbox` item); `test_snapshot_has_inbox_counts`.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS.
- [ ] **Step 5:** Commit `feat(daemon): inbox routes, the bus inbox item and the inbox wait long-poll`.

### Task 7: MCP: get_inbox, reply_item, close_item, item on propose, deprecated aliases

**Files:** Modify `src/playlikeme/mcp/tools.py`, `src/playlikeme/mcp/server.py`; Test
`tests/test_mcp_inbox.py` (new), `tests/test_mcp_tools.py` (aliases).

**Interfaces (tools.py):**
- `get_inbox(auth, id=None, include_done=False)`: without `id`, one line per open item, oldest
  first: `#<id> <kind> <state> <age> <subject>` (`subject`: a handoff's first line of words, 80
  characters; a returned one `draft <n> of <scenario> sent back: "<reason>"` or `... no reason given`);
  `include_done` adds closed ones with how each ended; `no open items` when none. With `id`: the
  item via `read_item` (marks read); a handoff as `_handoff_block`, a returned one as its scenario,
  draft, reason and the `get_draft_changes` title and places; then its lines (`agent`/`author`, time)
  and how it ended; a withdrawn item says `withdrawn by the author: do not act on it`.
- `reply_item(auth, id, text)`, `close_item(auth, id, why=None)`.
- `propose_change(..., item=None)` passes `item` to `auth.propose`; `restore_draft`/`delete_draft`
  pass `item` and `by="agent"` to the core (`_close_item` helper goes).
- `get_handoffs`: description starts `Deprecated: use get_inbox.`; lists handoff items only; still
  marks them read. `reply_handoff`: deprecated description, behaviour as Task 3.
- `get_handoff_image(id, which)` takes any item id.
- `get_status` and `list_scenarios` end with `inbox: N open (M not read)` when N > 0.
- `INSTRUCTIONS` adds `Items the author passed from the panel wait in get_inbox.`
- server.py: every tool that changes the inbox needs no extra publish (the core hook does it).

- [ ] **Step 1: Write the failing tests**: `test_get_inbox_lists_open_items_oldest_first`;
  `test_get_inbox_whole_item_marks_read_listing_does_not`; `test_get_inbox_returned_item_says_the_reason_or_asks`;
  `test_reply_item_then_close_item`; `test_withdrawn_refusals_say_the_author_withdrew_it`;
  `test_propose_change_item_closes`; `test_get_handoffs_and_reply_handoff_unchanged_on_todays_queue`
  (Task 2's fixture copied into a workspace: the same text as today's release gives, but the
  deprecation line); `test_status_ends_with_inbox_line`; `test_instructions_name_get_inbox`.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS.
- [ ] **Step 5:** Commit `feat(mcp): get_inbox, reply_item and close_item; get_handoffs and reply_handoff deprecated`.

### Task 8: CLI: `playlikeme inbox wait|watch`

**Files:** Modify `src/playlikeme/cli.py`; Create `src/playlikeme/inbox_cli.py`; Test
`tests/test_cli_inbox.py` (new; a real daemon app on a free port in 47700-47790 via
`uvicorn` in a thread, or the TestClient transport injected).

**Interfaces:**
- `inbox_cli.wait(workspace: Path, after: int, out, get=...) -> int` and
  `watch(workspace, out, get=..., retry_s=5.0, stop=None) -> int`; `get` is the HTTP call
  (injected in tests). Port and token from `workspace/daemon.json`; `Authorization: Bearer`.
- Lines (exact): `plm-inbox: item <id>, <kind> about <subject>. Run /plm-inbox.`;
  `plm-inbox: the engine stopped; trying again every 5 s.`; `plm-inbox: the engine is back.`;
  `plm-inbox: no engine runs on this folder.` (no daemon.json).
- `wait`: long-polls `after` (default 0, so it returns at once when anything is open), prints one
  line per item and exits 0; when the engine cannot be reached prints the stopped line and exits 2.
- `watch`: starts at `after=0` (prints each open item once), then the highest id seen; never exits
  on its own; on a failed call prints the stopped line once, retries every 5 s, prints the back
  line once on success; flushes after each line (Monitor reads lines).
- `playlikeme inbox wait [--after N] [--workspace DIR]`, `playlikeme inbox watch [--workspace DIR]`.

- [ ] **Step 1: Write the failing tests**: `test_wait_prints_waiting_items_and_exits`;
  `test_wait_blocks_until_an_add`; `test_wait_says_when_no_engine`; `test_watch_says_stop_and_back`
  (Review Focus; fake `get` that fails twice then serves two items: exactly one stopped line, one
  back line, each item once); `test_lines_flush`.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS.
- [ ] **Step 5:** Commit `feat(cli): inbox wait and watch tell an agent of new items`.

### Task 9: The `/plm-inbox` skill, the vendor command files and the authoring skill

**Files:** Create `.agents/skills/plm-inbox/SKILL.md`, `.claude/skills/plm-inbox/SKILL.md`,
`.gemini/commands/plm-inbox.toml`, `.cursor/commands/plm-inbox.md`,
`.github/prompts/plm-inbox.prompt.md`; Modify `.agents/skills/plm-authoring/SKILL.md`,
`.claude/skills/plm-authoring/SKILL.md` (description: "an item in the inbox"), `AGENTS.md` (one
line), `README.md` and `README.{zh-TW,zh-CN,ja,ko}.md` (one sentence after the "keep your coding
agent's chat next to it" paragraph); Test `tests/test_agent_config.py`.

- [ ] **Step 1:** Check each vendor's current project-command format in its docs (Gemini CLI
  custom commands TOML `prompt`/`description`; Cursor `.cursor/commands/*.md`; VS Code
  `.github/prompts/*.prompt.md` front matter; Claude Code skills `name`/`description`) and note
  the URL in the commit body. A vendor with none: skip its file, say so in design.md's table.
- [ ] **Step 2: Write the failing test** `test_inbox_command_files_name_the_skill`: each vendor file
  exists and contains `.agents/skills/plm-inbox/SKILL.md`; the two SKILL.md heads are equal (as
  for plm-authoring); `AGENTS.md` names `/plm-inbox`; `.gitignore` ignores none of them
  (`git check-ignore` returns 1).
- [ ] **Step 3:** Write the skill: the procedure (get_inbox; each item oldest first: read whole,
  deal with it by plm-authoring, close as the spec's table says; ask where unclear and leave it;
  end by saying what is still open and why); `watch` (only when the author typed it or agreed:
  Claude Code runs `uv run playlikeme inbox watch` under Monitor and re-arms it on expiry until
  `stop`; other agents run `inbox wait` in a background shell and again after each line; on a
  line run the procedure at once; on the stopped line tell the author); `stop`; may offer the
  mailbox in words, never start it. The plm-authoring skill: close every item worked on, one of
  the listed ways; a pile you cannot deal with is told to the author. Vendor files only name the
  skill file and pass the argument (`once`, `watch`, `stop`).
- [ ] **Step 4:** Run → PASS; `grep -c '^## ' README*.md` one number.
- [ ] **Step 5:** Commit `feat(agents): /plm-inbox for every agent, and the mailbox only on the author's word`.

### Task 10: Panel: the inbox store, API and bus

**Files:** Modify `panel/src/api/contract.ts`, `panel/src/api/client.ts`,
`panel/src/stores/connection.ts` (`WsType` gains `'inbox'`), `panel/src/stores/agent.ts`;
Create `panel/src/stores/inbox.ts`; Test `panel/src/stores/inbox.test.ts`.

**Interfaces:**
- contract.ts: `InboxItem` (the JSON of Task 6), `InboxEnd`, `InboxLine`, `InboxEvent`,
  `HandoffBody.compose?: ComposeSnapshot` (`{text, incident, where, marks: Kept without thumb}`).
- client.ts: `inbox()`, `inboxItem(id)`, `inboxPic(id, n)` (URL), `editItem(id, body)`,
  `replyItem(id, text)`, `closeItem(id, why?)`, `withdrawItem(id)`, `unwithdrawItem(id)`.
- `useInbox` (store): `items`, `view: 'compose' | 'list' | 'item'`, `openId`, `current`, `waiting`
  (new or read), `listening`, `show(id)`, `back(): boolean`, `reply(id, text)`,
  `done(id, why)` (shows done at once; `closeItem` sent from the toast's `gone`, nothing if
  undone; a failure toasts and rereads), `withdraw(id)` (sent at once; toast undo →
  `unwithdrawItem`), `refresh()` on `inbox` bus items and `snapshot`.
- agent.ts `send()` sends `compose`; the sent toast's 復原 keeps today's behaviour (withdraw, words
  back into the run's draft).

- [ ] **Step 1: Write the failing tests** (Vitest, api mocked as `versions.test.ts` does):
  `lists newest first, waiting ones on top`; `done is sent only when its toast is gone`
  (Review Focus: undo → no call; store disposed before gone → no call); `withdraw and its undo`;
  `an inbox bus item rereads the list`; `a send carries the composer snapshot`.
- [ ] **Step 2:** `pnpm -C panel test -- inbox` → FAIL. **Step 3:** Implement. **Step 4:** PASS;
  `pnpm -C panel typecheck`.
- [ ] **Step 5:** Commit `feat(panel): the inbox store on the engine's inbox routes and bus item`.

### Task 11: Panel: the inbox list and item in the composer (plm2-inbox-list)

**Files:** Create `panel/src/components/InboxView.vue`, `panel/src/components/InboxView.test.ts`;
Modify `panel/src/components/AgentComposer.vue`, `panel/src/i18n/locales/{en,zh-TW,zh-CN,ja,ko}.json`.

Match demo `demo/plm2-inbox-list` (benchmark its UX with framework idioms, never copy demo code;
every behaviour is required, any omission told to the owner first):
- the inbox icon left of × in the composer's title bar; the title bar becomes the inbox title or
  `#id · kind` with ← back; the composer's unsent words stay.
- list: four aligned columns (kind icon, subject with how it ended or the agent's last words,
  state dot and word, age right-aligned with tabular digits and full time in the tooltip);
  ↑/↓ move between rows, Enter opens, focus returns to the row on back.
- item: the header line (`compose.where`), the words with @圖片N chips, the marks' own pictures
  (`inboxPic`), the lines (agent / you, each with time), how it ended; reply box with 回覆
  (Ctrl+Enter) and 完成 (typed words become the reason) while open.
- colours: blue waiting (new solid, read hollow), green done, grey dashed withdrawn.
- motion: switching views and opening an item, 150 ms slide with fade, reversed going back; the
  composer box moves under the title bar while the inbox shows so toasts stay reachable.
- Esc: one layer at a time (item → list → compose → closed), through the composer's handler and
  the panel's Esc layer with `takenHere(e)`.
- strings: the demo's `ib.*` keys in all five locales (title, four states and their tips, kinds,
  ages, ending phrases, reply/done and tips, empty state).
- open question 1: no 已編輯 marker unless the owner asks.

- [ ] **Step 1: Write the failing component tests**: rows in order with the four columns;
  Enter opens and Esc steps back one layer at a time; reply appends a line; 完成 shows done and a
  toast with 復原; the composer's words survive a trip to the inbox and back.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS; typecheck and build.
- [ ] **Step 5:** Commit `feat(panel): the composer's inbox lists every item, opens one, replies and closes`.

### Task 12: Panel: waiting on top, the commands, withdraw, listening (plm2-inbox-waiting)

**Files:** Modify `panel/src/components/InboxView.vue`, `panel/src/components/AgentComposer.vue`,
locales, tests.

Match demo `demo/plm2-inbox-waiting`:
- groups "Waiting N" (new and read, on top) and "Dealt with N"; no colour or threshold at any count.
- the hint row under "Waiting": "In the agent's chat, type" with `/plm-inbox` and
  `/plm-inbox watch` buttons; tooltips say what pasting each into the agent's chat has the agent
  do (the demo's `cmdTip`, `watchTip`); click copies, toast `Copied …`, and when the host refuses
  the clipboard `Could not copy: type … in the agent's chat`.
- while `listening`: the hint row fades to green "The agent is listening" with a slowly pulsing
  dot (tooltip `listenTip`), and back.
- a waiting row on hover or keyboard focus shows 撤回 in the age cell (columns do not move);
  the item view has 撤回 beside 完成; toast `#id withdrawn · 復原` (unwithdraw).
- rows moving between groups slide (180 ms).
- the inbox icon carries a quiet count of waiting items (no colour), tooltip `N waiting for the agent`.

- [ ] **Step 1: Write the failing tests**: waiting group first with its count; withdraw from a
  row and its undo move the row between groups; the copy fallback toast; the badge counts
  waiting; `listening` swaps the hint row.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS; typecheck and build.
- [ ] **Step 5:** Commit `feat(panel): waiting items on top, how to get them taken, withdraw, and the agent listening`.

### Task 13: Panel: edit an unread handoff (plm2-handoff-edit)

**Files:** Modify `panel/src/stores/inbox.ts`, `panel/src/stores/agent.ts`,
`panel/src/stores/marks.ts` (a `swap(text, kept)` as the demo uses), `AgentComposer.vue`,
`InboxView.vue`, locales, tests.

Match demo `demo/plm2-handoff-edit`:
- 編輯 on an unread handoff's item view; on a read one it is greyed with `editReadTip`; a returned
  item and a handoff with no `compose` (sent before this) have none.
- 編輯 sets the composer's unsent words and marks aside and loads the item's `compose` (marks get
  their pictures from `inboxPic`); title `Editing #id` in accent with ← ; Send reads 更新
  (`updateTip`, Ctrl+Enter); every composer function (marks, 預覽) works as usual.
- 更新: `PUT /api/inbox/{id}` with the same body `send()` builds; back to the item; toast
  `#id updated · 復原`, whose undo PUTs the previous content (refused once read, said in a toast).
- Esc or ←: the changes dropped, back to the item, toast `#id left as it was · 復原` that reopens
  the edit with what was typed; the set-aside words and marks come back in every case.
- the agent reads it meanwhile (an `inbox` bus item shows it `read`, or the PUT answers 409
  `read`): the yellow line `readMeanwhile` fades in above the box and 更新 turns back into 交給
  agent, which sends a new item; the set-aside words come back after.
- closing the composer with × keeps the edit; reopening shows it.
- 150 ms slide in and out of the edit, the yellow line fades in.

- [ ] **Step 1: Write the failing tests**: edit is offered only for new handoffs with `compose`;
  update sends PUT and restores the set-aside words; cancel's toast undo reopens the edit with the
  typed words; a 409 shows the line and turns the button back.
- [ ] **Step 2-4:** Run → FAIL, implement, PASS; typecheck and build.
- [ ] **Step 5:** Commit `feat(panel): an unread handoff reopens in the composer and Update replaces it`.

### Task 14: e2e, live check, and the docs say it is built

**Files:** Modify `panel/e2e/fixture.py` (scenario `toy-inbox`: three handoffs `new`, `read`,
`done`, one returned draft, one withdrawn; generic words); Create `panel/e2e/inbox.spec.ts`;
Modify `docs/design.md`, `docs/ui-data-contract.md`, the spec's first line.

- [ ] **Step 1: e2e** (serial, one daemon): list order and groups; open, reply, Done after the
  toast (the API shows `done` only then); withdraw a waiting row and undo (API state round trip);
  edit an unread handoff, update, and the API shows the new words; a second edit after the item
  is read through the API shows the yellow line; the commands' copy fallback (clipboard denied);
  listening appears while a `GET /api/inbox/wait` is held by the test and fades after; a
  `vscode-keys`-style host marker on Esc still steps back one layer. Motion durations measured
  (150 ms views, 180 ms rows), not screenshotted.
- [ ] **Step 2:** `pnpm -C panel e2e` → PASS, with the four panel gates and the Python suite.
- [ ] **Step 3: Live check** on its own engine: `uv run playlikeme serve --port 47711
  --workspace <temp> --scenarios <temp>` (a free port in 47700-47790; never 9333, 47695, 5179,
  8791), panel in VS Code's built-in browser. Send a handoff and send a draft back; in Claude
  Code run `/plm-inbox`: both end closed, shown closed in the panel. Then `/plm-inbox watch`,
  send another, see it picked up within seconds; again after Monitor is re-armed; `/plm-inbox stop`.
  Stop the engine (watch prints the stopped line) and start it (the back line). Stop only that
  engine; delete the temp folders. Record what was seen in the PR body.
- [ ] **Step 4: Docs:** design.md inbox row status → built (keeping open items out of the 20,
  `/plm-inbox`, the mailbox, returned drafts, edit, withdraw/undo); drafts row's "To build (the
  inbox)" removed; ui-data-contract matches the routes as built; the spec gets a first line naming
  the chapters that now hold it; the owner's answers to "Open for the owner" written into design.md.
- [ ] **Step 5:** Commit `test(panel): e2e of the inbox` and `docs: the inbox is built`.
