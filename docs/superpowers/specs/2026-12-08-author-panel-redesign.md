# Author panel redesign

Status: phase 1 (View) built, 2026-12-15; phase 2 (Edit) not started. What was built
lives in design.md: App surfaces, Alerts and Live status (Finding your way in the panel
has the canvas, the panes and the keys); Editing by hand says what
comes of phase 2. design.md wins where they differ.
Scope change, 2026-12-19: milestone 1 gets in-place adjustments only. The full
editor (R1 to R6 and R8 as far as they cover building and wiring by hand) waits
until recording is mature, and is built only if people need it. See "Editing by
hand" in [design.md](../../design.md).
Drafted 2026-12-08. Replaces the panel section of
[2026-12-07-author-panel-mcp.md](2026-12-07-author-panel-mcp.md) §6 as the
design to build. The daemon, store and MCP parts of that spec stand.

## Why

The first panel was a port of board demos: a fixed 700 x 756 monitor with a
state graph, a rule list and a timeline. It met the demos and missed the
SRS. It had no node editor, no second level, no previews on nodes, no
health strip and no RWD. Its parts did not behave the way their looks
promise: the graph could not be dragged, the details could not be resized,
the pointer did not follow its node, and nothing animated.

This design starts from the SRS and from the reference apps' behaviour.

## Sources (the requirements)

| Id | Requirement | SRS |
|---|---|---|
| R1 | ComfyUI-style editor: nodes on a canvas, typed connections, parameters as widgets, every node shows its output | design "The editor" |
| R2 | Two levels: the state graph; inside a state, its events as node wiring frame -> preprocess -> detect -> decide -> act | design "The editor" |
| R3 | Add a node from a searchable menu on the canvas, or by drawing a box on the frame (Match, wired and tested on the spot); reading a number the same way | design "The editor" |
| R4 | Preprocess nodes (crop, grayscale, colour mask, threshold, scale, blur, invert) with image previews | design "The editor" |
| R5 | Changing a widget re-runs the chain on the current frame at once | design "The editor" |
| R6 | Live view: the latest output on every node, the fired path lit, while running or replaying | design "The editor" |
| R7 | Test any node, event or state on the live frame or a recording frame | design "Tools, not AI" |
| R8 | Reorder, disable, delete nodes, events and states; undo through version history | design "The editor" |
| R9 | Pattern nodes are single nodes with widgets, expandable to their wiring | design "The editor" |
| R10 | Tools: Capture, Cut, Test, Suggest threshold (margin shown, warn when thin), Verify | design "Tools, not AI" |
| R11 | One write path: every edit is a draft version marked User or Agent; each side sees the other's edits live | design "One write path" |
| R12 | One status per scenario, always with its reason (Running, Waiting with target and limit, Suspended, Queued, Paused by whom, Needs you, Stopped/Failed with incident) | design "Live status" |
| R13 | Scenario detail: graph with the current node lit and the last transitions trailing; latest frame with the deciding boxes and scores against the bar; next expected state and its timeout; live event log | design "Views" |
| R14 | Health strip, always visible: daemon connection, last-frame age per target, daemon version, graph version | design "Views" |
| R15 | Pushed updates; on disconnect the whole panel greys out with the last update time | design "Staying honest" |
| R16 | Frame age past a threshold becomes an alert; score drift as a small trend per detector; disk vs daemon version mismatch as a banner | design "Staying honest" |
| R17 | Stuck: lane red, reason in one sentence, incident, Debug with agent | vision "When a scenario gets stuck" |
| R18 | Versions: compare, roll back, pin; run record per version | design "Version history" |
| R19 | Handoffs carry complete context; one-click prompt only on an error view | panel spec "Notifying the agent" |
| R20 | RWD from 400 px to full width; light and dark; UI strings through translation files | panel spec §6, CLAUDE.md |
| R21 | Minimal text, VS Code density, explanations on hover, clicks by frequency | CLAUDE.md "Panel UI" |

## References and the behaviour they promise

### ComfyUI (the canvas)

- Canvas: dotted grid; wheel zooms at the pointer; drag empty space (or
  Space + drag) pans; zoom limits; `.` fits the selection or everything.
- Selection: click selects; Ctrl/Shift + click adds; Ctrl + drag on empty
  space draws a selection box; Ctrl+A selects all; Esc clears.
- Nodes: drag the title to move (the whole selection moves); drag the
  bottom-right corner to resize; the dot left of the title collapses the
  node to its title bar; title bar colour per category; a badge for state
  (running, error, bypassed, pinned).
- Execution: the running node gets an outline and a progress line; executed
  nodes show their output preview under their widgets; an error outlines
  the node red with the message.
- Slots and links: coloured by type; drag from an output to an input links
  them; dropping a link on empty space opens the search filtered to
  compatible nodes; hovering a link shows its type; a midpoint dot on each
  link opens its menu.
- Add: double-click empty space opens a fuzzy node search; right-click
  opens the context menu (add node by category, add group).
- Node menu (right-click, and a floating toolbox over a selection): mode
  (always, bypass, mute), colour, pin, collapse, clone, delete, properties.
- Groups: a titled, coloured frame; dragging the title moves its nodes.
- Subgraphs: a node that holds a graph; entering it shows a breadcrumb.
- Undo/redo (Ctrl+Z, Ctrl+Y), copy/paste, Delete.
- Canvas controls in a corner: zoom out, zoom %, zoom in, fit, minimap.

### VS Code (the chrome)

- Split panes: a sash between panes; drag to resize, double-click to
  restore, the size is remembered; a pane can be maximised and restored.
- Status bar at the bottom: short words and icons; hover explains.
- Tooltips carry explanations and shortcuts; icons carry actions.
- Panels open and close with a short slide; focus moves with them.

## Layout

```
+---------------------------------------------------------------+
| ● daily ▾  Running · shop → click item 1        v1 ▾  ▶ ⏸ ■ ⟲ 💬 |  title bar
+---------------------------------------------------------------+
| daily › shop                                    [ - 100% + ⤢ ] |  breadcrumb + canvas controls
|                                                               |
|            canvas (level 1 states, or level 2 wiring)         |
|                                                               |
+==================== sash (drag, double-click) ================+
| inspector: what is selected (frame + boxes, widgets, test,    |  bottom when narrow,
| incident, versions)                                           |  right when >= 1000 px
+---------------------------------------------------------------+
| ⏵ timeline ───────────●────────── 1:23  ⓘ log                  |
+---------------------------------------------------------------+
| ● connected · frame 0.3s · daemon 0.1.0 · v1                  |  health strip
+---------------------------------------------------------------+
```

- **Title bar**: scenario switcher, the status sentence with its reason
  (R12), the version chip (pending drafts inside, R18), run controls, agent.
- **Canvas** fills the rest. Level 1 shows the state graph; a state's ⤵
  enters level 2 and the breadcrumb shows `scenario › state`; Backspace or
  the breadcrumb goes back.
- **Inspector** shows the selection. It docks at the bottom below 1000 px
  and on the right from 1000 px; a sash resizes it; it can be closed (the
  canvas takes the space) and maximised.
- **Timeline** scrubs the run (live or replay); the event log opens above it.
- **Health strip** is always visible (R14); on disconnect the whole panel
  greys out and the strip shows the last update time (R15).

### Review corrections (the five questions in CLAUDE.md)

- Title bar at 750 px and below: the status is an icon and two or three
  words; the full reason is in its tooltip. Nothing wraps.
- Level 1 draws one wire per pair of states, with a count; its tooltip
  lists the events. No bundles of parallel wires.
- The most frequent task is "why did this step decide that": scrubbing the
  timeline to a step makes the inspector show that step's deciding rule and
  its evidence boxes, with no further click.
- Level 2 is entered by the ⤵ on a state node's title (one click, as
  ComfyUI enters a subgraph), Enter on a selected state, or 進入 in the
  inspector header. Double-click on a node does not enter: it would make
  every single click wait to tell the two apart, and litegraph reserves it
  for renaming, which the editing phase needs. Double-click on empty canvas
  fits the view.
- At level 2 only the nodes evaluated at the current step show a large
  preview; the others show one line (score or verdict) and expand on click.
- The health strip at rest is a dot and the last-frame age; versions are in
  its tooltip; the whole strip shows only on a mismatch or a disconnect.
- The event log is folded by default; a count beside the timeline lights
  on warnings and errors.
- Minimap and Reset layout sit under ⋯ in the canvas controls.
- The `Any time` group folds to its title when none of its events fired at
  the current step and unfolds when one does.

There is no pointer from the inspector to a node. The inspector's header
names the selection and the selected node carries the selection ring, the
way a properties panel works in both reference apps.

## Level 1: the state graph

- Each state is a node. Title: state name and dwell time. Body: the last
  frame seen in that state (the preview). Footer: dwell share. Badge:
  incident (red), recovered (green). The badge (a ❗, at least 24 x 24 px,
  lit under the pointer) is a button of its own that takes the timeline to the
  step of the state's newest incident (its tip says so); the rest of the node
  stays a plain node. There is no view of an incident of its own: the inspector
  shows that step, and its alert opens the incident's details (see Inspector).
- Each event that changes state is an output slot on its state node,
  wired to the target state; a wire's tooltip names the event and how often
  it fired. Events that keep the state are listed in the node, not wired.
- Global events and unknown-screen recovery sit in a group, `Any time`.
- The current state is lit, and the last few transitions trail behind it
  (fading wires).
- Auto layout on first open; any node the author moves keeps its place
  (stored per scenario in the panel's local settings, not in the
  scenario). Fit and Reset layout are in the canvas controls.

## Level 2: a state's events as wiring

- One group per event, stacked in priority order; the group title shows the
  priority number, the event id, and its verdict at the current step
  (fired, blocked at condition i, not reached, cooling, disabled).
  Dragging a group above another reorders priority (a draft edit, R8, R11).
- Inside a group, left to right: `Frame` -> preprocess nodes -> detector
  nodes (match, find all, read glyphs) -> condition nodes (compare, counter,
  flag) -> `Decide` -> action nodes (click, wheel, drag, key) -> `Expect`
  (the next state and its timeout).
- Every node shows its output for the current step (R1, R6): preprocess,
  the processed crop; detectors, the crop with the box, the score against
  the bar and the margin; readers, the value; conditions, the verdict chip;
  actions, where they will click. A node not evaluated this step shows its
  last output, dimmed, with its age.
- Widgets are the node's params (template and variant, region, bar,
  colour range...). Changing one marks the node as a draft, re-runs the
  chain on the current frame (R5) and shows the new output beside the old.
- Pattern nodes are single nodes with an expand toggle (R9).
- Bypass (disable) and delete follow ComfyUI's node menu (R8).
- Add a node from the canvas menu (right-click on empty space, then search,
  R3) or by drawing a box on the frame in the inspector (R3). Double-click on
  empty space fits the view (see Review corrections).

## Inspector

The selection decides what it shows:

| Selection | Shows |
|---|---|
| A state (level 1) | Latest frame in that state with the deciding boxes and scores (R13); next expected state and its timeout; rule verdicts as a compact list |
| A group (level 2) | The event: its verdict sentence, conditions and actions, Test event |
| A node | Its widgets, its large preview, Test node, Suggest threshold with the margin on samples (R10) |
| Nothing | The run: status with reason, counters and flags (memory), recent incidents |

The frame viewer inside the inspector zooms with the wheel and pans by
dragging, like the canvas, and draws new boxes in mark mode.

The inspector follows the timeline (board ticket plm2-inspector-step). A state's
header names the state and the step it shows with its time since the start
(`#2 · 0.1s since start`); how long the run stayed there is its tip. The rules
are listed under a label for each lane (Any time, then the state); a rule that
fired says where it led (`fired → result`); a rule with several conditions says
whether all must hold or any one does. A step with an incident shows an alert
above the rules, and the alert's room is taken off what the frame may have, so
the rules keep theirs. The header's line beside the step keeps its time whole at
its end (`unknown screen · 0.6s`): the state word before it gives way first, to a
short word in a narrow header (400 px or less) and then cut; the whole line is its
tip.

### Incident details (board ticket plm2-incident-flyout)

An incident has no inspector view of its own. The ❗ on a state and a row of the
inspector's incident list take the timeline to the incident's step (nothing is
selected, so the inspector shows that step: its alert, frame and rules). The
alert's left part (`‹ ⚠ <reason>`) is one toggle for the incident's details
(hover lightens it, its tip is "Incident details" with the daemon's English
sentence under it where the reason is in panel words, `aria-expanded`, Enter or
Space; the chevron turns to `›` while they are out). Debug with agent (R17, R19)
stays a button of its own at the alert's right end. Only a step with an incident has the
toggle.

The details slide out as a flyout, 280 px wide, to the inspector's open side:
attached (same top and height) over the canvas while the canvas keeps 120 px next
to it, and the inspector does not move. Where it does not (a narrow window, the
bottom dock, a maximised inspector) it covers the inspector from the docked
edge, below the frame viewer, which stays in view. Its content, top down:

- the header `⚠ Incident #<seq> · <kind in panel words>` and ✕;
- the key screens: the last step the run recognised before the incident, the
  incident's own step (picked when it opens), and the first step after it (a
  later step the run did not recognise reads "still stuck"; with none, a line says
  nothing was recorded after it; the run's stop marker is no step). A row shows
  its frame as a thumbnail; picking one shows that frame in the inspector's
  viewer with the note "Viewing #<seq> (before / incident / after)", with no rule
  boxes and the timeline where it was. ↑ and ↓ move between the rows;
- the plain fields in panel words: kind, expected screen, status, time since the
  start, scenario version (a dash where the daemon did not say);
- the decisions before the pause: the last six steps and the rule each fired (a
  run that clicks nothing names the rule the trace says it would have fired).

The incident's own fields are asked from the daemon when it first opens (the word
Loading while it waits, the reason when it cannot be read), the thumbnails only
once it has been opened. It belongs to the step shown and shuts on: ✕, Esc (ahead
of the selection and the inspector; the focus goes back to the toggle), the toggle
again, any move of the timeline (drag, keys, a click), another selection, and a
closed inspector. Closing gives the viewer the step's own frame back. It slides
both ways in 180 ms (instant with reduced motion) and stays mounted.

## Expectations checklist (built, or stated why not)

Each line is walked by a test titled with its words: `panel/e2e/checklist.spec.ts` (the lines),
`checklist-motion.spec.ts` (the motion line) and `checklist-parity.spec.ts` (the approved board's
rows). One more test there walks drag, zoom, sash, collapse, enter and leave, scrub and disconnect
at 750 px. Every one fails on a console error or a sideways scroll.

Canvas
- wheel zoom at the pointer; pan by dragging empty space or Space + drag; `.` fits. Built; `.` fits
  the selection when there is one, everything otherwise.
- level 2 goes along with the run: each step brings the group that decided into view, and that group
  stays put on screen, whatever opens or folds round it, until another one decides. Moving the
  view or something on it stops that (the words stay live, no group or preview opens or folds by
  itself) until Keep following is pressed or the state is entered again. Selecting does not stop it.
- zoom controls with the current percentage; fit; minimap toggle. Built; the minimap is under ⋯.
- click selects; Ctrl/Shift + click adds; Ctrl + drag box-selects; Esc clears. Built.
- drag a node by its title to move the selection; wires follow; positions are kept. Built, on both
  levels; positions are kept per scenario and level.
- collapse a node to its title; resize a node from its corner. Built as the approved board has it:
  a group folds to its title by its title arrow, on level 1 and level 2, and its wires end on the
  title bar; a level-2 node opens and closes its preview. Resize from the corner is built.
- hover a node: name and dwell; hover a wire: event and count. Built.
- ⤵, Enter or the inspector's 進入 enters a state; a click acts at once; a drag is never a click;
  breadcrumb and Backspace go back; the view of each level is kept. Built.
- right-click: node menu or canvas menu; keyboard Delete, Ctrl+Z, Ctrl+Y (editing phase). The menus
  are built with their editing items locked; Delete, Ctrl+Z and Ctrl+Y say this version only views.
  Editing is phase 2.

Inspector and split
- the sash resizes; double-click restores; the size is kept; arrow keys move a focused sash. Built.
- docks bottom below 1000 px, right from 1000 px; close and maximise. Built.
- header icons are the same size and aligned on one baseline; every icon has a tooltip. Built.
- frame viewer: wheel zoom, drag pan, fit; boxes stay aligned with the image at any zoom. Built; a
  cleared step shows its frame faint and cannot zoom.

Timeline and log
- drag and click scrub; arrow keys step; hover shows the time and state under the pointer. Built.
- the event log opens above the timeline and follows the run unless scrolled. Built, with a filter
  and a virtual list.

Live and honest
- status sentence always has its reason; Waiting shows target, elapsed and limit. Built.
- the health strip is always visible; a disconnect greys the panel with the last update time.
  Built; the strip shows one last-frame age, for the run the daemon hosts (see below).
- a stuck run turns the status red with its reason and offers Debug with agent. Built; Debug with
  agent sits in the step's alert, beside the incident's toggle.

Motion (the approved demo's: 180 ms with the `--ease` curve `cubic-bezier(.2,.7,.3,1)`; a level
enter or leave is one 300 ms camera move; tooltips fade in 120 ms ease-out; none with reduced motion)
- inspector open, close, dock change; the incident flyout slides out and back; group and node collapse; level enter and leave (zoom into the
  state node, then cross-fade); selection ring; the fired path lighting; status changes. Built at
  the approved board's lengths: 180 ms for the inspector, the incident flyout, node collapse and status; a group fold is
  the board's two-step fold, one 240 ms move; the fired path lights over 270 ms; the selection ring
  is instant, as on the board.

Not built in phase 1, each for want of data the daemon does not serve yet:
- R16 score drift as a small trend per detector: no per-detector score history is served.
- R14 last-frame age per target: one hosted run is shown, so one age.
- Level-2 preprocess image previews (R4): no per-node outputs are served (see the first row below).

## What the backend still needs

| Need | For | Today |
|---|---|---|
| Per-node outputs per step (processed crops, boxes, values) | R1, R6 | Step records carry condition results with region and score, not preprocess images |
| Run a node or an event on a frame with changed params | R5, R7 | `POST /api/scenarios/{id}/test` and `/identify`, and MCP `test_node`, `identify_frame`: one condition at a time; a whole event or state still to come |
| Edit operations as drafts (set param, add or remove node, reorder events, bypass) | R8, R11 | Drafts exist as whole-YAML proposals |
| Cut, Suggest threshold endpoints | R3, R10 | Cut done (`POST /api/scenarios/{id}/cut`, MCP `cut_template`, writes nothing: a draft makes it live); Suggest threshold still to come |
| Health: last frame age, daemon version, disk vs running version | R14, R16 | Partly in status |
| Event log stream | R13 | Steps over /ws; no log lines |

## Phases

1. **View**: both canvas levels, live view on existing step data, inspector,
   timeline, health strip, every interaction in the checklist that does not
   edit. Built on the real daemon and a real scenario, not on sample data.
2. **Edit**: draft edit operations, widgets that write, Test, Cut, Suggest
   threshold, add node by search and by box. Needs the backend rows above.

## Verification

- At 400, 600, 750, 1000 and 1200 px, light and dark, on a real scenario
  and a replayed recording.
- A scripted check walks the expectations checklist (drag, zoom, sash,
  collapse, enter and leave a level, scrub, disconnect) and fails on any
  miss, any sideways scroll and any console error.
- Simulated users who have not seen the design do tasks without hints.
