# Working rules for this project

These rules are for developing the PlayLikeMe platform. PlayLikeMe has three
audiences: platform developers (this file), scenario authors (who also clone
the repo, but whose agent works in the authoring workspace with its own
instructions) and players (who only use the released app). Before adding a
feature, name which of them it is for; see "Who it is for" in
[docs/design.md](docs/design.md).

## The SRS is the target

[docs/vision.md](docs/vision.md), [docs/design.md](docs/design.md) and the
specs in `docs/superpowers/specs/` are the requirements. A demo on the review
board shows a proposed look; it never narrows them. Before building or
porting a screen, list the SRS lines it implements and check the result
against those first, the demo second. Where a demo leaves out or contradicts
the SRS, the SRS wins: the gap goes back to the board as a demo built to the
SRS, never into the code as a silent simplification.

Everything serves the goal in vision.md. What the owner says is of two
kinds: method suggestions, which are input, not a spec; and UI/UX feedback,
which names a real problem to fix while the fix is yours to design. When you
see a way that serves the goal better, propose it with the reason instead of
following a suggestion as written.

## Panel UI: minimal first

Text that a model reads easily tires a person. Design for how people scan.
VS Code's own chrome is the reference: icons in toolbars, short words in the
status bar, explanations and shortcuts only in hover tooltips.

- Labels say only what a thing is. How-to, consequences and shortcuts go in
  a tooltip that also shows on keyboard focus. Inline text is kept only for
  state the user must see without hovering (an error, a result).
- Words are allowed, not banned: drop one only where the icon or legend is
  unmistakable, otherwise use one or two key words.
- Icon-only for frequent, view-only or reversible actions; icon plus the
  fewest words for actions that change what runs, styled apart from view
  buttons. No confirm dialog: a toast with undo.
- Budget clicks by frequency. A frequent task is one click on the thing
  itself, never "open, then press an action". A rare task stays hidden,
  one step away, not shown at rest.
- Before showing a screen, audit every inline word: keep it with a reason,
  turn it into an icon, move it to hover, or drop it.
- After designing any screen, list what a user will expect it to do, from
  the reference app (ComfyUI for the canvas, VS Code for the chrome) and
  from how its parts look: what can be dragged, resized, zoomed, reordered,
  what follows what (a pointer tied to the item it belongs to), what
  animates on open, close and change, and what each key does. Build every
  expectation or record why not. A screen that only looks right is not done.
- Every change on screen is animated; a jump cut feels broken. Each
  animation starts where the user expects the thing to come from (the
  element they acted on, or where it lives) and ends where it will stay:
  a dot that is selected grows into its node in place, a panel slides out
  of the edge it docks to, a detail unfolds from the row that was clicked,
  and closing plays it in reverse. Motion from an unexpected origin is
  worse than none. 120-200 ms ease-out; none under reduced motion.
- Look at the UI before designing its motion. Only when the markup alone
  tells you the layout and what triggers the change may you skip the
  screenshot; otherwise take one of the start and end states first, find
  the element the user acts on, and design the motion between them.
- Before a screen reaches the owner, someone who did not build it hunts for
  bugs in it: every control crossed with every state (collapsed, selected,
  each level, each dock, each width, zoom, live updates, offline, reload,
  interrupted animations, keyboard only), driven with real input and
  screenshotted before, during and after. The builder's own checks only
  cover what the builder thought of.
- Then review the screen with these questions and fix every answer:
  - Does every interaction behave as the user expects, with sensible
    motion, and can the user adjust the layout (resize, collapse, move)?
  - Where is the screen unreasonable: misaligned, pointing at the wrong
    thing, sized or placed against its use?
  - Is anything used often but reached through too many clicks?
  - Does anything show more information than the moment needs?
  - Is anything rarely used but shown at rest instead of folded away?

## Stay backward compatible

Scenarios, `.plm` packages, the MCP tools, the backend interface and the
authoring workspace files are public contracts (see Compatibility in the
design). Any change to them comes with a schema version bump and a tested
migration, or a deprecation that keeps the old form working. A change that
can alter detection scores must pass the reference-scenario corpus
unchanged.

The reasoning behind these rules is in [docs/lessons.md](docs/lessons.md).

## Keep examples generic

Docs, code, tests and commit messages use invented or generic examples.
Never use screens, names, terms or measurements taken from a specific game.
Test fixtures are pages written for the purpose.

## Language

Code, docs, commits and agent-facing text are in English. The App UI supports
English, Traditional Chinese, Simplified Chinese and Japanese: every UI string
goes through the translation files, never hard-coded, and a new string is
added in all four languages at once.

The README is the one document in four languages (`README.md`,
`README.zh-TW.md`, `README.zh-CN.md`, `README.ja.md`). Any change to one is
made to all four in the same commit.

## Commits

Conventional Commits: `type(scope): summary`, lower-case imperative summary.
Types: `init`, `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `spike`.
Scope is optional, e.g. `docs(design): add the scheduler`.

## Composition over code

Routine needs are met by composing nodes and setting parameters. A
genuinely new kind of decision is met by a new node, which authors may write
and which, if well designed, is accepted as a core node. What is never
accepted is a special case for one screen or one game, or code that
re-implements what existing nodes already do.

## Hand editing is first-class

The agent is the core of authoring, but every authoring operation must also
work by hand in the panel's node editor, which must be as easy to pick up
as Klick'r: draw a box on the frame to add a condition, and see every node's
output, preprocessing included, live. The panel and MCP share one edit API and the same deterministic
tools; never add an operation only the agent can perform, or a panel
feature that bypasses the checks the agent's edits go through.

## Nodes follow the protocol

Every condition, action and primitive, built-in or contributed, implements
the node protocol in the design (Nodes). Built-in nodes get no shortcuts the
protocol does not offer authors. A node pull request is accepted only with
fixture tests on both matching and non-matching samples, a replay test,
labels in all four UI languages, and a general purpose rather than one
game's.

## Reusing Klick'r code

Reuse Klick'r (https://github.com/Nain57/Smart-AutoClicker, GPL-3.0-or-later)
wherever it already solves the problem: its domain model, scenario
processor, condition verifier, processing state, debug recorders and
detector are proven. Port them to Python rather than reinventing them.

Every file containing ported or adapted Klick'r code starts with this
header, filled in per source file:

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

- One `Adapted from` block per upstream file used; copy each file's own
  copyright line, since the years differ.
- Pin the exact upstream commit, so the source can be found again.
- When a ported file is changed again, add a dated line to `Changes`.
- Files with no Klick'r code carry only the first two lines and the SPDX
  line.
- Keep [NOTICE.md](NOTICE.md) up to date.

## Act only on confident detections

Input positions are derived from detections, so an action is never more
reliable than the detection behind it. Confirm what is on screen before
acting, and treat "not found" as unknown rather than as evidence.

## Observe before deciding

Prefer a quick probe in `spike/` over reasoning about timing, input or
rendering. A threshold is chosen only after scoring both matching and
non-matching samples.

## Debug offline

Diagnose from recordings and incident bundles. Drive a live game only when
the user asks for it.

## Development environment

- uv is the tool for developing scenarios and the platform: `uv sync`,
  `uv run`, and a committed `uv.lock` that pins the versions everything was
  tested against. Players use the packaged app and need no Python tooling.
- Displays may be scaled: anything that captures the screen or sends input
  must be DPI-aware.
- A long-running process keeps the code it loaded at start. Restart it after
  changing code, before testing.
