# Working rules for this project

For any coding agent; `CLAUDE.md` imports this file for Claude Code.

Whoever works in this clone develops the platform and builds scenarios, often
both in one session. These are the platform rules. **Building or changing a
scenario: read `.agents/skills/plm-authoring/SKILL.md` first.** What the
author passes from the panel waits in the agent's inbox: read it with
`/plm-inbox` (`.agents/skills/plm-inbox/SKILL.md`). Players use
the released app only. Before adding a feature, name whom it is for ("Who it
is for" in [docs/design.md](docs/design.md)).

A rule or decision that holds for everyone who works here goes in this file or
in design.md, never only in one agent's private memory: the next developer's
agent would not have it.

## Requirements

**[docs/design.md](docs/design.md) is the one spec, by chapter**; it serves
the goal in [docs/vision.md](docs/vision.md). Specs in
`docs/superpowers/specs/` are the working papers for one change and stay as
its record, but they drifted apart and contradicted each other, so:

- **Before writing a spec**, read the design.md chapters it touches and the
  ones that name the same files, settings or screens. A spec that contradicts a
  chapter says so in its first lines, and the owner settles it before any code.
- **Before implementing**, read those chapters and the spec, and check the code
  against every line of both, not only the new ones. Where they disagree, stop
  and say which.
- **Before a pull request is merged**, every decision its specs made is written
  into its chapter of design.md, replacing what it changes, and each spec it
  covered gets a first line naming the chapters that now hold it. After that,
  design.md wins where the two differ.
- **A storage lifecycle is thought through when it is designed; the merge
  only checks it.** A spec or demo that makes the engine keep something
  writes its row of design.md's "What the engine stores" first: where it
  lives, its parent, how it goes and when, its limit. That includes what an
  upgrade cannot move (a record whose scenario is gone, a file of an old
  layout): who sees it and who can clean it. Something with no parent left
  is a storage leak, even if nobody hits it in development. Before a pull
  request is merged, check that every row it touched is built or planned,
  never left to build.
- [docs/ui-data-contract.md](docs/ui-data-contract.md) is the panel's data
  contract, referenced from design.md.

Check a screen against the SRS lines it implements; where a demo
leaves out or contradicts the SRS, the gap goes back to the board as a demo
built to the SRS, never into code as a silent simplification. The owner's
method suggestions are input, not spec; their UI/UX feedback names a real
problem whose fix is yours to design. Propose a better way, with the reason,
instead of following a suggestion as written.

`docs/planned/` holds what may come later, one file a topic. Never build from
it until the owner approves it; then it moves into the design.

## Demo first, then port

Every change to how the panel looks or is operated follows the
demo-review-flow skill (demo-review-skills plugin), and its UI principles
apply to every demo and every port. This project adds:

- The owner's requests included: each is a demo on the review board, one
  ticket per function, before the panel changes.
- Demos live under `.claude/`. They are never served as the product,
  copied into `src/` or patched as if they were ship code.
- Ship code: TypeScript on the front-end framework the owner chooses, in
  the repo, built, tested, committed. `shipped` on the board means it is in
  that committed build.

## Panel UI

Reference apps: ComfyUI for the canvas, VS Code for the chrome. The UI
rules themselves are the plugin's UI principles.

### The panel runs inside the IDE

Authors open the panel in their IDE's built-in browser (VS Code's), not in a
plain browser tab, and that host is the standard. It differs from a web page:

- The host takes keys it binds itself. VS Code marks Esc and F8 handled
  (`defaultPrevented`) from outside the page before the panel's window
  handlers run, and nothing in the page called `preventDefault`. A handler
  that yields to "someone already took this key" asks
  `takenHere(e)` (`panel/src/domain/takenHere.ts`), never
  `e.defaultPrevented`.
- Expect the same of anything the host may own: other keybindings, focus,
  the clipboard, new windows and pop-ups, storage, file downloads.
- Headless Chromium or a plain browser passing is not evidence it works
  in the IDE. When a key or browser feature "does nothing" there, suspect
  the host first. e2e stands in for a host marker as in
  `panel/e2e/vscode-keys.spec.ts`.

## Contracts and code

- Scenarios, `.plm` packages, MCP tools, the backend interface and workspace
  files are public contracts: change them only with a schema bump and a
  tested migration, or a deprecation that keeps the old form working. A
  change that can alter detection scores must pass the reference-scenario
  corpus unchanged. Reasons: [docs/lessons.md](docs/lessons.md).
- Everything the engine writes stays in the app's folder and has a row in
  design.md's "What the engine stores" before it is written: its place, its
  parent, how it goes, its limit. Its tests show that removing the parent
  removes it. A write with no row is a storage leak.
- Composition over code: routine needs compose nodes and parameters; a new
  kind of decision is a new node. Never a special case for one screen or game.
- Hand editing is first-class: the panel and MCP share one edit API and the
  same checks; no operation only the agent can do. Editing must be as easy
  as Klick'r (draw a box to add a condition, see every node's output live).
- Every node implements the node protocol (design, Nodes); built-ins get no
  shortcuts. A node PR needs fixture tests on matching and non-matching
  samples, a replay test, labels in all five UI languages, a general purpose.
- Act only on confident detections; "not found" is unknown, not evidence.
  Probe in `spike/` rather than reason about timing, input or rendering;
  choose thresholds only after scoring both kinds of samples.
- Debug offline from recordings and incident bundles; drive a live game only
  when the user asks.

## Text and language

- Examples in docs, code, tests and commits are invented or generic, never
  from a specific game; fixtures are pages written for the purpose.
- Code, docs, commits and agent-facing text are English.
- **Five languages, always together**: English, Traditional Chinese,
  Simplified Chinese, Japanese and Korean. A commit that changes one changes
  all five:
  - **README**: `README.md` and `README.{zh-TW,zh-CN,ja,ko}.md`. Before
    committing, `grep -c '^## ' README*.md` gives one number for all five. A
    language that lacks the section being changed gets the whole section in
    that commit, not a note for later.
  - **Language files**: every UI string goes through
    `panel/src/i18n/locales/*.json` and the daemon's through
    `src/playlikeme/i18n.py`. A key is added, reworded or removed in all five;
    an English text never stands in for a missing translation.
- **User-facing text is everyday words**, read as an author reads it: no
  jargon, no stiff formal style, nothing guessed stated as fact. Few
  semicolons: two things are two sentences, an aside goes in brackets. A
  tooltip is one short phrase saying what happens, with nothing the author
  can see for themselves. Users see "engine", never "daemon": Engine / 引擎 /
  引擎 / エンジン / 엔진; code, API, design.md and protocol strings keep
  "daemon".
- Commits: Conventional Commits, `type(scope): summary`, lower-case
  imperative; types `init feat fix docs refactor test chore spike`.

## Reusing Klick'r code

Port Klick'r (https://github.com/Nain57/Smart-AutoClicker, GPL-3.0-or-later)
to Python wherever it already solves the problem. Each file with ported code
starts with:

```python
# PlayLikeMe - <what this file does>
# Copyright (C) 2026 whats2000
#
# Adapted from Klick'r (Smart AutoClicker)
#   https://github.com/Nain57/Smart-AutoClicker
#   <upstream path>, commit <full sha>
#   <upstream copyright line, copied exactly, e.g. Copyright (C) 2024 Kevin Buzeau>
# Changes (<yyyy-mm-dd>): <what was changed, e.g. translated from Kotlin to
#   Python; Android types replaced by backend calls>
#
# SPDX-License-Identifier: GPL-3.0-or-later
```

One `Adapted from` block per upstream file, with its own copyright line and
pinned commit; a dated `Changes` line for each later change. Files without
Klick'r code carry only the first two lines and the SPDX line. Keep
[NOTICE.md](NOTICE.md) up to date.

## Development environment

- uv for everything (`uv sync`, `uv run`, committed `uv.lock`); players need
  no Python tooling.
- Displays may be scaled: screen capture and input must be DPI-aware.
- A long-running process keeps the code it loaded: restart it after changing
  code, before testing.
- Whatever creates a temporary folder (a test, a script, an agent's
  workspace copy or recording) deletes it when done, also on Windows where
  a just-closed browser still holds its files. Leftovers once filled the
  disk with 20 GB.

## Panel gates

The front-end lives in `panel/` (pnpm, exact pinned versions). A panel change
passes all four before it is committed:

- `pnpm -C panel test` (Vitest)
- `pnpm -C panel typecheck` (`vue-tsc --noEmit`)
- `pnpm -C panel build` (writes `panel/dist`, which the daemon serves via `--ui-dir`)
- `pnpm -C panel e2e --project=<block>` (Playwright): the e2e of what the
  change touches

**Locally, run only the e2e that concerns the feature being changed. Once
pushed, the pull request runs the whole suite by itself**
(`.github/workflows/panel-e2e.yml`), and it must pass before the merge. A push
that changes only docs (`docs/`, the root's `.md` files, the README's pictures in
`assets/demo/`) since the last pass, or since `main` on a branch that has not
passed yet, skips the tests. The
blocks are listed in `panel/e2e/engines.ts`: `canvas`, `inspector`, `run`,
`composer`, `scenarios`, `checklist` and `shell` (the rest). A new block is
added to the workflow too.

A test that fails only now and then is a weak test or a real bug, never a
reason to retry: find which. An e2e reads where a thing is with `place`
(`panel/e2e/helpers.ts`: on screen and at rest) before it points there, and
waits for a state, never for a set time.
