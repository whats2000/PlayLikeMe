# Draft archive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A draft sent back, or replaced by a newer draft, goes to an archive in the version list
instead of vanishing; from there it can be taken back or deleted for good (its branch and trial
results, then `git gc --auto`), by the author in the panel and by the agent through MCP. Sending
back takes an optional reason the agent reads.

**Architecture:** The archive is not a new store: it is the draft's own record,
`scenarios/<s>/.plm/drafts/<n>.json`, which gains `archived_at`, `replaced_by` and
`reject.at`. A draft is archived when its state is `rejected`, or `superseded` with a
`replaced_by` (a draft that went live and was later replaced keeps reading `superseded` with no
`replaced_by`, and is not archived: it is a version). Deleting removes the ref
`refs/heads/draft/<n>` and the record, then runs `git gc --auto`; the draft counter moves to
`state.json` (`last_draft`) so a number is never given twice. The panel builds the reason row,
the folded archive and the delayed delete on its existing stores (versions, review, toasts).

**Tech Stack:** Python 3 (engine, Starlette API, FastMCP), git; Vue 3 + TypeScript + PrimeVue +
Pinia (panel), Vitest, Playwright.

**Spec:** board item `plm2-draft-archive` (`.claude/demo/features/p2da.js`), its demo
(branch `demo/plm2-draft-archive`, commits a221210 and 9cc2483), design.md "What the engine
stores" (drafts row), `docs/superpowers/specs/2026-12-22-agent-inbox.md` (names
`restore_draft`, `delete_draft`), `docs/ui-data-contract.md`.

## Global Constraints

- Five languages together: en, zh-TW, zh-CN, ja, ko; in `panel/src/i18n/locales/*.json` only
  new keys are added (another port edits the same files at the same time).
- Users see "engine", never "daemon"; everyday words.
- Public contracts change additively: old draft records (no `archived_at`, `reject` without `at`)
  still load; MCP tools are only added to (`restore_draft`, `delete_draft`) or gain optional
  arguments (`propose_change(replaces=None)`).
- Out of scope (the inbox work): the `returned` inbox item, `get_inbox`, `/plm-inbox`, the
  mailbox. `item` on the new MCP tools closes a handoff (the only item kind built today).
- Commits `type(scope): summary`, staged by explicit path, trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; private-name grep before each.
- Gates: pytest (`UV_NO_SYNC=1 PYTHONPATH=src`), pyflakes, `pnpm -C panel test|typecheck|build|e2e`.

## Review Focus

- A draft deleted for good is the highest number: the next draft must not reuse its number
  (test `test_numbers_never_repeat_after_a_delete`).
- Delete or restore of a draft that is not archived (pending, going live, a past live one) is
  refused (test `test_delete_refuses_what_is_not_archived`).
- Deleting removes nothing of another draft or of the versions: the live version and every
  other draft still load (test `test_delete_removes_only_its_branch_and_results`).
- An old record written before this change (rejected, no `archived_at`) is in the archive with
  no time (test `test_old_rejected_record_is_archived_without_a_time`).
- The panel is closed while a delete's toast is up: nothing is deleted (the draft stays
  archived; the delete is sent only when the toast goes).

---

### Task 1: Engine: archive, replace, restore, delete

**Files:** Modify `src/playlikeme/authoring/drafts.py`, `src/playlikeme/authoring/core.py`;
Test `tests/test_draft_archive.py` (new).

**Interfaces (produces):**
- `Draft` gains `replaced_by: int | None = None`, `archived_at: str | None = None`,
  `archived: bool = False` (last fields, defaults).
- `Authoring.propose(scenario, patch, reason, author, incident=None, replaces: int | None = None) -> str`
- `Authoring.reject(...)` stores `reject = {"note", "at"}` and `archived_at` (local time, seconds).
- `Authoring.restore(scenario, ref)` accepts archived and superseded drafts; clears
  `replaced_by`, `archived_at`, `reject`.
- `Authoring.delete_draft(scenario, ref) -> None`: StoreError unless archived.

- [ ] Tests: reject stores note+at and archives; replaces archives the old one with
  `replaced_by`; a replaces of a non-pending draft is refused and makes no draft; restore of a
  replaced draft; delete removes the ref, the record, nothing else (other drafts, versions, live
  load); numbers never repeat; delete refuses pending/live/superseded-without-replaced_by; old
  record loads archived with `archived_at` None; go-live of an archived draft is refused.
- [ ] Run: fail. Implement. Run: pass. Commit `feat(authoring): archive sent-back and replaced drafts, delete for good`.

### Task 2: API and MCP

**Files:** `src/playlikeme/daemon/api.py`, `src/playlikeme/mcp/tools.py`,
`src/playlikeme/mcp/server.py`; tests in `tests/test_draft_archive.py`, `tests/test_mcp_tools.py`
(TABLE gains the two tools).

- `POST /api/scenarios/{id}/drafts/{n}/delete` → `{"ok": true}`, publishes `pending`; 400 when
  not archived; 404 unknown.
- `POST /api/scenarios/{id}/drafts` takes optional `replaces` (int).
- MCP `restore_draft(scenario, draft, item=None)`, `delete_draft(scenario, draft, item=None)`
  (`draft`: `n` or `draft/<n>`), `propose_change(..., replaces=None)`; `get_draft_changes` adds
  one line when the draft is archived (sent back with the reason, or replaced by draft N).
- [ ] Tests first, then code, then commit `feat(mcp): restore_draft and delete_draft, as the panel's`.

### Task 3: Panel stores

**Files:** `panel/src/api/contract.ts`, `panel/src/api/client.ts`, `panel/src/stores/toasts.ts`,
`panel/src/stores/versions.ts`, `panel/src/stores/review.ts`; tests `versions.test.ts`,
`toasts` test.

- `toasts.show(text, { ..., gone?: () => unknown })`: `gone` runs when the toast leaves without
  its action (time out or ×).
- versions: `archived` (archived drafts minus those being deleted, newest `archived_at` first),
  `reject(n, note = '')` (note trimmed; toast `ver.rejectedArch` with 復原), `unarchive(n)`,
  `remove(n)` (hidden at once; `api.deleteDraft` in `gone`; undo shows it again).
- review: `decide(how, n, note = '')`.
- [ ] Tests first; commit `feat(panel): archive, restore and delayed delete in the versions store`.

### Task 4: Panel UI and locales

**Files:** `VersionsPopover.vue`, `ReviewBar.vue`, five locale files, their tests, e2e
`panel/e2e/draft-archive.spec.ts` and the `toy-archive` scenario in `panel/e2e/fixture.py`.

- Reason row (grid rows 0fr→1fr + opacity, `--motion`), input focused, Enter sends, Esc closes and
  focuses the trash; archive folded header `封存 N` (button, chevron), dashed cards, Take back,
  Delete for good; list in a `TransitionGroup` that stays mounted so the last draft leaves with
  its motion.
- New keys only: `ver.rejectedArch, unarchived, deletedDraft, undoDelete, whyPh, sendBack,
  sendBackTip, replacedBy, sentBack, archive, archiveNone, unarchive, unarchiveTip, deleteDraft,
  deleteDraftTip, rejectAskTip`.
- [ ] Tests first; gates; commit `feat(panel): reason row and draft archive in the version list`.

### Task 5: Docs

- design.md drafts row → built; storage row for `state.json` names `last_draft`; MCP list where
  the tools are listed; ui-data-contract: draft fields, delete route, `replaces`.
- Commit `docs: the draft archive is built`.
