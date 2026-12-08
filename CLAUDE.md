# Working rules for this project

For platform developers. PlayLikeMe also serves scenario authors (their agent
works in the authoring workspace with its own instructions) and players (the
released app only). Before adding a feature, name which of them it is for
("Who it is for" in [docs/design.md](docs/design.md)).

## Requirements

[docs/vision.md](docs/vision.md), [docs/design.md](docs/design.md) and
`docs/superpowers/specs/` are the requirements; everything serves the goal in
vision.md. Check a screen against the SRS lines it implements; where a demo
leaves out or contradicts the SRS, the gap goes back to the board as a demo
built to the SRS, never into code as a silent simplification. The owner's
method suggestions are input, not spec; their UI/UX feedback names a real
problem whose fix is yours to design. Propose a better way, with the reason,
instead of following a suggestion as written.

## Demo first, then port

- Every change to how the panel looks or is operated, the owner's requests
  included, is first a working demo on the review board, one ticket per
  function, and reaches the panel only after approval.
- The demo is the reference: a new demo builds on the approved demos before
  it, the live page is built from the demos, and where live differs, QA fails
  and live is fixed.
- A demo shows its function completely, including every effect on what
  exists (each control, key, state or motion it touches or alters), listed
  in the ticket. Only what it does not touch may be simplified.
- A screen built without demos leaves the owner nothing to judge it by: it
  gets its demos, function by function, before anything else on it changes.

## Panel UI

Reference apps: ComfyUI for the canvas, VS Code for the chrome.

- Minimal first: labels say what a thing is; how-to, consequences and
  shortcuts go in tooltips (also on focus). Inline text only for state that
  must be seen (errors, results). Audit every inline word before showing.
- Icon only for frequent, view-only or reversible actions; icon plus fewest
  words, styled apart, for actions that change what runs. No confirm dialogs:
  a toast with undo.
- A frequent task is one click on the thing itself; a rare one is folded one
  step away.
- List what a user expects each screen to do (drag, resize, zoom, reorder,
  what follows what, keys, motion) and build each or record why not.
- Every change animates, 120-200 ms ease-out, none under reduced motion,
  starting where the user expects (the element acted on, or the edge a panel
  docks to) and reversing on close. Wrong-origin motion is worse than none.
  Look at a screenshot of the start and end states before designing motion,
  unless the markup alone settles the layout and trigger.
- Before the owner sees a screen, someone who did not build it hunts bugs:
  every control against every state (selection, level, dock, width, zoom,
  live, offline, reload, interrupted animation, keyboard only), with real
  input and screenshots. Then answer and fix: does every interaction behave
  as expected and can the layout be adjusted; what is misaligned or
  misplaced; what frequent thing takes too many clicks; what shows more than
  the moment needs; what rare thing is not folded away?

## Contracts and code

- Scenarios, `.plm` packages, MCP tools, the backend interface and workspace
  files are public contracts: change them only with a schema bump and a
  tested migration, or a deprecation that keeps the old form working. A
  change that can alter detection scores must pass the reference-scenario
  corpus unchanged. Reasons: [docs/lessons.md](docs/lessons.md).
- Composition over code: routine needs compose nodes and parameters; a new
  kind of decision is a new node. Never a special case for one screen or game.
- Hand editing is first-class: the panel and MCP share one edit API and the
  same checks; no operation only the agent can do. Editing must be as easy
  as Klick'r (draw a box to add a condition, see every node's output live).
- Every node implements the node protocol (design, Nodes); built-ins get no
  shortcuts. A node PR needs fixture tests on matching and non-matching
  samples, a replay test, labels in all four UI languages, a general purpose.
- Act only on confident detections; "not found" is unknown, not evidence.
  Probe in `spike/` rather than reason about timing, input or rendering;
  choose thresholds only after scoring both kinds of samples.
- Debug offline from recordings and incident bundles; drive a live game only
  when the user asks.

## Text and language

- Examples in docs, code, tests and commits are invented or generic, never
  from a specific game; fixtures are pages written for the purpose.
- Code, docs, commits and agent-facing text are English. Every UI string goes
  through the translation files and is added in English, Traditional
  Chinese, Simplified Chinese and Japanese at once. The README exists in the
  same four languages; change all four in one commit.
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
