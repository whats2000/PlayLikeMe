# PlayLikeMe design

Goals, non-goals, success criteria and milestones are in
[vision.md](vision.md); this document describes how.

## Goal

PlayLikeMe puts a decision process under people's control (see the vision).
It is for repeated work where someone looks, decides and produces a
structured result. A **source** gives it what to see, a **state graph**
decides, and an **action** carries the decision out or returns the result. A
deterministic Runner executes the graph.

The agent (for example Claude Code) drafts the graph from the author's intent
and, where there is one, a recording of them doing the work. It **guesses the
author's decision logic**; the author confirms or corrects those guesses in a
visual panel, and can adjust the scenario in place there, as directly as in
Klick'r (see Editing by hand). The finished scenario can be shared, and a
player who never touches any of this imports it and runs it. When the Runner
meets a screen it does not expect, it stops and reports, and the agent helps
fix the graph; with live correction on, AI may handle it at once, within the
author's limits.

Fits, in the order it is built:

- UI- and menu-driven game loops (dailies, collecting, idle and grinding
  loops), first, because they exercise the engine hardest;
- business processes in software that can only be driven through its screen
  (reading values out of a system, entering rows of data into a form);
- watching: seeing something happen and telling the right person or system
  (a warning light on a machine, then a message to whoever is responsible).

Does not fit: work that needs a reaction faster than the graph's own steps
(real-time action, 3D camera control, reflex-based combat), until control
nodes exist; a safety system; and software whose API or page structure can be
read directly, where a tool that reads it is more robust (a selector node is
a possible later addition).

The same scenario serves two kinds of run. A person or a schedule runs it to
do the work; an agent or another program runs it as a function, passing
inputs and getting outputs (see Inputs, outputs and data tables, and Agent
runs). Either way the graph decides: a run calls AI only where the author
placed an AI node (see Conditions beyond one image), so its cost and its
variance are confined to those nodes and everything else behaves the same
every time. The one exception is live correction, and only when an author
turned it on.

## Who it is for

Three kinds of people use PlayLikeMe, and every feature is designed for a
named one of them. When their needs conflict, the player's safety wins, then
the author's control, then the platform developer's convenience.

Outside games the same split reads as **deploy** and **develop**: a player is
whoever runs a finished scenario as it was deployed, and an author is whoever
develops it. **Running an AI node is deploy; revising the process is
develop.** An AI node is part of the graph: it returns a checked value and
changes nothing in the scenario. Watching how the nodes do and correcting
them, or changing the flow, is developing, whether a person or AI does it.
One thing is left to players: small adjustments by hand that fit a scenario
to their own screen (see What a player may adjust). The full set of tools is
in author mode. The released app is itself a clone of the repo (see
Distribution), so it can be switched to author mode too, on one condition: a
coding agent works with the clone as its working folder (see Author setup).
That is what developing means here, whatever the tool: VS Code with an agent
is the most common way, and an agent in a terminal or another IDE is as good.

| | Players | Scenario authors | Platform developers |
|---|---|---|---|
| Goal | Run a scenario someone else made | Build, test and share scenarios | Build PlayLikeMe itself |
| Installs | The latest release of the app | A clone of the repo (their own with uv, or the released app's) and their own coding agent, most often in VS Code | A clone of the repo and uv |
| Sees | The app in player mode: scenarios, a read-only graph preview, Run/Stop, plain status, parameters, alerts in plain words | The web UI in author mode, most often in VS Code's built-in browser: graphs, detectors, scores, hypotheses, incidents, versions, all editable by hand; their agent's chat beside it | Code, tests, fixtures, design docs |
| Works with the agent | No | Yes: any coding agent, through MCP and the authoring skill | Yes, through the repo's AGENTS.md (CLAUDE.md imports it) |
| When something breaks | The scenario pauses safely, says what happened in plain words, and offers "send a report to the author" | Gets the incident bundle and fixes the scenario | Gets bug reports about the engine |
| Docs | User guide | Authoring guide | Design docs, AGENTS.md, [contributing guide](../CONTRIBUTING.md) |

Consequences that run through the rest of this document:

- **Safe by default for players.** Imported scenarios start untrusted
  (see Importing); irreversible actions need the player's explicit consent;
  nothing a player does can make a scenario less safe than its author made it.
- **No jargon in player mode.** Players can preview the graph before
  running it, with each state labelled in plain words, but never see
  thresholds or scores as numbers (adjusting one, they see "stricter" and
  "looser"). Every alert has a plain-language sentence written for them.
- **Authors carry the responsibility for evidence.** Export requires
  confirmed hypotheses and a passing verification set, because the player
  cannot judge them.
- **The agent works for authors and developers, never silently for
  players.** A player's run calls AI only at an AI node its author placed,
  and only after the player agreed to it (see Importing). Live correction
  changes the graph, so only an author can turn it on; someone who wants it
  for a scenario they imported switches to author mode. A player gets what it
  learned as a new version of the scenario. An agent may start runs of a
  scenario only within the permissions its author set (see Agent runs).
- **One workspace, rules on demand.** Authors and platform developers are
  in practice one person, in one clone. The repo's AGENTS.md (which its
  CLAUDE.md imports, for Claude Code) holds the platform rules and is always
  loaded; the authoring rules are a skill, read when a scenario is built or
  changed (see Author setup).
- **Backward compatible by default.** Scenarios, packages and the MCP tool
  surface outlive any one release (see Compatibility).

### Player flow

1. Download the latest PlayLikeMe release and install it.
2. Import a scenario file (drag it into the app). The requirements check runs.
3. Preview the graph: every state and step in plain words, which actions are
   irreversible, and the parameters to fill in.
4. Run. The Observe and Safe stages of Importing happen here the first time,
   each a single click.

The first time, the app opens the game in PlayLikeMe's own browser window,
and the player signs in to the game there once (see Signing in).

Nothing else is needed: no Python, no agent, no PlayLikeMe account.

### Author setup

1. Clone the repo, run `uv sync`, and build the panel once:
   `pnpm -C panel install && pnpm -C panel build`.
2. `uv run playlikeme serve` starts the daemon and prints the panel URL, on a
   line of its own and after any notes from the start, then the MCP address
   and where the token and the log are (in the icon's violet; plain when
   redirected). Run from a clone, it serves the panel built in `panel/dist`, reads the
   clone's `scenarios/` (made when missing) and keeps its own state in the
   clone's `workspace/` (in `.gitignore`); `--ui-dir` names another panel
   build. Where everything goes: What the engine stores.
3. Open the clone as their coding agent's working folder, and open the panel
   URL beside it. Most often that is VS Code, with the panel in its built-in
   browser and the agent's chat docked next to it; that is the host the panel
   is built and checked for. An agent in a terminal, with the panel in a
   browser window, works too.

The released app already holds a clone with the panel built and a runtime
beside it: start it, switch to author mode, and go on from step 3. All that
follows about a clone holds for that one too.

The clone is the only workspace: the scenarios are in its `scenarios/`, each
with its own runs and incidents (see Where scenarios live), and what is not
about any one scenario (the token, `workspace.json`, the agent's inbox, the
log) is in its `workspace/`; so an agent confined to the clone reads all of
it. Whoever works there may change the platform and a scenario in one
session. What a clone gives the agents:

| File | Committed | Read by | For |
|---|---|---|---|
| `AGENTS.md` | yes | Codex, VS Code, Cursor; Claude Code through `CLAUDE.md` | The platform rules, and one line sending scenario work to the authoring skill |
| `CLAUDE.md` | yes | Claude Code | `@AGENTS.md`: Claude Code reads `AGENTS.md` on its own only when there is no `CLAUDE.md` |
| `.agents/skills/plm-authoring/SKILL.md` | yes | Codex, Gemini, VS Code | The authoring rules: act only on confident detections, a hypothesis needs confirmation, thresholds only from both kinds of marks, change through drafts, never drive the game to debug, a scenario's repository is named `plm-<scenario>` |
| `.claude/skills/plm-authoring/SKILL.md` | yes | Claude Code | The same skill's name and description, sending it to the file above (Claude Code reads only `.claude/skills/`); a test keeps the two alike |
| `.agents/skills/plm-inbox/SKILL.md` | yes | Codex (`$plm-inbox`, or by naming it), Gemini, VS Code | The inbox procedure (The agent's inbox): read what waits, deal with each item, say in the chat what was done; the mailbox only on the author's word (`/plm-inbox watch`, `/plm-inbox stop`) |
| `.claude/skills/plm-inbox/SKILL.md` (a skill: `$ARGUMENTS`), `.gemini/commands/plm-inbox.toml` (`description`, `prompt` with `{{args}}`), `.cursor/commands/plm-inbox.md` (plain Markdown), `.github/prompts/plm-inbox.prompt.md` (`description`, `argument-hint`, `agent`) | yes | Claude Code, Gemini CLI, Cursor, VS Code | `/plm-inbox` in each, naming the file above; a test keeps them alike. VS Code's prompt files run only in its local chat sessions, which its docs say go in February 2027: then VS Code reads the skill above as an agent skill |
| `.mcp.json` | no | Claude Code, VS Code | The daemon's MCP endpoint and token |
| `.codex/config.toml` | no | Codex | The same, `[mcp_servers.playlikeme]` with `http_headers` |
| `.gemini/settings.json` | no | Gemini CLI | The same, `httpUrl` with `headers`; `context.fileName` adds `AGENTS.md` |
| `.cursor/mcp.json` | no | Cursor | The same, `url` with `headers` |

- **The MCP config is written by `serve`, never committed.** Run from a
  clone, it writes the `playlikeme` entry of each file (and Gemini's
  `context.fileName`), keeping whatever else the file holds; a file that
  does not parse is left alone and said in the log. The token is made once
  and kept in the workspace, so the files are written on the first start
  and again only when the port or the token changes. `.gitignore` lists
  them: the token is this machine's secret. Each client still asks before it
  first uses a project's MCP server (or trusts the folder). The released
  app is a clone, so the same holds there.
- **The engine answers this computer only.** `serve` listens on `127.0.0.1`
  (port 47615; `--port` names another). The panel URL it prints carries the
  token, which the page exchanges for a cookie; the same token is the MCP
  bearer. Deleting `workspace/token` gives a new one on the next start. A
  second `serve` on the same workspace refuses and names the address already
  running. The author's own git must be 2.40 or newer.
- **The MCP server's instructions** point every agent that connects to the
  authoring skill, with its three hardest rules in one sentence.
- **Later:** a plugin (Claude Code, Codex, Gemini) bundling the MCP entry and
  the skill, for anyone who builds without a clone.

## Phases

- **Phase 1: browser games.** Games that run in a web page, driven through
  the Chrome DevTools Protocol (CDP). Chrome renders the screenshots and
  receives the input, so the window can sit behind others and the user keeps
  the mouse.
- **Later: native window games.** Desktop game clients. Not built in phase 1,
  but every part of the system talks to games only through the Backend
  interface below, so adding them does not change the Runner, the scheduler
  or the graphs.

The phases say what the engine can drive; the order of work is the vision's
milestones. Native windows are under Later there.

## Core concepts

- **Recording**: frames + input events (mouse and keyboard, timestamped) +
  window geometry and DPI. Plain video is only a fallback: it does not show
  where or when the user clicked.
- **State**: a screen confirmed by **positive detection**, e.g. a template or
  a trained model scores above its bar and beats its look-alikes. A state is never inferred
  from the absence of something.
- **Transition**: an action + the expected next state + a timeout.
- **Hypothesis**: every branch condition is a hypothesis with evidence:
  supporting cases, counterexamples, the alternatives the agent considered,
  and a status (pending / confirmed / contradicted). The Runner does not treat
  an unconfirmed hypothesis as settled logic. The one exception is a live
  correction: within the author's settings it runs before a person confirms
  it, marked not reviewed (see Live correction).
- **Incident**: the evidence bundle the Runner writes when something goes
  wrong: graph position, frames before and after with match scores, the recent
  execution trace, and graph and template versions.

## From recording to graph

1. Segment: split the recording into screen types by frame difference and
   clustering.
2. Anchor: regions that stay stable across occurrences become identifying
   templates.
3. Align actions: crop around each click to record *what* was clicked, not
   just where.
4. Infer transitions: screen A + action X -> screen B.
5. Generalise: loops, variables (slot N) and branch conditions, confirmed by
   asking the author and by targeted extra demonstrations.
6. Verify: replay the recording; every state must be positively identified
   with a clear margin.

Planned: an AI agent may demonstrate as the author does, see
[Who demonstrates](planned/who-demonstrates.md). Until it is built, no MCP tool
sends input to a game.

Planned: in Observe mode the scenario suggests the next action and the author
plays, see [The author plays, the scenario suggests](planned/scenario-suggests.md).

## Alerts

| Signal | Meaning |
|---|---|
| Unknown state | The screen matches no known state -> pause |
| Transition timeout | The action ran but the expected state never appeared -> pause |
| Stuck / loop | The same state repeats N times without progress |
| Score drift | Matches still pass but scores or margins keep falling -> warn, keep running |
| Outcome invariant | The flow finished but the result is wrong |

A paused scenario's lane turns red in the panel, with the reason in one
sentence and a **Debug** button (除錯, with the agent's icon) that hands the
incident bundle to the author's agent. The button only saves typing: it fills
the composer the way the author would have, with the stopped step's whole
frame marked (`@image1`, a normal mark) and one sentence after it saying what
it is. The agent reads the reason itself, through the step the mark points at.

What marks an incident speaks of the step shown. On the incident's own step it
is open: a red ! on its alert and on its node, and, when the run went on later,
a line that leads to the step it went on at. From that step the node carries a
green ✓ instead, which leads back. The node is the last screen recognised before
the incident, or, with none, the first one recognised after it. The timeline
has a line where each incident happened, red, or green when the run went on from
it, and a triangle at each warning; a press on either goes to that step.

A run can go on for days, so the panel never holds all of it. The timeline shows
the newest 15 minutes (5 or 60, picked in the log's filter row and kept), in
clock time; a shorter run is shown whole. A strip over the timeline always shows
the whole run: how much it did per stretch of time (a second at first, more as
the run goes on, whatever length is picked: at most 80 bars, cut at this
computer's midnight, which run together when each comes to stand for more), its warnings and errors, and a box for the
part shown below, once that is not all of the run. The box is as long as the
range wherever it is, and the timeline is exactly that time: where the run stood
still it is grey for as long as that lasted. A press on the strip goes to that
time, a press on a mark to its step. A drag on an empty part draws a new box, as
long as drawn (at least a second, at most 10,000 steps), for this run until a
length is picked again or the strip is pressed twice; a drag on the box takes it
along as it is, the playhead at the same place in it. Nothing is read until it
is let go: then the timeline folds to a thread and opens on the new part. The
pointer says which it is: a cross, a hand on the box, a finger on a mark, which
is then drawn in full and larger. ⏮ goes to the start and ⏭ back to live, and
each is dimmed when already there. Stepping or scrolling the log past either end
brings the stretch next to it. While looking back, the stretch stays put and the
run goes on being counted. With only warnings and errors picked, the log lists
those of the whole run. Counts on the canvas and in the inspector are of the
whole run up to the step shown, whatever part is loaded.

Planned: a run's record is its newest 7 days, see
[A limit on a run's record](planned/run-record-limit.md).

Beside it, **Report** (報告) is a toggle for the incident's report, out only
while asked for. The report is an album: one big picture (the incident's own
when it opens) with a caption, and under it a strip of the whole story that
wraps rather than scrolls - the start (the last screen the run recognised,
green edge), every unrecognised step grouped by what the run tried in a row
(`dismiss_unknown ×4`, `No action ×2`), and the end (the incident, red edge,
and the step after it if one was recorded). A click or ←/→/Home/End changes
the big picture only; the timeline and the inspector stay. A mark on a picture
of the strip (a click, or a box drawn round it) is that step's whole frame, at
the frame's own size. The fields (kind,
expected screen, status, time, scenario version) follow in the same scroll.
The report pulls out next to the inspector, over the canvas: beside it when it
is docked at a side, above it when docked at the bottom, with its own width or
height (a sash on its outer edge, kept with the layout) while the canvas keeps
120 px past it. Otherwise it covers the inspector, at the inspector's size.
Docked at the bottom it is laid out as the inspector is there (below): the
picture on the left, the caption over the scrolled strip and fields beside it.
It closes on ✕, Esc, Report again, any timeline action, another selection or a
closed inspector, and never reopens by itself.

Its header works as the inspector's does: ⋯ and a drag move it to another side
(the two move together, the report stays out), ⤢ or a double-click lays it over
the whole work area, picture on the left, and back. Esc restores it first, then
closes it, and it always opens at its own size.

Docked at the bottom the inspector is wide and short, so from a body 540 px
across every view with a frame (a run's step, a state, an event, a node) is
two columns: the frame at the body's full height, as wide as the picture
there (160 px at least), and beside it, 280 px at least, the alert over the
scrolled fields. The frame's own height sash is gone there, as the
inspector's height sets it. Narrower, or docked at a side, the frame stays on
top with its sash.

The frame of a step shows what the step did to the page, where it did it: a
ring for a click, an arrow from start to end for a drag, a mark with the
direction and notches for the wheel, a keycap in the upper left corner for a
key. A solid mark was sent. A dashed one is what an Observe run suggests. For a
run logged before inputs were recorded the place is worked out from the rule
that fired, and its tooltip says so; where that rule does not hold the place
(it was read when the screen opened), the frame says that it acted and that no
place was recorded. Coming to a step, each mark moves once, in order, the
others faint meanwhile; then all show together. Nothing moves while scrubbing
or while a run that acts is followed. With reduced motion nothing moves by
itself, and a replay lights the marks in turn.

While an Observe run is followed, a suggestion stays on the picture, which goes
on renewing, for as long as its rule rests (its cooldown) on the same screen,
and for 10 seconds at most: shown at its own step only, it would be gone in
under a second, before the author has read it. A new suggestion takes its
place; the same one made again does not move again. It goes when the rule is
looked at again and does not hold, or the screen is left. The rule is not
looked at while it rests, so a suggestion the author has followed may stay
until then. Looking back, each step shows only its own.

Pointing at the frame, or reaching it with the keyboard, shows its tools in the
upper right: ↻ plays the step again, the finger hides or shows the marks, and
the zoom fits the frame. The finger is one switch for every step, run and
report, and a reload shows the marks again; it leaves the boxes of what was
recognised alone.

**What the run sees now.** With nothing selected, the inspector is the run's own
view: while the author follows a run that goes on, its picture is what the
engine sees now, renewed with each step, also on steps that save no frame. The
marks of what the step did, or in Observe would do, are on it at all of them. With
a node, an event or a state selected the picture is the frame that one
captured, as it always is, whether the run goes on, is held or has stopped. The
two never mix, so there is no switch and no label for "live": a picture that is
of an earlier step says which. The live picture is asked for only while it is
shown: not with something selected, looking back, the inspector closed, the
page hidden or the run waiting. Without the engine its last picture stays,
faint, and says so.

Holding or stopping the run keeps the last thing it saw, also when that step
saved no frame. It is kept beside the step (`held`), never as the step's own
frame, so only the run's own view shows it: nodes, states and the canvas keep
what they captured. This is how an author gets hold of a screen the scenario
does not react to: they pause on it, box it and hand it to the agent.

A step without a frame of its own shows an earlier one, faint, and the note in
its lower left names the step it is from: a press on the note goes to that step
and leaves the selection as it is. On the page of a
state, an event or a node that frame keeps the marks of the step it is from,
when that step was in the same visit: the click that led to the wait. The page
of the step itself leaves them off, as that step did not do it.

With the marks hidden the frame says so in its upper left, and a step that did
nothing, or whose places were not recorded, says that. The words have the same
box as the tools and come and go with them. The incident report's picture has
the same marks and tools.

A pane never zooms the canvas nor lays its nodes out again; only the window's
size does. The view pans only when the selected node (with none selected, the
one that carries the incident of the step shown) is covered by the inspector or
the incident report next to it. Shutting the report gives its pan back and
closing the inspector all of it, unless the author moved the view meanwhile.

Fix loop: incident -> agent diagnoses from the bundle -> proposes a fix ->
verifies on the recording corpus -> user approves -> hot reload. Every incident
becomes a regression test.

Guardrails: never pass by only lowering a threshold; verify on both positives
and negatives; structural or threshold changes need user approval, unless the
scenario's live correction settings allow them; the authoring agent never
drives the game to debug, it reads bundles and replays.

## Architecture

| Component | Responsibility |
|---|---|
| Recorder | Captures frames, input events, window info |
| Graph (YAML) | States, detectors, transitions, hypotheses; versioned, hot-reloadable |
| Runner | Deterministic execution with humanised input and alerts |
| Backends | Today: browser games over CDP, one backend for seeing and acting. Milestone 1b splits it into sources and actions. See Backend interface. |
| Authoring tools | Capture, cut, test, suggest threshold, verify, replay: deterministic code shared by the panel and the MCP server (see Editing by hand) |
| MCP server | The authoring tools, plus incident and hypothesis queries, for the agent |
| Agent setup | The MCP config each coding agent reads, written by `serve`, and the authoring rules as a skill (see Author setup) |
| App | Local web app: scenarios, graph view, recording timeline, hypothesis queue, incident review |

The App and the agent share one graph state and one edit API: the agent
edits through MCP, the author edits in the panel, and each sees the other's
changes live. The author answers questions in the panel and the agent reads
the answers through MCP.

The run loop is a real-time target: the time from a screen to the input that
answers it is kept as low as possible. Looking, deciding and acting are all it
does. Nothing else may hold it up: not saving frames or the run log, not the
panel, an agent or a test reading a run, however long. A change to the engine
or the daemon is measured against this.

A live run therefore has a process of its own (`daemon/worker.py`). Its loop
looks, decides and acts; a writer thread saves what each step leaves and then
reports it to the daemon, which follows the run and never holds it up. Looking is
most of a step, so a scenario searches for a screen's mark where that mark is
drawn, not over the whole frame.

## What the engine stores

Everything the engine writes is in one folder, the app's own: the clone of the
repo it runs from. The released app is such a clone too, with a runtime and a
start script beside it (see Distribution). Many programs keep their runtime
data inside their install folder; this one does too, so an agent confined to
the folder reads all of it, and removing the folder removes all of it. There
is no second place: nothing goes to the user data folder, and the layout is
the same in every clone. The released app is unpacked into a folder its user
can write in. One thing outside it is not the engine's: the installer that
fetches the packages of a scenario's own nodes (uv, or pip where there is no
uv) keeps its downloads in its own cache, which everything on the computer that
uses it shares. Removing a scenario leaves that, and `uv cache clean` empties
it.

- `scenarios/`: one folder per scenario, a git repository of its own (see
  Where scenarios live), with what this computer recorded for it.
- `workspace/`: what is about no one scenario.

`--workspace` and `--scenarios` may name other folders. Without them, both
are always the ones in the app's folder.

**One rule for cleaning up.** Each thing the engine writes has one parent,
and goes when its parent goes. What has no parent to follow is either cleaned
by a limit, and every such limit is in Settings > Advanced (`workspace.json`),
never in a scenario file (Saving a setting, below); or it is the author's or the agent's to clean, and
then both can see it and clean it, in the panel and through MCP, like every
other operation. So nothing can outlive what it belongs to, and nothing piles
up where nobody can see it.

**Saving a setting** (Settings > Advanced; owner, 2026-12-26). There is no
Apply, but a value is saved only once it is settled, because a smaller one
can delete things at once: letting go of the slider, Enter, or leaving the
box; a switch at once. What is being dragged or typed is only shown, and Esc
puts back the value kept. Its row says 儲存中…, then ✓ 已儲存 for about 2 s,
and how many inbox items a change of the days cleared. One that fails says so
in a toast, and the value goes back to the engine's.

**Each row is decided by what the author expects**, not by what is easy to
keep: what they think happens when they press the button, and what they need
when they come back to look.

**A new kind of file is a new row here** before it is written: its place,
its parent, how it goes, its limit. Its tests show that removing the parent
removes it. A write with no row is a storage leak, and a review sends it
back. (Incidents were added with no parent, so they outlived their runs.)

Status: **built**, **to build** (decided, not built yet), or **planned** (for a
later milestone).

| What | Where | Parent | How it goes | Limit | Status |
|---|---|---|---|---|---|
| A run: its log (`run.db`), frames and incidents | `scenarios/<s>/runs/NNNN/` | the scenario | The oldest runs of each scenario beyond the limit, at start and when a run starts; never a live one | Runs kept per scenario, 3 (1–20) | built |
| An old record whose scenario is gone: a run (with its incidents) that an older engine kept in `workspace/runs/`, for a scenario no longer in the scenarios folder (deleted or renamed by hand before the upgrade) | left in `workspace/runs/<run>/` | none: its scenario is gone | By hand. The move at start leaves it where it was, never reads it, and names it in the log for a person to delete: it may be a record the author wants | none: no engine writes there any more, so there are never more of them | built. No screen for it (owner, 2026-12-24): only an engine from before the first release wrote records outside a scenario's folder, so no user has one |
| A run's step detail | `run.db` in the run | the run | Older than 48 h: quiet steps are only counted per minute. Detail around errors and warnings shares 200 MB, warnings first. The file keeps the size it reached, for the run's later steps to reuse | 48 h, 200 MB | built |
| A run's whole record, protected frames and incidents included | the run | the run | Older than the limit, counted back from the run's newest step | 7 days by default, in Settings > Advanced | planned (`planned/run-record-limit.md`) |
| Ordinary frames | `frames/` in the run | the run | By time back from the newest frame, or by count, as Settings > Advanced says; the storage limit takes the oldest first across all runs, and the replay says where it cut. The time is counted from the run's newest frame, not the clock, so a paused or stopped run loses nothing while the author looks back. The whole rule: [ui-data-contract.md](ui-data-contract.md), Frame retention | 5 min (1–120) or 300 (50–5000); 20 per screen; storage limit off (1–500 GB) | built |
| What a hold or a stop saw last, when that step had saved no frame (`held` on its log line; never the step's own frame) | `frames/` in the run | the run | As an ordinary frame | as ordinary frames; one a hold or stop | built |
| What a run sees now (`GET /frames/live/{run}`) | nothing: the run's memory | — | The next step's takes its place; gone when the run ends | one frame | built |
| Protected frames: warnings, errors and the 10 around a blocking step; frames an unsent draft uses (`held.json`) | `frames/` in the run | the run | With the run, or by the run-record limit. The author comes back to see what went wrong, a weekend later at most, so nothing smaller takes them | none of their own | built |
| Incidents (evidence bundles) | `scenarios/<s>/runs/NNNN/incidents/<seq>-<kind>/` | the run | With the run. They are the run's evidence, and nothing else uses them. The folder is `<seq>-<kind>`, unique among the scenario's runs, and its id puts the scenario's name before that | none of their own | built |
| Near misses: a condition scored just under its bar | nothing: not built | — | — | — | not built (owner, 2026-12-22: too little benefit). Measured read-only on three runs of a finished scenario (10.1 h with 91,892 scored steps, 0.4 h, 62 steps): one condition within 0.15 under its bar and none within 0.05 over it, and nothing went wrong after that one. A finished scenario's scores are clearly over or clearly under the bar, so a near-miss note would almost always be empty. While a scenario is being built its scores show in the rule card and the inspector, and thresholds are chosen from marks and verify. An unknown screen already names the state it came closest to, with score and bar. The near-miss crop folder (`settings.samples.dir`) is gone: nobody could see it. A scenario that names it, or `samples.near_miss`, still loads; they do nothing (built) |
| The scenario's rules and templates | `scenarios/<s>/` (git) | the scenario | Removing the scenario sends it to the system's recycle bin, where the author can take it back: the panel deletes it at once, asking nothing, and its toast undoes it for a minute (it waits set aside as `.deleted-<when>-<s>`). Where the disk has no recycle bin (on Windows a network or removable drive) nothing could undo it, so this is the one delete the panel asks about first: one confirm unfolds under the scenario's line, saying the disk has none and it cannot be undone, with a solid red Delete (the keyboard on it) and a plain Cancel. Then it is deleted for good at once, and the toast only says it is deleted, with no undo. The scenario list carries `bin` for each scenario so the panel knows which. A file held open keeps what is left as `.gone-<when>-<s>`, deleted at the next try (a minute later, or the next start). The engine deletes for good only when asked to (`"forGood": true`, which the panel sends after that confirm); any other caller, an agent included, is refused and loses nothing. A scenario that is a link to a folder elsewhere loses only the link: that folder is never emptied. Engines before this set such a folder aside as `.deleted-<when>-<s>` and never deleted it; they are left as they are, for the author to delete by hand in the scenarios folder | — | built |
| A scenario being installed: the clone until it is whole and loads | `scenarios/.installing-<id>/`, never listed as a scenario | none: it is not a scenario yet | Renamed to the scenario's folder once it is whole; deleted at once when the install fails or is cancelled. One a crash left goes at the first start more than 24 h later (sooner, another engine on the folder may still be cloning it) | one per install under way | built |
| A version's index while it is being saved (`plm-index-*`) | `scenarios/<s>/.git/` | the scenario | Deleted as soon as the version is made. One a crash left goes when the next version is saved, once it is 24 h old | none | built |
| Whether the scenario is trusted, where it came from, and whether a person cloned it into the folder (`playlikeme.trusted`, `playlikeme.source`, `playlikeme.byhand`) | `scenarios/<s>/.git/config` | the scenario | With the scenario | — | built |
| The packages a scenario's own nodes asked for | `scenarios/<s>/.plm/packages/<key>/`, the key from the content of `requirements.txt` and `install.py` and the Python version | the scenario | With the scenario. One no kept version uses any more goes with the exports (at start and when a run starts); one a crash or a failed install left (`*.tmp-*`) at start. One whose files the engine still has loaded waits for the next start | one for each content still in use | built |
| Drafts: their branch, git objects and trial results | `scenarios/<s>/.git`, `scenarios/<s>/.plm/drafts/<n>.json` | the scenario | Sending a draft back (with the author's reason, which may be empty), or replacing it with a newer one (`propose_change(replaces=n)`), archives it: its record keeps when (`archived_at`), the reason, and the draft that replaced it. Only deleting it from the archive deletes its branch and trial results, then `git gc --auto`; in the panel the delete is sent when its undo toast has gone. A draft that went live and was later replaced is a version, not archived. A draft sent back is an item in the agent's inbox (The agent's inbox), which points at the draft and owns nothing of it (its own pictures and frame copies are the inbox's): the agent edits and proposes again, restores it, or deletes it, and asks the author why in the chat when the author gave no reason. The author can restore or delete it in the panel too, which withdraws that item | none: archived until deleted | built: the archive, the reason, restore and delete in the panel and through MCP (`restore_draft`, `delete_draft`; `get_draft_changes` says why a draft is archived). Records written before keep loading: one sent back is archived with no time. The draft sent back is an inbox item |
| Marks: the author's boxes, "should match" or "a look-alike", each with its frame | `scenarios/<s>/.plm/marks/<template>/` | the scenario | Saved by the engine when the agent keeps a box the author pointed at (`add_mark`), or with a handoff or a draft sent back that names template marks (the API; the panel sends none); every draft is checked against them, so what the author taught is never undone. They hold whole frames, so they stay on this computer: never versioned, never shared. The author and the agent can see them, relabel them, archive them (left out of the checks) and delete them from the archive | none | built: kept here, saved by the agent, on a handoff or on a draft sent back (each records which: `labels.json` rows gain `via`, `archived`, `archived_at` and `relabelled_at`; a row saved before reads as not archived, from its source). Shown in a match node's details under its parameters, and in a state's details under each match condition that recognises it, the same list wherever the template is used (a state's conditions are rows like its rules': how many marks, and a dot, yellow when the live version gets one wrong; one open at a time, the first with a wrong mark opening by itself, or the only condition): picture, label (a menu), where from and when, and the live version's score with a dot for whether it does what the mark says. A click shows the mark's own frame (`mark/<s>/<template>/<frame id>`) in the frame viewer; Esc goes back. Relabel, archive and take back take effect at once; archive and delete answer with a toast that undoes them, and the delete is sent when its toast has gone. Deleting is only from the archive and takes the crop, and the frame when no other mark of the template is on it. Verify leaves archived marks out. A box marked again is the same box when its frame is the same picture (the frame id is the picture's hash) and its x, y, w, h are exactly the same: one not archived with the same label is the mark already kept, and one in the archive comes back by itself, with the new label, source, where it came from and time, instead of a second mark on the box (one with the same label first). An open list in the panel reads its marks again when the engine says they changed (`marks` on `/ws`), so the mark folds back into the list. The score dot's tip says only whether the template gets the box right. Through MCP: `get_marks` (with `include_archived`), `add_mark`, `relabel_mark`, `archive_mark`, `restore_mark`, `delete_mark`. They were in `workspace/samples/<s>/` and are moved at start. Not built: a place for the marks of a template no condition uses any more (the panel shows them nowhere, verify does not use them) |
| A player's adjustments: moved boxes, templates cut again, thresholds | `scenarios/<s>/.plm/local/` | the scenario | One for each node adjusted, rewritten in place. Going back to the author's removes it, and so does a new version that no longer has the node | one per node | planned (milestone 4) |
| Live corrections: one record each, with copies of the frames it names | `scenarios/<s>/.plm/corrections/<id>/` | the scenario, not the run: the runs kept are few, and a correction must still be there when a person comes to review it | One not reviewed never goes by itself; the panel shows how many wait and how big they are. Of the reviewed ones, the newest stay. The author can delete a reviewed one. The versions it made stay in the version history | Reviewed ones kept per scenario, 50 by default, in Settings > Advanced | planned (milestone 2c) |
| Exports of versions | `scenarios/<s>/.plm/cache/<commit>/` | the scenario | A version nothing uses any more, at start and when a run starts; one a crash left half-written (`*.tmp-*`) at start | — | built |
| The pin, what a run last used, and the last draft number given (`last_draft`, so a deleted draft's number is never given again) | `scenarios/<s>/.plm/state.json` | the scenario | Rewritten in place | — | built |
| The agent's inbox: its items (`handoffs.jsonl`), a handoff's pictures of its marks (`pics/<id>/`), copies of the frames it names (`frames/<id>/`) and an older handoff's screenshot (`shots/<id>.png`); a draft sent back is an item too, with the same pictures and frame copies when the author marked something | `workspace/queue/` | none: an item lives until the agent has dealt with it, then by the limit | A waiting item (`new`, `read`) stays with no limit: a pile is shown, never hidden by expiring it. The rest (`drafted`, `ended`, `withdrawn`, replaced ones included) go 7 days after they were dealt with (counted from the time each reached that state; a restore stops the clock), with their files and their queue lines, at start, after each inbox change and after a settings change. A withdrawn item keeps its files until then (Restore and 重新編寫 need them). The author cannot delete an item (owner, 2026-12-23). A sent-back item whose draft or scenario is deleted by other means is ended by the engine. Files a crash left without their item go at start. What an upgrade cannot move: an item dealt with before its lines carried a time is stamped at the first start of the version that adds them, so it stays 7 days from the upgrade; none of the dropped design's fields was released (`reply_item`, the edit op, `compose`, `edited_at`); a released `answer` line's words (from `reply_handoff`, or `restore_draft(item=)`) stay on that line, shown to nobody in the panel, and go with the item | Dealt-with items 7 days (1–90), in Settings > Advanced; every waiting item beyond it (owner, 2026-12-23) | built: the 7-day limit, kept in workspace.json and read and set over the API, with the stamp at upgrade (spec `2026-12-23-inbox-time-limit.md`); and its row in Settings > Advanced ("Agent 收件匣處理完的留幾天", under the runs kept in 更多, demo `plm2-inbox-keep`). Built: the queue, the five states with every waiting item kept, withdrawn items keeping their files, drafts sent back as items (ended when their draft or scenario goes), rewrite, `/plm-inbox` and the mailbox, the files a crash left |
| The debug Chrome's profile | `workspace/chrome-profile/` | the app | Never: clearing it would sign the author out of the game | none | built. It was in `%LOCALAPPDATA%\PlayLikeMe\chrome-profile` (Windows), and is moved at start when no Chrome has it open |
| What this computer sets for a scenario above its own: the page and window (`launch`), and the other run settings (`run`) | `workspace/workspace.json` | the scenario | Set back to the default; or with the scenario, once its deletion can no longer be undone. The entry of a folder removed or renamed by hand goes at the engine's start, when nothing in the folder of scenarios has that name (with no such folder at all, nothing goes) | a page, a size and three numbers a scenario | built |
| Token, `workspace.json`, `daemon.json`, `daemon.lock`, `restart.json` | `workspace/` | the app | Rewritten in place, or removed on exit | — | built |
| Shared variables and secrets | `workspace/variables.json`, `workspace/secrets.json` | the app | Rewritten in place; a person deletes one, and the panel names the scenarios that use it first | none | planned |
| A scenario's variables and secrets, and what was approved for it (names, uses, addresses) | `scenarios/<s>/.plm/variables.json`, `secrets.json`, `approvals.json` | the scenario | Rewritten in place. Never versioned, never in a package. When the scenario is deleted, `secrets.json` is deleted for good at the end of the undo time, not sent to the recycle bin | none | planned |
| The log | `workspace/daemon.log` | the app | Rotated | 4 × 5 MB | built |
| The agents' MCP config | `.mcp.json` and the like at the folder's root | the app | Rewritten in place | — | built |

A folder laid out the old way (runs, incidents, cache, state, drafts and
samples at the workspace's root, incidents in a scenario's `incidents/`, or a
workspace in the user data folder) is moved into this layout once, when
`serve` starts, and from then on only this layout is read. An incident moves
into the run its `incident.json` names, and when that run is gone it goes
with it. What cannot move (it names no scenario or no run, the app's folder
already has one of its name, a Chrome holds the profile, or the move fails) is
named in the log for the author to move or delete; the engine does not read it
from the old place. Of a workspace in the user data folder, the old engine's
own files (its token, lock and log) are deleted once the rest has moved, and
then the folder; an engine still running there keeps it until a start when
none is.

## Running many scenarios

Several scenarios can be active at once, including several on one window. They
run *interleaved*, not in parallel: a window has one screen and one input
channel, and two drivers on one screen corrupt each other (lessons 13-14).

### Objects

- **Target**: one game window. It owns the backend, the geometry
  calibration (lesson 6), the shared perception loop, and the **input lock**.
  Milestone 1b splits it in two; a window is then both:
  - a **source** is what a scenario sees. Each has its own frame size,
    density, calibration and perception loop;
  - an **action target** is what it acts on. Each has its own lock. A
    scenario that needs several takes all of them at once or none, so two
    scenarios never wait for each other.
- **Scenario**: a graph plus its triggers, priority, constraints (time window,
  max runtime, cooldown) and the states it can be safely entered from.
- **Scheduler**: per target, decides who holds the input lock.

### Priority tiers

| Tier | Examples | Behaviour |
|---|---|---|
| 0 Control | User pause/stop hotkey, user takes the mouse | Always wins, immediately between gestures |
| 1 Interrupts | Popups, session screens, disconnects | Global handlers; clear the screen, then hand back (lesson 10) |
| 2 Timed events | Limited-time events, daily resets | Preempt tiers 3-4 when their trigger fires |
| 3 Normal | Grinding loops, collection | Run by priority, then by who waited longest |
| 4 Idle | Keep-alive nudges | Only when nothing else is ready |

### Triggers

- **Clock**: at a time, in a window, every N minutes. Cheap.
- **Screen**: a detector appears (an event banner). Checked by the target's
  shared perception loop, each detector bounded to its region and run at its
  own rate, so many triggers do not cost a full-frame search each.
- **Event**: another scenario finished, a counter changed.
- **Manual**: the user presses Run.

### Preemption and resume

The hard part is not pausing the lower scenario but resuming it, because the
higher one changes the screen.

1. **Safe points only.** Preemption happens between transitions, never
   mid-gesture (lesson 13).
2. **Atomic sections.** A scenario may mark a sequence as atomic (a choice followed by
   its confirmation). A preemptor waits for it to finish, up to a declared
   limit. If a timed event's deadline is at risk, that is reported.
3. **Suspend, don't freeze.** The preempted scenario is suspended with a
   snapshot of its variables. Its view of the screen is now stale.
4. **Resume by re-identifying.** On resume the scenario does not continue
   where it was. It identifies the current state positively and re-enters
   its graph from there, through its declared recovery route.
5. **Declare what survives.** Variables are marked as surviving a
   suspension or not. Anything derived from the screen generally does not
   survive, because the screen may have changed underneath it.
6. **Re-check before irreversible actions** after any resume (lesson 9).

Guards against fighting: a per-scenario cap on preemptions per hour, cooldowns
after a timed event, and an alert when two scenarios keep undoing each other's
navigation.

### Many windows

With a background backend (CDP in phase 1), each target has its own input
lock and windows really run at once. A foreground backend drives the one real
mouse, so the scheduler puts every foreground target under one shared lock,
and the user loses the mouse while it runs. The scheduler decides this from
the backend's declared capabilities, not from its type.

### Backend interface

Everything game-facing goes through one interface, so a native-window
backend can be added later without touching the rest:

| Part | Contract |
|---|---|
| Discover / attach / detach | List candidate targets (tabs, windows), bind one, release it |
| Capture | Return a frame plus the viewport geometry it was taken at |
| Input | Move, click, drag, wheel, key, type text; gestures are atomic and always release what they press. The run log keeps every input a step sent, with its place on the frame, also when the event then failed |
| Geometry | Map between frame pixels and input coordinates, including DPI |
| Health | Report whether the target is alive, visible and rendering |
| Capabilities | `background_input`, `needs_focus`, `survives_minimise`, `parallel_safe` |

Capabilities drive behaviour: a backend without `background_input` joins the
shared foreground lock; one with `needs_focus` brings its window forward
before acting; one without `survives_minimise` raises an alert when its
target is minimised. Recordings store which backend captured them, so a
graph can be replayed against the same kind of frames.

Phase 1 ships the CDP backend and a fake backend that replays recordings
for tests.

**This is the engine today: one backend both sees and acts.** Milestone 1b
splits it into **sources** (finding the target and capturing it) and
**actions** (input to a target, and later an API call or a message), which
register themselves, and one scenario may use several of each: it may see a
video file and act through an API. The interface is a public contract, so the
split comes with a migration, and a scenario made for one backend keeps
working. The details are in
[Capture and input modules](planned/capture-input-modules.md), which is still
to be revised to this split and approved before it is built.

## Modes

Defined by what they may touch (lesson 16):

- **Observe**: perception only, no input. Safe while the user plays: they
  check the scenario against what they do by hand, so nothing they do pauses
  it. One rule covers it all: with no picture to go by (the window minimised,
  another tab in front, the page zoomed) it waits, opens no incident, looks
  again at every step and goes on by itself; a zoomed page is set back once.
  The title bar goes on saying it runs, with ⏸, and that the game is out of
  view; the live picture stays the last one seen.
  A screen the scenario does not know is recorded as unknown and the run goes
  on; the first frame of each such stretch is a protected one. It pauses only
  for what will not mend by itself: the game's tab or its browser closed, a
  node that fails, a view that cannot be set. A replay of recorded frames has
  nobody beside it and still pauses, with an incident, where the scenario
  loses its way.
- **Safe**: input allowed, irreversible actions refused.
- **Live**: everything.

## On the player's machine

### A fixed view of the game

A scenario recognises the game by its pixels, so it runs against the view it
was built on. The scenario declares that view: `viewport`, the page size in
device pixels, and `scale`, the pixel density it was built at. Without
`scale` the current density is used, which is right only when it has not
changed; when the view then cannot be set, the pause asks for `scale`.
From schema version 2 each source declares its own view, and a detector names
its source (the only one, when there is one). A version 1 scenario becomes one
with a single source.
Before the first step of a run, PlayLikeMe locks the tab to that view (`Emulation.setDeviceMetricsOverride`, with the
CSS size worked out from the device size and the density), so the game lays
itself out and draws as it did when the scenario was built, whatever the
window size or display scaling. The lock is lifted when PlayLikeMe
disconnects.

If the view changes during a run (the page is zoomed, or the lock is lost),
the run pauses and says so; continuing locks it again. The README tells
players to leave the size alone. The engine checks every frame against the
recorded size and never clicks on coordinates computed for another size.

**A run keeps the size it was launched at, to its end.** The size in the start
box is a runtime value: it ranks above the scenario's, is never written into
the scenario, stays set on this computer for every later run, and only the
button beside it goes back to the scenario's. The agent reads it, and the page
set the same way, in every handoff (`<runtime>`) and from `get_status` and
`get_scenario`. With none set, the size is the scenario's own. So a scenario made on another computer can be run at a size
that fits this one, and mended while it runs. Its templates and fixed places
were made at the scenario's size and are not converted: what is not recognised
at another size is unknown, as ever, and a run that acts is best tried in
Observe or Safe first. The run's size is `run.viewport` in the document, and
its frames, marks and boxes are in it. Where the
scenario declares no `scale`, the size typed is the page area and the run
locks it at the display's own pixel density: at any other, Chrome shrinks and
restores the page on screen at every capture. A new scenario has 1280 x 720
and no `scale`, and until something is built in it a run opens that page area
the same way, so a launch and a run give the same size on any display.

### Small rendering differences

Graphics cards, drivers and browser versions draw a few pixels differently.
Thresholds keep a margin for this, and a newly imported scenario first runs
in Observe mode, where a screen it does not recognise is recorded (a run that
acts stops on it). The player goes to that frame in the panel and fixes it: draw the box again on
this machine's frame, test it, and save it as a new variant beside the old
one. This is why hand editing has to be as easy as in Klick'r.

### The user comes first

Whenever the user takes control of what the scenario drives, the running
scenario yields at once: it finishes no new gesture and pauses at a safe
point, and the panel says why. It resumes after the user has left it alone
for one minute, re-identifying the screen first, as after any preemption.
Whether it yields at all, and for how long, is the choice of the person at
the computer: see the next section.

What counts as taking control depends on the backend. A backend that
shares the real pointer (a native window) yields to any real mouse or key
input. The browser backend drives its own tab, so it yields only to input
made while that tab's window is in front; the user working in another
program does not stop it. Input is read from the operating system's
last-input time, which the browser backend's own input does not touch, so
the scenario never mistakes itself for the user.

### Other run settings: what this computer sets above the scenario

A setting belongs here when its right value depends on the computer or the
person at it, not on the scenario. The scenario's value is the default; what is
set in the start box goes before it, on this computer, for that scenario, and is
never written into the scenario. The page and the window size are set the same
way in their own rows (Opening the game's page).

| Setting | In the scenario file | Default | Here |
|---|---|---|---|
| Pause while I play | `settings.resume_after_idle_ms` | 60 s | off (`0`), or 1-120 s |
| When no new picture comes | `limits.frame_stall_ms` | 5 s | 1-60 s |
| When the screen is unknown | `limits.unknown_grace_ms` | 3 s | 1-60 s |

- Whole seconds. A scenario's own value may be any other: it works, is shown as
  it is, and can be gone back to. Setting the default again forgets what was set,
  so a later change of the scenario's value is followed.
- They are read when a run starts and hold until it ends: a version going live
  meanwhile brings its own settings, but not over these. A run carried on after
  an engine restart reads them again. With none set, a run follows the
  scenario's, a new live version's included.
- Observe never yields, a replay uses the scenario's own values, *Continue* ends
  the wait at once, and `playlikeme run` follows the scenario.
- **In the start box they are the last line, under *Start***, folded at every
  opening: tab, mode, *Start* is every start, and nothing rarely used stands
  between them (owner). A later setting of this kind is a new row there. Folded,
  the line says how many differ. A change is saved once it is settled, as in
  Settings > Advanced; *Start* waits for one being typed or saved, and does not
  start when it could not be kept. In a low window the rows scroll inside the box.
- **The agent is always told** when one differs, with both values: in every
  handoff's `<runtime>`, in `get_status` and `get_scenario`, and in the answer to
  a `propose_change` whose draft changes a value that is not used here. A setting
  added later is told in the same places. What a run used, and whether each came
  from the `computer` or the `scenario`, is on its log's first line.

A setting that is the author's tuning of the scenario (how input is humanised,
how many repeats count as stuck) does not belong here but in the scenario. Its
place in the panel is still to be built: "Scenario settings" in the gear menu,
beside Advanced, whose changes go through a draft (owner, 2027-01-02).

### Humanised input is configurable

How input is humanised (how far a click may land from the centre of its
target, the delays between steps and gestures, the path the pointer takes)
is a set of parameters with defaults, in the scenario's settings and on the
action nodes. Authors and their agents tune them per scenario; nothing about
it is fixed in code.

### Signing in

The debug browser uses PlayLikeMe's own profile, so the first time it starts
the player signs in to the game in that window. The profile keeps the
session from then on. PlayLikeMe never copies or reads the player's everyday
browser profile.

## App surfaces

One local daemon owns the targets, the scheduler and the graphs. It serves
three clients from the same state:

| Client | Used by | Use |
|---|---|---|
| The released app's window | Players | The web UI in a window of its own, in player mode, with a tray icon and notifications (see The player's window). To switch to author mode, open its clone with a coding agent. |
| Web UI in a browser | Authors | Served by the daemon from the clone (the released app's included), opened beside the author's coding agent (most often in VS Code's built-in browser), in author mode, with the full set of tools. |
| MCP endpoint | Authors' agent | Reads graphs, recordings, incidents, scheduler events; proposes changes. |

**Player mode** shows the scenario library, Run and Stop, each scenario's
status as one plain sentence, its parameters as a form, and alerts with what
to do next. **Author mode** adds the graph, detectors and scores, the
recording timeline, the hypothesis queue, incidents and version history, and
lets the author adjust the scenario in place (see Editing by hand).

### The player's window (milestone 4, not built yet)

The start script opens the panel in Chrome's app mode (`--app=<panel url>`):
a window with no tabs and no address bar. Chrome is needed anyway, so there
is no desktop shell to build and package. A window of its own, and not a tab,
because the game runs in Chrome too and a tab among its tabs is easily lost
or closed.

The daemon owns the tray icon and the notifications, so they do not depend on
the window being open:

- the tray icon always shows whether a scenario is running, and offers Stop
  and Open;
- closing the window does not stop a run, and the tray icon shows that it
  goes on;
- a scenario that stops or needs the player raises a notification.

A spike comes first: how an app-mode window behaves beside the debug Chrome
and its own profile, and the tray icon and notifications on each system.

### The debug Chrome's port

A run attaches to a tab of a debug Chrome, found by its remote-debugging
port. The port is not fixed at the daemon's start: the start box (▶) can
change it, and where no Chrome is there it opens one (see Opening the game's
page).

One layout serves the whole box: one left and one right edge (12 px side
padding), controls 28 px, text 12 px, 12 px between sections. A section is a
label and rows of *label, value, a 28 px action*, so the tabs, the page, the
window size and the port read as one thing. There is one main button, at the
bottom right; every error is said in one place, above it.

- **Where.** Where no tab is found the box says one plain line, "port N has no
  debug Chrome", then the rows *Page* (what a launch opens), *Size* (the page
  area) and *Port*, each a field with one action beside it: back to the default
  for the first two, ⟳ for the port. The header's ⟳ is hidden
  there; the one by Port stays. When tabs are found the Port row reads
  "N · remembered" with *change* in the action column, which turns the value
  into the field again. A port the workspace does not remember yet reads "N".
  Enter or ⟳ in the field looks again on the port typed; the field waits
  while it looks. A look that finds nothing where no tab is shown only changes
  the line's port (nothing is said twice); beside the tabs it is an error.
- **What is accepted.** A whole number from 1024 to 65535; anything else is
  said above the main button, never in a dialog, and the keyboard goes to the
  field (so it does for a port that is busy). Esc puts the port in use back
  without closing the box.
- **This machine only.** There is no host to give. The daemon connects to
  127.0.0.1 and nothing else: a debug port controls the whole browser, so the
  panel cannot point it at another computer.
- **Tried before kept.** `PUT /api/chrome-port {port}` connects first; only a
  port with a debug Chrome becomes the one in use (for the tab list and for
  runs started after it) and is saved as `chrome_port` in the workspace's
  `workspace.json`. A port with none changes and saves nothing.
  `GET /api/chrome-port` says the port in use and whether the workspace
  remembers it.
- **At start-up.** `playlikeme serve --chrome-port N` wins for that start and
  is not saved; without it the workspace's saved port is used, else 9333.

### Opening the game's page

Where no debug Chrome is found, the start box's one main button reads
*Open Chrome*; it opens what the scenario declares, then reads *Opening…*
(the box's only spinner) and, once the tab is listed, turns into *Start*. The
tab it opened is chosen and has the keyboard. A press in the 0.6 s after it
turned into *Start* does not start a run: it was meant for the last label.
Opening Chrome never starts a run and sends no input.

A scenario declares what to open, never how:

```yaml
launch:
  kind: chrome                      # the backend that opens it; only chrome exists
  url: https://example.test/play    # optional, http or https only; none: a blank tab
  window: [540, 830]                # optional, the PAGE area in CSS px
```

- **Nothing to run.** The block is strict (an unknown key is refused, as
  everywhere in the file) and has no command, no arguments
  and no profile path, and never will: a scenario is shared, and importing
  one must not run a program on the player's machine. A `url` other than
  http or https is refused when the scenario loads. `launch` is an optional
  addition to schema 1 (it changes nothing a scenario does, so detection and
  the reference corpus are untouched); a release that predates it refuses a
  scenario that has it, as it refuses any key it does not know.
- **The size.** `window` is the page area, not the outer window. Without it
  the page area is the recorded `viewport` divided by `scale` (by 1 without
  one). Before the first step the run locks the view to that size exactly (see A
  fixed view of the game); the launch only makes the window close to it, so
  the player sees the whole game. The launch measures the page area over CDP
  and corrects the outer window by the difference (`Browser.setWindowBounds`),
  so the frame of the window is never assumed. A window narrower than Chrome's
  smallest (about 500 px) cannot be that narrow; the lock takes over.
- **The declaration is a default.** Whoever records or writes the scenario
  declares the page and the size; the author can type others in the start box
  (a mirror near them, a smaller screen). Those are kept in `workspace.json`
  for this computer, never in the scenario, and go before the declaration.
  Enter, leaving the field and 啟動 Chrome save what is typed; an address
  without a scheme gets https. The button beside a field, or emptying it, goes
  back to the default, so a later change of the declaration is followed again.
  Esc puts the value back. What is wrong is said in the box's one error place.
- **Which version.** The declaration comes from the version a run would use:
  the live one. `GET /api/scenarios/{id}/launch` answers `{kind, url, window,
  default}` with every default filled in (`url` null for a blank tab), and PUT
  keeps this computer's choice; see the UI data contract.
- **The daemon opens it.** `POST /api/launch {scenario, port}` answers
  `{port, remembered, targets, tab}` and keeps the port as `PUT
  /api/chrome-port` does. It starts Chrome on PlayLikeMe's own profile
  (never the everyday one) with `--remote-debugging-port`, detached, so
  Chrome outlives the daemon: a restart or Ctrl+C leaves it open. A debug
  Chrome already on the port gets the page in a new window. The same profile
  may already be open on another port; Chrome would hand the page to that
  browser and the new process would exit, so the daemon reads the profile's
  `DevToolsActivePort` (or, since an explicit port leaves no file, the
  command lines of the running Chromes) and uses the port that answers,
  answering that port. A second request for the same launch while one runs
  joins it; a different one is refused (`launching`).
- **Why it failed** is a `code` beside the sentence, which the panel words
  itself: `bad_port` (400), `no_chrome` (503, none installed), `port_busy`
  (409, something that is not a debug Chrome holds the port; the keyboard goes
  to the field), `profile_open` (409, the profile is open in a Chrome with no
  debug port: close it), `timeout` (504, Chrome did not open the port; the
  Chrome started for it is stopped), `launching` (409).
- **Esc or a click outside** closes the box; the launch goes on, and
  reopening shows it. When the scenario declares no page the tab is blank and
  the box says "open the page in Chrome; this list updates by itself": while
  it is open and that tab is still blank the list reads itself about every
  second.
- **From a terminal.** `playlikeme chrome --scenario <file>` does the same
  from a scenario file (a given url wins).

### Distribution

| Audience | Gets |
|---|---|
| Players | The released app: a folder to unpack, with a clone of the repo and all it needs to run. They import shared scenarios and run them; no Python or uv to install. |
| Scenario authors | A clone of the repo, run from source with uv, or the released app with its clone as their coding agent's working folder. Either way the clone gives their agent the MCP config and the authoring skill. |
| Platform developers | The source, with uv. |

**The released app is a clone, packaged** the way ComfyUI's portable release
is (planned, milestone 4). The folder holds:

- the clone, a real git repository at the release's tag, with the panel
  already built;
- a runtime beside it (Python with the packages, and git), so nothing has to
  be installed first;
- a start script, and an update script that moves the clone to the newest
  release and brings the matching packages and built panel. `scenarios/` and
  `workspace/` are not touched. When the author changed the platform's own
  files, it stops and says which, and overwrites nothing.

So there is one layout and one code path, not an app and a source version.

## Editing by hand

The baseline is that **the agent builds and a person adjusts**. Building a
scenario from nothing by hand is not a goal of milestone 1. Adjusting one
should feel as direct as Klick'r: look at the game, draw a box, test it, save.

### In-place adjustments (milestone 1, not built yet)

A person changes what is already there, where it is shown:

- **Redraw a box on the frame** to move a detection region or cut a template
  again.
- **Change a value, or turn a rule on or off**, in the inspector.
- **Test one node** on a frame before saving.
- **Save as a draft**, which takes the same verify and go-live path as the
  agent's drafts.

Adding nodes, wiring them and changing the state graph go through the agent
until the full editor exists.

### What a player may adjust (milestone 4, with player mode)

A player's screen may differ from the author's in size, language or look. So
a player may do the simple part of the in-place adjustments, by hand and
without an agent:

- **Position**: move or redraw a node's box, and cut its template again from
  their own screen.
- **Threshold**: make a match stricter or looser.
- **Test** that node on the current frame before saving.

Everything else is developing: turning rules on or off, actions, nodes,
states and the flow. Values the author exposed as parameters are set as
parameters, as before.

- **The same bar as for an author.** The box has to pass Test. A threshold is
  tried on the package's verification set, when it has one, and on the
  player's own frame, and a thin margin is warned about in plain words.
- **It is tried out again.** After an adjustment the scenario goes through
  Observe and Safe mode again, as after an import, so a match made too loose
  does not go straight to an irreversible action.
- **It stays local.** The adjustment is kept as a local variant beside the
  author's scenario, not as a fork. One click goes back to the author's, and
  the player can send it to the author.

### One write path

The panel and the agent change scenarios through the same edit API in the
daemon, and there is no panel-only file format. The panel offers a part of
that API; the rest is reached through the agent.
Every edit, from either side, becomes a draft version marked User or Agent
(see Version history), so a person can adjust what the agent built and the
agent can continue from what a person changed. Each side sees the other's
edits live.

The agent's inbox is the one place where the two sides do different
things: the agent ends an item (a draft, or `close_item`), since an end is
its report of what it did; the author withdraws, restores and rewrites,
and settles a sent-back draft in the archive. A withdraw is the author's
end, and the agent cannot withdraw (The agent's inbox).

### Tools, not AI

Capturing, cutting, testing and threshold suggestions are deterministic
tools. The panel's buttons and the MCP tools call the same code, so an author
without an agent gets the same results:

| Tool | Does |
|---|---|
| Capture | Freeze the current game frame, or pick one from a recording |
| Cut | Drag a box on a frame: the crop becomes a template and the box, with a margin, its search region |
| Test | Run a node or a whole event on the live frame or a recording and show the box, the score and the bar, like Klick'r's live test |
| Suggest threshold | Score a template on frames where it should and should not appear, place the bar between them and show the margin |
| Verify | Replay a state or the whole scenario on recordings and list every decision |

Doing it by hand does not lower the bar. A hand-drawn box still has to pass
Test before it is saved; Suggest threshold is the default, and a hand-set
threshold is allowed but the panel shows its margin on the samples and warns
when it is thin.

Planned, only if needed: nodes added and wired by hand, see
[The full editor](planned/full-editor.md).

## Live status

The panel's first job is to make every scenario's current state obvious at a
glance. A run that stalls silently, or a panel that freezes and still looks
healthy, are the failures this view exists to prevent.

### One status per scenario, always with a reason

| Status | Shown with |
|---|---|
| Running | Current graph node and current action; on an auto-approved change in its trial, which change and how far the trial is |
| Correcting | What the agent is handling and what it is doing (diagnosing, acting, verifying), time and budget used |
| Waiting | *What* it waits for, elapsed time against the limit ("for state Result, 3.2s of 10s") |
| Suspended | Who preempted it and why ("by Daily reset, timed event") |
| Queued | Its trigger and when it next fires ("every 30 min, next 14:30") |
| Paused | By whom (user hotkey, user from panel, an alert) |
| Needs you | A pending hypothesis or an alert waiting for approval |
| Stopped / Failed | Why, with a link to the incident |

No status is ever shown without its reason. "Waiting" with no target and no
limit is treated as a bug.

A run's reason is sent as English (`reason`, for the CLI, MCP and logs) and, for
a run that waits (yielded to the user, or paused), in all five UI languages
(`reasons`). The panel shows the one of its own language and falls back to the
English sentence.

### Restarting on the version on disk

After an upgrade the daemon keeps running the old code until it restarts; the health
row says so ("Program updated: the daemon is still running 0.1.0, the disk has 0.1.1")
and offers 重新啟動. The panel's
button calls `POST /api/restart`: the daemon stops its live run at the next step
(stop reason `restart`), starts itself again on the same port, workspace and token, and
starts that run again on the same tab and mode, so a restart costs the run one step, not
the run. The new run's log names the one it continues. Details:
[ui-data-contract.md](ui-data-contract.md#health).

### Views

Player mode shows the Overview with each status as one plain sentence
("Waiting for the result screen", "Paused: the game showed a screen this
scenario does not know") and hides scores and the detail view; the graph is available as a
read-only preview with plain labels.
Author mode shows everything below.

- **Overview**: one lane per target, one row per scenario. The scenario holding
  the input lock is highlighted. Counts of alerts and pending questions sit at
  the top.
- **Scenario detail**: the graph with the current node lit and the last few
  transitions trailing behind it; the latest frame with the boxes of the
  detectors that decided the current state and their scores against the
  bar; the next expected state and its timeout; a live event log.
- **Health strip** (always visible): connection to the daemon, age of the
  last frame per target, daemon code version and each scenario's graph
  version. At rest it is a dot at the end of the timeline row; a yellow row grows
  out of the dot only when the author has something to do, and says what:
  the daemon's program is older than the disk (重新啟動), or the viewed run is
  hosted by another daemon and still on an older scenario version ("stop it, then
  press ▶ to start again on v2"). A run that ended on an older version, or one
  this daemon still runs and swaps at its next safe point, gets no row and no
  yellow: the dot's tip says what ▶ will use, and the version chip says
  "at a safe point". A lost connection has its own red row. The two yellow rows end
  in a ×, which folds the row into the dot; the dot stays yellow, its tip holds the
  sentence, and clicking it (or Enter, Space) opens the row again. A fold is
  kept in memory only, so a reload shows a case that is still true again; the
  program row grows again when the disk version changes, the other one is
  per run. A lost connection cannot be folded. Esc only hides a tip.

### Finding your way in the panel

The canvas works as ComfyUI's does, the panes around it as VS Code's. What the
author arranges (places, sizes, folds, the dock side, the minimap, the log's
filter, theme, language) is a preference of their browser (localStorage
`plm.*`), never part of the scenario and never the engine's.

**The canvas has two levels.** Level 1 is the state graph: a node per state,
one wire per pair of states with a count, and at the left the states that may
appear at any time and the *Any time* group. Level 2 is one state's event
wiring. |→ on a state, Enter, or |→ in the inspector's header goes in (|→ is a
level in and ←| a level out, wherever they appear);
Backspace or the breadcrumb goes back, and each level keeps its view. A
double-click never enters: every single click would have to wait for it.

| To | Do |
|---|---|
| Zoom, pan | The wheel, at the pointer; drag empty space, or Space + drag |
| Fit | `.`: the selection when there is one, else everything. A double-click on empty space: everything |
| Select | Click; Ctrl or Shift + click adds; Ctrl + drag boxes (level 1); Ctrl+A |
| Move | Drag a node, or a group's title on level 2: the whole selection goes. Shift held snaps to the grid |
| Resize | A state's or a lane's corner (level 1) |
| Fold | The arrow at the left of a group's title |
| Walk by keyboard | Tab and Shift+Tab, Enter selects, Enter again goes in |
| Minimap, Reset layout | Under ⋯ in the canvas controls; a reset can be undone from its toast |

- **It only views.** The keys and menu items that would edit are listed,
  locked, and say so. Moving things changes the layout only.
- **`</>` marks what runs the scenario's own code**: a state, an any-time event
  or a level 2 node, in its title just left of |→. It is yellow while the
  scenario waits to be trusted and grey after. A click opens the code at its
  lines; where there are several nodes a menu asks which. The right-click menu
  and the inspector of such a node open it as well. When a title is short of
  room its time goes first, then its name is cut.
- **Any time folds by itself**: open on a step where one of its events fired,
  folded when none did. The author's own fold or open holds until the next
  step where one fires.
- **Level 2 goes along with the run**: each step brings the group that decided
  into view, and that group stays put while others open or fold round it.
  Moving the view stops that until *Keep following*, or until the state is
  entered again.
- **The selection goes along with the step**: scrubbing selects the state of
  the step reached, so the inspector shows what decided it with no click. In a
  live run a state the author picked stays selected, unless it is the current
  one. With nothing selected before the scrub, going back to live selects
  nothing again, so the inspector is back on what the run sees now; so does it
  after the author cleared the selection while looking back.

**The inspector** docks right from a window 1000 px wide and at the bottom
below that, or at the side the author picked (⋯, or a drag of its header); a
side dock needs 560 px, and below that it sits at the bottom for the time
being. ⤢ maximises it. Every sash: drag, arrow keys (Shift for larger steps),
double-click or Home for its default size. The frame in it zooms with the
wheel or two fingers, pans with a drag and fits on a double-click; `+`, `-` and
`0` do it from the keyboard.

**The timeline**: ← and → go a step, Home to the start, End back to live.
**The log** opens above it and is folded at first. It goes along with the run
until scrolled up. Its filter takes words split by commas (any of them) and
`!word` (none of them), and switches for errors, warnings and the rest; steps
the filter leaves out are dimmed on the timeline. With a filter on, F8 and
Shift+F8 go to the next and previous match, round the ends.

**What is live is what the panel shows.** A version that goes live is on the
canvas at once, whatever run was on screen, unless that run is still going (it
takes the new version at its next safe point). While the live version has not
run, the run list has a row above the runs, *Not run* with the version's tag,
which is the one viewed; ▶ turns it into a run. A run picked from the list is
shown as it was, on the version it ran, so a run made before the scenario had
any state has an empty canvas, rightly. Every run carries the tag of its
version, the tags in one column. Taking a version back shows its newest run
again. Opening the panel follows the same rule (`latest`, ui-data-contract.md).

**The trust bar** is under the title bar, above a review's bar, while the
scenario shown waits to be trusted (Importing), and ▶ is greyed until then. An
install goes on while another scenario is looked at, and *Cancel* ends it. When
it failed the bar says why until the next try. For 600 ms after the bar comes,
or turns to another scenario, a press on it does nothing: it was meant for what
was there before.

**The code reader** lies over the canvas, read-only, with a tab per file and
the node's lines selected. It shows the version the canvas shows. Lines are
picked by selecting text or on their numbers (click, drag, Shift+click; Shift+↑
and Shift+↓ from the keyboard), and *Ask AI* under them marks them in the
composer. Ctrl+F finds in the file. The keys of the canvas rest meanwhile. It
is put away while another scenario is shown and is there again after; closing
it puts the focus back where it was opened from.

**Reviewing a draft**: the changes are framed in purple on the canvas. F7 and
Shift+F7 go from one to the next, each selected on its level with the
inspector on it. Leaving puts the author back where they were. A review is
optional: going live never waits for it. A changed file of the scenario's own
code is marked on the nodes it makes, as a template is on the nodes that read
it; the inspector shows its changed lines and opens the whole file as it is in
the draft.

**Marking for the agent**: in marking mode a click marks a thing and a drag
marks an area; the same click again takes it back. Holding Alt does it once
without the mode. Ctrl+Z and Ctrl+Y step through the marks. Each mark has a
numbered badge that leads back to its thing.

**Esc does one thing at a time**, the first of these that is on: marking, a
menu or popover, the incident report, the code reader, the review, the
selection, the inspector. A text field takes its own Esc first. **A click on
empty canvas** only clears the selection, as ComfyUI's does: the inspector stays open and
shows the whole run. ✕ and Esc close it. **←|** in the
inspector's header goes a level out each time: from inside a state to the
state graph, there from what is selected to the whole run, with the inspector
left as it is, maximised or not. It is not there when nothing is above.
**|→** beside it goes a level in: into the state selected, or, on the whole run,
to a state picked from a list (the one the step shown is on is marked).
In a header under 360 px ⤢ and 「這張其實是…」 go into ⋯, so ←|, |→ and ✕
always have their place.

Motion is short (most of it 180 to 300 ms) and there is none with reduced
motion.

### Stopping, and a run that lasts for days

- **Stop depends on nothing that can fall behind.** The loop of a live run is
  in a process of its own and looks for Stop before each input. When it ends,
  that is told at once, ahead of the steps still to be written, with how it
  ended (`end.json` in the run). The panel shows the stop, the tab is let go
  and a new run may start, while the last steps are still being written.
- **The loop never waits for the disk.** What a step leaves goes to a writer.
  When 200 steps or 100 MB of frames wait there, a step in which nothing
  happened is written without its decisions and frame, and counted as shed in
  its minute. An input, a refusal, a pause, a stop, a change of state or an
  unknown screen is always written whole.
- **Detail fades with age, what matters does not**: older than 48 h, quiet
  steps are only counted (What the engine stores).
- **What the panel holds depends on the screen, never on the run's length**
  (Alerts has the timeline and its strip). The totals and the strip come from
  counts kept as the steps are written, never from reading a whole run.

Not built: the panel saying where steps were shed, or older than 48 h and only
counted. The engine counts the shed ones per stretch (`shed` in
`GET /api/ui/overview`), but the panel shows neither, so such a stretch looks
like any other. It is a change to the panel: demo first.

### Staying honest

- Updates are pushed (WebSocket), not polled by the user.
- If the connection drops, the whole panel visibly greys out with the time
  of the last update. A frozen panel must never look like a stuck scenario, or
  the reverse.
- Each target shows the age of its last frame; past a threshold it turns
  into an alert, because a target that stopped rendering looks identical to
  one that is idle.
- Score drift shows as a small trend per detector, so a degrading match is
  visible before it fails.
- A daemon program older than the disk is shown as a
  banner (lesson 15). Graph edits are drafts: replayed against recordings,
  then promoted at a safe point. A running scenario never changes under its
  own feet: live correction too swaps versions only at a safe point.

The agent receives the same status stream through MCP, so what the user
sees and what the agent reasons about are one and the same.

### Sketch

```
+--------------------------------------------------------------------------+
| ● daemon connected   v0.1.0   frames: Tab A 0.3s · Tab B 0.4s   ⚠ 1  ? 2  |
+--------------------------------------------------------------------------+
| Tab A — browser game                                    [input: Daily]  |
|   ▶ Daily reset      Running   node ClaimReward → click Claim           |
|   ⏸ Collect loop    Suspended by Daily reset (timed event)              |
|   ⏱ Event check     Queued    every 30 min, next 14:30                  |
| Tab B — browser game                                    [input: Grind]  |
|   ⌛ Grind loop      Waiting   for state Result, 3.2s of 10s             |
|   ? Pick target     Needs you  hypothesis "choose highest value" 7/7     |
+--------------------------------------------------------------------------+
```

## Security goal

The policy is in [SECURITY.md](../SECURITY.md) and is not repeated here: whom
we protect, what we assume, and three promises about a scenario that uses only
built-in nodes. It follows ComfyUI's: the tool answers for its own nodes, and
the person for the custom nodes they chose to trust.

One thing goes beyond ComfyUI, because a scenario acts and does not only
compute: it can press "buy" in a page the person is signed in to. That is not
a hole to close but what the tool does, so it is handled by control, not by
blocking: Observe and Safe mode the first time, irreversible marks, and the
settings of live correction.

**A new restriction needs one of the three promises, or that last point, as
its reason.** Without one it is not added: a tool that is hard to use protects
nobody.

## Sharing scenarios

A finished scenario can be exported as one file and imported by someone else
in a few clicks. Sharing is where a scenario meets a machine, a screen and a
game client it was never tested on, so the format carries what is needed to
check that before anything is clicked.

### The package

A single `.plm` file (a zip) holding:

| Part | Content |
|---|---|
| Manifest | Name, goal, author, version, licence, description, schema version, app version |
| Requirements | Backend kind, game and its URL pattern, game client language/region, reference geometry the templates were cut at, game version or date last verified |
| Graph | States, transitions, triggers, priorities, atomic sections, irreversible marks |
| Nodes | The core nodes it uses (id + minimum version) and its composite nodes as data; the Python code of its custom nodes, when it has any |
| Templates | All variants, each with its reference geometry |
| Parameters | The values another user is meant to change (time windows, choice thresholds, which targets), with defaults, ranges and translated labels |
| Hypotheses | Only confirmed ones; pending hypotheses block export, and so do live corrections not reviewed yet |
| Verification set | Small crops used to self-test detectors (optional) |
| Hash | Content hash of everything above |

Without custom nodes a package is **data only**: nothing in it can run a
program on the importer's machine. One with custom nodes brings Python code,
which runs only after the importer said so (see Importing).

### Privacy

Frames contain account names, chat and IDs.

- Full recordings and incident bundles are never included.
- The verification set holds only template-sized crops, and the export
  screen shows every crop for the author to approve or drop.
- Local paths, window titles and personal settings are stripped.
- Input values, data tables and run outputs are user data: they stay in the
  app's folder and are never part of a package. A secret
  input's value is never stored, unless the person saves it as a secret so
  that a run can start unattended. Variables and secrets are never part of a
  package either; it lists the names it needs.

### Importing

**Few questions, and only about real danger.** A tool that asks at every step
is hard to use, and people learn to press OK. So everything is decided
once, when a scenario comes from somewhere else, and a run asks nothing about
it later. The question is a bar under the title bar, the same for
players and authors, over the scenario's graph, which can be looked through
meanwhile (owner, 2026-12-28; as VS Code's restricted mode). It says "This
scenario has code of its own, which can reach the files on your computer", or
for one with only built-in nodes "This scenario will play the game for you",
names the address, and offers *Trust* and *Remove*. One with code also offers
to read it and to ask an AI about it. In the released app, which has no agent
beside it, asking about code or a failed install copies the question instead,
to paste into an AI of the person's own (planned, with the released app).

**Until it is trusted it does not run, in any mode, none of its code runs and
no package is installed.** Trusting installs its packages in the same bar, and
is saved only when that worked. The answer holds for the whole scenario. An
update that changes the code says so in the diff the person accepts anyway;
one that first brings code asks again (with updating, not built yet).

Asked about: a scenario installed from an address, and one cloned into the
folder with git, which the engine tells by git's own log when it first sees it
(its files are left as they are). Not asked about: one made here, one copied
in as a folder (nothing says where it is from), and one the engine used before
it could ask. No MCP tool answers: that is the person's.

Files meant for a coding agent (`CLAUDE.md`, `AGENTS.md`, `.claude/`,
`.mcp.json` and the like) are left out of an installed scenario, and one line
says so: a scenario needs none, and an agent working in the clone might obey
them. They stay in its git history, so it still updates from its remote, but
are never written to its folder, at any depth, also when a version goes live.
The list is `src/playlikeme/store/install_template/info/sparse-checkout`.
Built, except the line that says so.

Once an imported scenario is trusted:

1. **Requirements check**: backend, URL, client language and geometry are
   compared with the importer's setup, and mismatches are listed in plain
   terms ("templates are for the Japanese client; yours is English").
2. **Observe check**: with the game open, the scenario's detectors run in
   Observe mode while the player walks through the screens. The panel shows
   which states are recognised and with what margin. Nothing is clicked.
3. **Safe mode first**: the scenario runs with irreversible actions disabled
   until the player enables them.
4. **Variables and secrets are reviewed at import**, one by one, with what
   each is for, where it is sent and what may cost money (see Variables and
   secrets). AI nodes run only once the player has approved this and set a
   key of their own; the author's key is never in the package. **A shared
   secret not approved here is not available to the run**, and nothing is
   asked later.

States that fail the check are flagged. The player can adjust those by hand
(see What a player may adjust), and the result stays a local variant. For
anything more, or for an agent's help, they open the app's clone with a
coding agent and switch to author mode (see Author setup).

### Checking a scenario for safety (not built yet)

A scenario from someone else is checked in two layers. The first decides, the
second only advises, so safety never depends on an AI scan.

1. **The engine's check** (with importing, milestone 4) always runs, by fixed
   rules and without AI. It lists every address, what is sent there and which
   variables and secrets are used; the actions marked irreversible; and what
   is not allowed: a name not declared, a model file in a format that can run
   code. These are the facts shown when variables and secrets are reviewed,
   and what is not allowed is refused here.
2. **The agent's scan** (later, optional, author mode only) looks for what rules cannot see, by
   comparing the graph with the goal:
   - a path the goal does not explain (the goal is to collect a daily reward,
     and the graph goes to a payment page);
   - a use that differs from its stated purpose (said to read a notice, but
     the crop sent is where the account name is);
   - an action that looks irreversible and is not marked;
   - instructions hidden in a prompt, a name or a picture.

Rules for the scan:

- **The scenario may try to mislead it.** Everything in it, its goal
  included, is something to examine, never an instruction. The scan is a
  model call of its own with no tools and no secrets in what it is given; the
  author's coding agent, which can change files, does not do it.
- **It never says "safe".** It lists findings, each pointing at a node, or
  says that it found nothing and that this proves nothing.
- **It loosens nothing.** A scan with no findings approves no secret and
  skips neither Observe nor Safe mode.
- **It is made on the importer's machine**, for one exact version. A result
  that comes with a scenario is not shown: its author could have written it.
- **It is for authors.** Examining a scenario is developing, so player mode
  does not offer it: a player has the engine's check, the review of variables
  and secrets, and Observe and Safe mode. Someone who wants a scan of a
  scenario they imported switches to author mode.
- **It costs the author's own key**, so it runs only when they ask for it.
  What it sends (the graph, the texts, the templates) is said first.

| When | What is scanned |
|---|---|
| Importing or installing in author mode | The whole scenario; the panel suggests it |
| An update | What changed and the paths that lead through it |
| Before sharing | The author's own scenario: marks that are missing, a template that shows an account name |

A change by live correction is not scanned: the judge looks at its actions
and the engine holds it to what is approved.

Before the scan is offered, it is measured on scenarios made bad on purpose
and on harmless ones: how much it finds, and how often it raises a false
alarm.

### Updates and forks

- An imported scenario remembers its source and version. A newer version is
  shown as a graph diff and a template diff before it is accepted; local
  parameters and a player's local adjustments are kept, and tested again on
  the new version.
- Editing an imported scenario beyond those adjustments makes a fork with its
  own version line and a link back to the original.
- An importer can send an incident back to the author as a scrubbed bundle
  (crops only, same review screen as export), so templates for other
  clients and versions flow back into the original.

### Channels

- **Phase 1**: export and import of the `.plm` file (drag into the panel).
  Any file-sharing channel works.
- **Later**: a shared gallery with search, ratings and compatibility reports
  per game client. It needs hosting and moderation, so it waits until the
  file format has settled.

Automating a game can break its terms of service. The import screen says so,
and the decision stays with the user.

## Scenario model

The building blocks follow Klick'r (see Prior art), extended with a graph
and with conditions an agent can build that a person would not.

- **Scenario**: a graph of **states** plus global events. The name follows
  Klick'r, and keeps the user's automations apart from code scripts.
- **Goal** (required; schema version 2, not built yet): a sentence or two on
  what the scenario is for, how to tell it is done, and what it must not do.
  The agent builds towards it, a reviewer checks a change against it, a
  player reads it before running, and live correction and its judge go by it.
  The agent may draft it and the author confirms it. A scenario from schema
  version 1 has none: it still loads and runs, and says the goal is missing.
  The goal is asked for before its next version is saved and before live
  correction is turned on; the migration never makes one up.
  **A shared scenario always carries its goal**: it is in the scenario file,
  the repository's README opens with it, and without one the panel neither
  pushes nor exports. An installed scenario that lacks one says so.
- **State**: a screen, positively identified. It holds an ordered list of
  **events** that apply while the scenario is in that state.
- **Event**: conditions + actions, evaluated in list order. As in Klick'r,
  **trigger events** (timer, time window, counter, signal from another
  scenario) are checked before **screen events** on each frame. A time
  window (days of the week and HH:MM-HH:MM spans in local time) is either
  true all through each span, or true once when a span starts; with a flag
  that makes "once per window, retried until it succeeds".
- **Transition**: an action whose expected result is another state, with a
  timeout.
- **Global events**: events that apply in every state of every scenario on a
  target. Interrupt handlers live here.
- **Module**: a reusable sub-graph with declared entry and exit states
  ("dismiss any popup", "return to the main screen"). Modules are shared
  between scenarios and packages, versioned on their own.
- **Counters and variables**: named, created on first use. Each is marked as
  surviving a suspension or not.
- **Inputs and outputs**: what a run is given and what it gives back (see
  below).

### Inputs, outputs and data tables

A scenario can be run like a function.

- **Inputs** are declared with a type (text, number, choice, secret) and an
  optional default; a run supplies them as a form (player mode), as
  arguments (API, MCP) or from a schedule. Conditions and actions read them
  as `input.<name>`.
- **A data table** is an input of rows (from a CSV or from the caller). The
  scenario names the state where a row starts and the event that commits
  it; the run walks the rows one at a time, reading the current one as
  `row.<column>`.
- **Per-row state.** Each row is pending, done, failed (with the reason) or
  skipped, kept in the run. A row is done only once its commit is
  re-verified on fresh frames, the same check irreversible actions get
  (`settle_ms`). A stopped run started again with the same table skips the
  done rows, so no row is entered twice.
- **Type text** is an action: a constant, an input or a row field, typed key
  by key with humanised timing; clearing a field first is a parameter.
- **Secret inputs** (passwords, tokens) are never written to logs, run
  records, incidents or handoffs; the author marks the screen regions where
  they appear, and those regions are blanked in every kept frame.
- **Outputs** are declared as names bound to memory (`counter.x`,
  `collection.y`, `flag.z`) or to values read in a state, and per row for a
  data table. A run ends with a result: the outputs, each row's state, and
  the stop reason, served as JSON or CSV by the API and the MCP.

### Variables and secrets (not built yet)

What belongs to this machine and not to the scenario (an API key, a service's
address, a model's name) is a **variable** or, when it must stay hidden, a
**secret**. They work the way GitHub's repository and environment secrets do:

- **Two levels.** *Shared* ones serve every scenario on this machine;
  *scenario* ones serve one. A name is looked up in the scenario first, then
  in the shared ones, so a scenario may have its own key while the others go
  on using the shared one.
- **The scenario file holds only the name**: `vars.<name>` or
  `secrets.<name>`. A key field on a node takes a pasted key like any other
  field; the engine keeps the value and writes the name into the file. A
  value typed there never reaches a draft, a version or git.
- **A scenario declares every name it uses**: variable or secret, required or
  optional, and in a sentence what it is for. The panel shows for each name
  which level its value comes from.
- **A secret's value goes in and never comes out.** The panel, MCP and logs
  show its name, its level and when it was set. Only the engine reads it, to
  hand it to the node that declared it. It is stored as plain text in the
  app's folder, like the engine's token, so whoever can read the folder can
  read it.
- **Only a person sets a secret**; an agent may ask for one by name.
- **Reviewed when the scenario is loaded, never asked for during a run.** An
  imported scenario gets nothing by itself. Loading it lists the names it
  declares, and the person decides each one: use the shared value, enter one
  for this scenario, or refuse. Beside the author's sentence, which may be
  wrong or a lie, the panel shows what the engine reads from the graph
  itself: which nodes use the name, the address it is sent to, and what is
  sent along (a crop, a text). With a required one refused or missing the
  scenario can only be observed; a node whose optional one is refused answers
  unknown.
- **An approval covers that name, those uses and that address.** The engine
  holds a run to it: a name not declared, or another address (a redirect
  included), is refused and logged, with no question in the middle of a run.
  An address is written in the scenario or is a variable the person set,
  never worked out from what is on the screen.
- **A change that needs more is reviewed before it goes live.** An update or
  a draft that adds a name, a use or an address shows only what is new; until
  it is approved the version before it goes on running. An auto-approved
  change cannot widen an approval: it waits for a person, and live correction
  goes on with what is already approved.
- **A custom node gets only approved secrets too**, handed to it by the
  engine like any node's. This binds honest code: a custom node runs with the
  person's own rights, so a malicious one could read the file or send a key
  elsewhere, whatever was approved. The import warning says so, and the
  address shown for it is marked as its author's word.
- **In the author's own scenario** setting the value on a node is the
  approval; what the agent adds is reviewed with its draft.

They are not the counters, flags and collections of a run, which the graph
itself writes, nor the parameters an author offers to whoever runs the
scenario.

### Conditions beyond one image

A person can set up "this image is visible". The decisions that make a
scenario feel smart need more, and these are what the agent composes:

| Primitive | Does |
|---|---|
| Match | One template in a region, ranked against its look-alikes |
| Read | A number or short text, decoded glyph by glyph from exemplars; ink the reading leaves uncovered makes it unknown, so a glyph missing from the set stops the read instead of being misread. Exemplars are cut with `playlikeme cut-glyphs` from the scenario's own preprocessed output and kept only if every labelled item reads back |
| Find all | Every instance of an element in a region (rows, cards, slots) |
| Collect | Find all across a scroll, de-duplicated by matching, not by position |
| Rank / filter | Order or filter collected items by read values and flags |
| Compare | Values against constants, counters, or each other |
| Remember | Keep a value across frames or states, with a freshness limit |
| Preprocess | Crop, grayscale, colour mask, threshold, scale, blur or invert the frame before a detector; the detector's templates go through the same steps |
| Ask AI | Send a crop, read values or inputs to a model the author configures, with an output schema; the answer is validated against the schema and returned as a typed value with its confidence, and an invalid, unsure or timed-out answer is unknown. Every call is logged with its input and output; a run has a call and cost budget; secrets are never sent. The graph decides what follows, as for any condition |

Every primitive returns a value *and* its confidence. A decision built on a
low-confidence read is refused, not guessed (lessons 1 and 7).

## Nodes

Every condition, action and primitive in a scenario is a **node**. The
built-in ones and the ones authors write follow one protocol, so an author's
node can become a built-in node through a pull request.

### Composition first

For routine needs an author never writes detection code: they describe the
game's screens and decide how to combine nodes and what parameters to give
them (lesson 18). New code is for new kinds of decision, and it always takes
the form of a node. An author's options, in order:

1. **Tune parameters** of the nodes already in the scenario.
2. **Compose** existing nodes differently.
3. **Use or build a composite node** from existing nodes (data, shareable).
4. **Write a custom node** when the decision is genuinely new: something
   no composition of existing nodes expresses. This is a normal, welcome
   step. A well-designed custom node is how the library grows: it can be
   proposed as a core node and accepted into the platform.

The bar for the node library is that a complex, real scenario can be built
entirely this way: every feature it needs comes from general-purpose nodes
and their composition, and none from a node written for that one game.

What is ruled out is code that bypasses nodes: a node that re-implements
anchoring, cropping, thresholds or evidence saving instead of using the
existing nodes for them. The authoring skill holds the agent to this: before writing a custom node it states which existing
nodes it tried and what new decision the node adds.

What makes this possible is that the things bespoke code used to hard-wire
are data:

| Was code | Is now |
|---|---|
| Where an element is | An **anchor** (a positively identified element) plus offsets, regions defined relative to it |
| How sure is sure | Thresholds, variants and look-alikes per detector, set and verified by the tools |
| How to read a value | A reader node with exemplars as data |
| What to do about popups | A global interrupt event with the popup's anchor and its close action |
| How long to wait | A transition timeout |
| What counts as fresh | A freshness limit and a refresh action on a counter |

### Pattern nodes

Most of a complex scenario is a handful of recurring patterns. They are
core composite nodes with parameters, so an author fills them in instead of
re-implementing them:

| Pattern | Parameters |
|---|---|
| **Identify screen** | Anchors that must be present, look-alike screens to rank against |
| **Read field** | Anchor, offset region, reader (digits, text, icon set, colour coverage) |
| **Scan list** | Row anchor, fields per row, scroll region, expected count, de-duplication field, direction policy |
| **Pick best** | Items (from a scan or a grid), rank key, availability flag, minimum, what to do with unreadable items |
| **Try candidates** | Ordered candidates, an action, how to verify it took, how many to try |
| **Commit** | An irreversible action, its preconditions (re-verified on the latest frame), how to verify the result |
| **Wait for value** | Reader, target, freshness limit, refresh action, keep-alive action |
| **Dismiss interrupt** | The interrupt's anchor, its close action, which counters it makes stale |
| **Go to screen** | Target screen, known routes from other screens, recovery route |
| **Cooldown-gated action** | The action, a readiness detector, what to do while it cools down |

Trying the next candidate after an irreversible action timed out is an explicit
choice in the scenario (`retry_after_irreversible`): if the first action lands
late, the retry commits a second time. A timer counts as used only when its
event actually fires, so refusals and re-verification never use it up.

New patterns are added the same way as any core node: when several
scenarios need the same composition, it becomes a pattern node.

### Three kinds of node

| Kind | Made of | Runs where | Shareable in a package |
|---|---|---|---|
| **Core node** | Python in the platform, reviewed | Everywhere | Yes, by reference (id + version) |
| **Composite node** | Existing nodes wired together, stored as data | Everywhere | Yes, as data inside the package |
| **Custom node** (`local.<name>`) | Python in the scenario's own `nodes/` folder, used by that scenario only | Wherever the person trusted the scenario (see Importing) | Yes, as code, asked about at import |

A scenario that needs a core node the app does not have is refused at import
with the release that added it ("needs PlayLikeMe x.y or later").

**A custom node is ordinary Python**, with the person's own rights, as in
ComfyUI. `nodes/__init__.py` imports the modules, whose classes register
themselves as the built-in ones do, under a `local.` id: any other is refused.
A scenario whose nodes do not load, or may not run yet, can still be looked
through and compared, since that never runs them. Each version of a scenario
loads its own copy, so two scenarios may use the same name, and a run takes a
new version's code at its safe point. A change of the code is a change of the
scenario's version. A node that cannot be loaded is reported with its file and
line, and only its own scenario does not run.

**It may bring packages**: `nodes/requirements.txt` is installed, then
`nodes/install.py` is run, if they are there. They go in a folder of the
scenario's own at the end of the import path, not in the engine's environment:
they go with the scenario, and cannot break the engine or another scenario's
run. They are resolved against the versions the engine has.

**The panel shows which nodes are the scenario's own**: `</>` in the title of
each state, any-time event and level 2 node that has one opens its code at its
lines, before and after trusting, and any lines can be asked about. The code
is found and shown by reading it as text, never by running it.

`src/playlikeme/store/node_template/` is a small complete node with its test,
to start from; `playlikeme nodes new` puts it in a scenario, and `playlikeme
nodes test` runs a scenario's own node tests with no game.

### The node protocol

A node is a Python class with a declared contract. The runtime enforces the
contract rather than trusting it.

| Part | Declares |
|---|---|
| Identity | Id (`local.<name>` until accepted, then a core id), version (semver), Klick'r attribution if adapted |
| Kind | `condition` (returns a verdict), `perception` (returns a value), or `action` (acts) |
| Inputs | Typed: frame, region, template reference, number, text, list, counter |
| Parameters | A schema with defaults, ranges, and labels in all five UI languages |
| Outputs | Typed value **plus confidence** for condition and perception nodes |
| Effects | Reads a source, sends input, calls a service over the network, irreversible, needs a lock |
| Repeats | `exact`, `model` or `varying` (see below) |
| Budget | Maximum time per call: milliseconds for a template, seconds for a model or a service |

Rules every node follows:

- **Effects are capabilities, not promises.** A node receives only the
  handles its declared effects allow: a condition node has no input handle
  at all. A built-in node has no undeclared file, network or process access
  either; a custom one is ordinary Python, and the person trusted it.
- **Replayable, not always deterministic** (`model` and `varying` are not
  built yet). Many scenarios detect with a trained model (YOLO) or a vision
  language model (VLM), so a node declares how far it repeats:
  - `exact`: the same frame gives the same answer (template matching,
    reading digits);
  - `model`: a local model, the same up to small differences between
    machines;
  - `varying`: a VLM or a remote service, which may answer differently each
    time.

  The run log keeps every `model` and `varying` answer with its confidence
  and the model's name and version. Replaying a run uses those answers, so an
  incident is reproduced as it happened. A change elsewhere in the graph is
  verified with them too. A change to the node itself (its model, prompt or
  region) is not: the node is asked anew on the marks and recorded frames, a
  `varying` one several times each, and verify reports how often it was wrong
  and how often it disagreed with itself. A frame with no kept answer is
  asked anew or listed as not checked, never counted as passed.
- **A model may confirm a screen**, like a template, once it is measured on
  both kinds of marks. The bar comes from those marks: a confidence a VLM
  states about itself is only a number until then.
- **A model file is data.** Only formats that cannot run code when loaded are
  accepted (ONNX, not a pickled PyTorch file).
- **Confidence is mandatory.** Below the node's declared bar it returns
  "unknown", never a guess. "Not found" is unknown, not false (lesson 2).
- **Perception results are values.** In a list of conditions, a perception
  node's FALSE (for example "no item qualifies") ends the list like any FALSE,
  unless a later condition in the same list reads that result
  (`result.<as>`); then that condition decides. UNKNOWN always ends the list.
  An empty list is never "none qualifies": it says nothing about the screen.
- **No waiting inside a node.** Waits are timeouts on transitions, so the
  scheduler can preempt between nodes (lesson 13). A slow model or service
  runs beside the loop: the graph waits for its answer with a timeout, and
  before acting on it checks that the screen it was asked about is still
  there.
- **Gestures are atomic.** An action node sends input only through the
  backend's gesture calls, which always release what they press.
- **Evidence out.** Every call reports what it looked at (regions, crops,
  scores) to the run recorder, so incidents and the live view show it.
- **Irreversible actions are marked**, and the runtime re-verifies their
  preconditions on the latest frame before calling them (lesson 9).

### From custom node to core node

1. An author writes a custom node in their scenario, usually with their
   agent, and may share it with the scenario.
2. When it proves useful, they open a pull request that moves it into the
   platform's node library. A node pull request includes:
   - unit tests on generic fixtures, with both matching and non-matching
     samples, and the margins they score;
   - a replay test on a fixture recording;
   - parameter labels in all five UI languages and a plain-language
     description for the player's graph preview;
   - the Klick'r header if any of it is adapted.
3. Review checks the contract, the effects, and that the node is general
   rather than tied to one game.
4. On merge it gets a core id and version 1.0.0. Scenarios that used the
   local id are migrated to the core id by a migration of the platform, and become
   shareable.

From then on the node is a compatibility contract (see Compatibility).
Built-in nodes are written against the same protocol, so the protocol is
exercised by the platform's own code first.

## The agent's roles

### 1. Authoring (development time, through MCP)

- Builds the graph, events and modules from recordings.
- **Sets thresholds** so the author never has to: for each detector it
  collects positives and look-alike negatives from the recordings and runs
  Suggest threshold on them, which places the bar between the worst positive
  and the best negative and reports the margin. A thin margin is not hidden; the agent asks for more samples or a
  more discriminating region (lessons 3 and 4).
- Composes complex conditions from the primitives above and states each as
  a hypothesis with evidence, for the author to confirm.

### 2. Repair (after an incident, through MCP)

Reads the incident bundle, proposes a fix as a new draft version, verifies
it on the recordings and past incidents, and waits for approval
(see Alerts).

### Searching a run (through MCP)

`get_step` reads one step; a question about a whole run ("where did this
condition come close to its bar", "every warning in this state") needs a
search. `find_steps` is that search. It only reads.

```
find_steps(run, text?, state?, event?, condition?, level?,
           score_below_bar?, score_above_bar?,
           from_seq?, to_seq?, limit? = 50, cursor?)
```

- **`text` is the panel's log filter**, with the same rules: words split by
  commas, `!word` excludes. The agent and the author asking with the same
  words get the same steps.
- **`score_below_bar` and `score_above_bar` filter by a condition's score
  against its bar**: under the bar by at most the given amount, or over it
  by at most that much. This is how a near miss is found; the panel has no
  near-miss notes (What the engine stores).
- **Each match** gives seq, time, state, event, condition, score / bar and
  level. The answer ends with the number of matches, the steps searched, how
  many of them kept no scores, and a cursor for the next page.
- **What was not kept is said, never taken as a no.** Quiet steps keep no
  scores, and older than 48 h they are only counted (What the engine
  stores). A search by score says how many steps it could not look at.
- **Speed is measured before it is built.** A 10-hour run has over 100,000
  steps. A probe in `spike/` times the search on such a run; if it is too
  slow, the engine indexes scores as it writes the run, and that index gets
  its row in What the engine stores before it is written.
- **The panel's filter does not search by score yet.** Whether it should is a
  panel change: demo first, on its own ticket.

Status: to build.

### The author's marks (through MCP)

The marks the author drew on a template (What the engine stores, Marks) are
the agent's evidence for a bar. The agent sees and manages them as the author
does in the panel, with the same checks: `get_marks(scenario, template,
limit?, include_archived? = true)` lists each with its label, score and bar,
where it came from (a handoff's id, a draft sent back), when, its own frame
ref and whether it is archived; `relabel_mark`, `archive_mark`,
`restore_mark` and `delete_mark` (only an archived one) change them.
`add_mark(scenario, template, frame, box, label, item?)` keeps a new one.

The author only points and says (a marked picture in the composer). Which template it
is about, and whether it should match or only looks alike, is the agent's to
work out: it keeps the box as a mark, says so in the chat, and asks first
when it is unclear. So the panel has no form for adding a mark, and the
composer's marks are never template marks by themselves. Only a recorded
frame can be marked, on a template the live version or a waiting draft has. A
box the template already has a mark on is refused, archived or not, so the
agent never undoes what the author decided about it. The panel lists it with
"Agent" as its source, and the author can relabel, archive or delete it. A label
the agent gives is a proposal for the author to confirm; it deletes only
what is clearly of no use and asks the author otherwise. An open panel
hears each change the agent makes and shows it at once.

Status: built.

### Handing over from the panel

The author writes to the agent in the panel's composer and may point at
things with marks (@圖片N). The composer is plain for the author: the
@圖片N chip, marks cut when they are made, 預覽 and the grey header line
that says where they are. The build formats it for the agent, and the agent
gets only three things: the header line's context, the author's words with
each @圖片N said in place (what it points at, its address, how to read its
picture), and the shared rules.

The handoff is one fixed text in XML sections: `<where>`, `<runtime>`,
`<incident>`, `<install>`, `<images>` and `<verify>` inside `<context>`, then
`<author_request>` and `<rules>`. The
panel builds it, 預覽 shows it as it is, and the daemon stores it as the
handoff's prompt; `get_inbox(id)` gives the agent that prompt
(`get_handoffs`, deprecated, still does). The daemon
only writes in the handoff's id, which the panel cannot know yet.

- **`<where>` is the header line, nothing more.** The place (level and
  selection), the step shown and its state, the run (status sentence,
  which run, past or live; with none, that it has not run, or that it cannot
  before it is trusted), the incident when the handoff is about one,
  the draft being reviewed (`草稿 #9 · 2/5`), and the scenario with its
  live version. There is no section for the current step, the review, why
  a run stopped, the deciding rule or the step's frame: what the author
  wants the agent to look at is marked, and what is marked is in the words.
- **`<runtime>` is what is set on this computer above the scenario.** The window
  size and the page typed in the start box, the other run settings, and the size
  of the frames of the run shown, each beside the scenario's own value and only where the two
  differ; none of it differs, no section. It says that the scenario does not
  have it and is not to be given it unasked. 預覽 shows it like the rest.
- **`<install>` is what the installer printed**, when the packages of the
  scenario's own nodes would not install and the author pressed *Debug* on it.
  It goes with the mark on that failure: taking the chip out takes the section
  out. The engine does not store it, so this is the agent's only copy.
- **A shortcut button only chooses and types for the author.** It adds the same
  mark the author could pick and the words the author could type, in the
  panel's language, then opens the composer with the caret at the end. The mark
  comes first and its words follow it, as an author types (`@圖片1 第 #6
  步卡住：…`). Nothing is sent, and nothing reaches the agent that the composer
  (with 預覽) does not show: no section, field or side list of its own. Today
  these are **Debug with agent** (the stopped step's whole frame, or the whole
  span on an incident, then 「第 #n 步卡住：<reason>。請找出原因並提出修正。」)
  and 「這張其實是…」 in the inspector (the step's whole frame, then 「第 #n
  步這張其實是：<state>」, or 「…其實是過場（正常）」). Three more are about a
  scenario's own code: *Ask AI to look* in the trust bar (words only: read it,
  say what it does and whether anything in it is unsafe), *Debug* on a failed
  install, and *Ask AI* under lines in the code reader. 「這張其實是…」 is
  about the picture on screen when its menu was opened: the words, the mark and
  what was recognised are of that picture's step, also when the run goes on
  meanwhile (the menu stays open). The run's live picture is no step's, so it
  is not offered there: a step or its state is picked first. A step whose frame
  the composer already marks gets no second mark. The agent reads why a step
  stopped, or what it decided, through the mark's address (`get_step`), the way
  it reads anything else the author points at.

- **Each run keeps its own draft, and the draft lives as long as the run.**
  What the composer holds unsent (the words, the incident a Debug with
  agent attached, the marks) belongs to the run on screen. Another run or
  another scenario opens its own draft; coming back brings the first one
  back, and 復原 puts a withdrawn handoff back into its own run's draft. A
  scenario with no run yet has a draft of its own, which goes on into its
  first run. When a run is no longer kept, or its scenario is deleted, its
  draft goes too. Nothing of one run's draft is handed over with another's:
  the daemon refuses an incident of another scenario, and the panel never
  sends one, since the header line (and `<where>`) shows the incident even
  with no run.
- **A frame a draft references is kept as long as its run.** Ordinary
  frames are cleared as a run goes on (by time or count, and by the storage
  limit when the author sets one: What the engine stores); a frame an unsent
  mark points at is kept like a warning's, and none of these, nor Clear now,
  deletes it. The panel tells the daemon when a mark is made (`POST
  /api/frames/keep`, told again after a lost connection), and the daemon
  records it beside the run's frames (`held.json`). It goes with the run. A
  sent handoff copies the frames it names into the queue, so it never
  depends on them.
- **Each mention says where the agent's tools find the thing.** In the
  author's words each @圖片N becomes its kind and its name as the panel
  shows them, then ` · ` and an address the MCP tools take, never
  translated: a scenario path for `get_scenario` (`states.<s>`,
  `states.<s>.events.<e>`, `…conditions[i]`, `…actions[i]`, `…expect`,
  `states.<s>.perceive`, `global_events.<e>`, `on_unknown.<e>`, and
  `global_events, on_unknown` for the Any time lane), `get_step("<run>",
  <seq>)` for a timeline step or a log line, `get_frame("<ref>",
  box=[…])` for a box on a frame, `<ref> at [x, y]` for a point on one.
  A box on the canvas gives its graph box and what it surrounds.
- **A wire is a mark on both levels.** Hovering one outlines it with
  `a ↔ b`; its address is the path of each event it carries (on level 2
  the event, or the state's perceive list), its picture the canvas around
  the point clicked, and clicking it again while marking takes it back.
- **Lines of code are a mark too**: `next_move.py 12–40`, at
  `scenarios/<s>/nodes/next_move.py:12-40 (v3)` with the version they were read
  in, which may have other lines later. Pressing its chip or badge opens the
  reader there again, and says so when that version no longer has them.
- **A frame mark says its step and what the author saw.** On the frame
  viewer a point off the frame's pixels (the border, the letterbox, the
  note) marks the whole frame, 「整張畫面 #N」: `get_frame("<ref>")`, and
  its picture is the whole frame. Every frame mark, a point, a box or the
  whole frame, adds `get_step("<run>", <seq>)` of the step the frame is
  of; ` · shown at #a, frame from #b` when the viewer showed an earlier
  step's frame, ` · frame from another run` for another run's; and
  ` · zoomed in to [x, y, w, h]` (frame pixels) when the viewer was zoomed
  in.
- **A part of the panel says what it is about.** The inspector's header,
  a section, a fact row or an alert: the address of what the inspector
  shows (a state, an event, a level-2 node; `get_step` with nothing
  selected). The title bar's status: `get_status()` and the stop reason.
  Its version chip: `scenario <id> live v<N>` and the pending drafts. The
  breadcrumb: `states.<id>` on level 2, else `scenario <id>`. A part with
  no subject keeps its name only.
- **`<rules>` asks before guessing.** If it is unclear which thing the
  author means or what change they want, ask them in the chat before
  proposing; look into details with get_step / get_frame / identify_frame /
  get_samples, and ask first when that does not tell.
- **除錯 on an incident hands over the whole span, and the author sees its
  head and tail.** The mark (`事故 #a–#b`) stands for the steps from the last
  recognised one to the incident's. Its chip's card and its 預覽 thumbnail
  show only the start (最後認得, green edge) and the end (卡住, red edge) with
  `…` and the steps between, not clickable. Its line says
  `@圖片1（事故 #a–#b · get_handoff_image(<id>, "mark 1") ·
  get_incident("<incident>")）`, and `<context>` gets `<incident id>`: one
  range line (`範圍：#3 最後認得 menu → #4–#9 認不出、重試 → #10 放棄`), then
  one line per step - what it was recognised as or came closest to with
  score/bar, its action and click point (or 沒有動作), and 畫面變了/畫面沒變 -
  identical steps in a row merged (`#8–#9 … 沒有動作 ×2 · 畫面沒變`). Taking
  the chip out takes the block out. The agent gets the span as separate
  pictures, each after its line: the start and end at 960 px, each middle
  frame that changed at 640 px, the click drawn on the copy sent; past 16
  frames the rest are listed by seq for get_step / get_frame. The runner
  records what this needs as it runs (never later, as templates may be re-cut
  since): each step's closest state with its score and bar, each fired
  action's click point, and whether its frame changed (mean absolute pixel
  difference below 1.0 is unchanged); the step that turns unknown keeps the
  last recognised step's frame, a changed unknown frame is kept, and a pause
  on an unknown screen pins the whole spell. A log written before this lacks
  those fields, and the story then leaves them out rather than guess.
- **Each mark has its own picture, and there is no picture of the whole
  panel.** The panel cuts it when the mark is made: a canvas item from
  the canvas, a frame mark from the frame, a part of the panel by drawing
  that element alone. It is sent with the handoff (8 MB at most each).
  `<images>` has one line per mark, `@圖片N: get_handoff_image(<id>,
  "mark N") - <what it shows>`: a crop of frame X, or the marked part of
  the panel as the author saw it. A mark on a frame is served cut from the
  frame itself, the panel's picture standing in when the frame is gone.
  Older handoffs that came with a whole-panel screenshot still list and
  serve it.

### The agent's inbox

Everything the author hands to the agent is an item in one inbox
(`workspace/queue/`, What the engine stores): a handoff from the composer,
or a draft sent back. The panel shows **where each item is**, and what the
author handed in (the words, the marks and their pictures, the header
line); the talk with the agent stays in the agent's chat in VS Code, where
the author can answer. There are no replies, no agent's words and no close
reasons on an item. Status: built (spec `2026-12-22-agent-inbox.md`).

| State | Panel | Means | Reached by |
|---|---|---|---|
| `new` | 未讀 | the agent has not read it | sending, a 重新編寫 included |
| `read` | 已讀 | the agent read it whole, no result yet | `get_inbox(id)`; a listing is not reading |
| `drafted` | 已提交 · 草稿 N, with 審閱草稿 N opening that draft's review | a draft came of it | `propose_change(item=)`, `restore_draft(item=)`; a draft for the open handoff's incident |
| `ended` | 已結束 | dealt with, no draft | `close_item`, `delete_draft(item=)`; the engine, when a sent-back draft is gone |
| `withdrawn` | 已撤回, or 由 #M 取代 | the author took it back, or a rewrite replaced it | 撤回 in the open item; sending a rewrite of a waiting item |

- **Waiting** is `new` and `read`. The list shows waiting items on top
  (還在等 N), with how to get them taken: `/plm-inbox` 「現在」 and
  `/plm-inbox watch` 「持續」, copied on a click; then the rest newest first.
  Waiting items are never dropped; the rest go 7 days after they were
  dealt with (Settings > Advanced, under 更多: 1–90 days, saved as every
  setting there is, see Saving a setting).
- **A drafted item follows its draft's replacements**, so 審閱草稿 opens the
  draft that waits.
- **Withdraw** is in the open item, on a waiting one, with 復原 in its toast
  and Restore later. Both put it back as it was, `new` or `read`; to hand it
  over afresh the author uses 重新編寫. The agent is refused every action on it ("the author
  withdrew item N"), before anything is written.
- **重新編寫 on any item** copies its words and marks into the composer and
  sends a new item. A waiting original is replaced: withdrawn, 由 #M 取代,
  with no restore of its own, and the agent is refused on it with "replaced
  by item M". Any other original stays and the new item follows it (接著
  #N). The send toast (已交給 Agent，取代 #N · 復原) undoes both; withdrawing
  the replacement later gives the original back too. There is no edit in
  place: an agent may already act on the words it read.
  The new item says where the author is now, but each copied mark keeps the
  address it was sent with, so a step stays the step of the run it was marked
  on. A mark on a part of the scenario is found where that part is now.
- **A draft is sent back from the composer.** The trash (in the review bar or
  the version list) opens it as 退回草稿 N: the same field, keys (Enter a line
  break, Ctrl+Enter sends), marks and 預覽 as any handoff, because the agent
  reads it the same way. Its button is 退回, and saying why is optional. The
  item carries the words, the marks with their pictures, and where the author
  was. What the composer held is set aside and comes back after, as in a
  rewrite; both outlast a reload and a switch to another run of the scenario.
  ← or Esc keeps the draft, with a toast that brings back what was typed, and
  the box folded with nothing written ends it. The send toast's 復原 takes the
  draft back and reopens the composer with the words; with the version list
  open the list stays, and the words wait for the trash. Another scenario on
  screen, or the draft leaving the waiting list, ends it.
- **The author's restore or delete of a sent-back draft** in the archive
  withdraws the waiting item about it.
- **The agent**: `get_inbox` lists what waits (oldest first) and reads one
  whole; `propose_change(item=)` or `close_item` ends it, and the agent says
  in the chat what it did. `/plm-inbox` in each agent runs that procedure;
  `/plm-inbox watch` starts a mailbox only on the author's word (`playlikeme
  inbox watch` under Claude Code's Monitor, `inbox wait` elsewhere, both on
  the long-poll `GET /api/inbox/wait`). When a waiting item is withdrawn or
  replaced, both print a line that tells the agent to stop work on it, and
  for a replaced one which item to take instead. The panel says "Agent 正在聽" while
  one listens (a wait held, and 5 s after; a mailbox killed mid-wait ends
  its wait when its connection closes).

How the panel shows it, as built:

- The inbox button sits left of × in the composer's title bar, with a quiet
  count of waiting items. The list and an open item take the composer's
  place (its unsent words stay); like 預覽, the box first goes up just as
  far as the list needs (from the author's spot too, not saved; not at all
  where it fits, under the title bar at most) and only then does the list
  show, its height gliding. Too little height is handled as 預覽 does, by the
  same rule: the list (or an open item's words) is at most 46 % of the
  window's height, gives way down to 80 px and scrolls. After it the words come back
  first, and then the box goes back where they stood. The rows
  share one grid, so the state dots line up; a long list scrolls. Esc
  steps back one view at a time: an item, the list, the words, then the
  composer closes.
- While the list shows, a filter button (a funnel, the inbox button's kind
  and pressed look) sits left of the inbox button, fading in and out with the
  list, so the inbox button never moves: pressed twice it opens the list and
  goes back; its tip says "只看 <scenario id>", or "顯示全部情境" while
  on. On, the list shows only the items of the scenario on screen and those
  of no scenario, and the group counts follow; switching scenario filters to
  the new one. It only filters: no item changes, and the inbox button's count
  still counts every scenario, as the agent deals with all of them. Nothing
  is hidden silently: while the filter hides any item, dealt with or
  waiting, a quiet line under the list says "其他情境還有 N 個（M 個在等）"
  (no brackets when none of them waits) with 顯示全部, which turns the filter
  off and puts the focus on the first row. The choice is a preference
  of this computer (localStorage `plm.inboxOnlyHere`, as the panel's other
  preferences), never the engine's (demo `plm2-inbox-scope`).
- An open item shows where the author was (from the context it was sent
  with), its words with their mark chips, and the pictures that came with
  it. 審閱草稿 N shows while that draft is kept and is of the scenario on
  screen (the review opens drafts of that scenario only); otherwise 草稿 N
  stays as words.
- A rewrite takes the item's incident along only on the scenario on screen
  (the engine refuses another scenario's incident). ← or Esc in a rewrite
  sends nothing, with a toast whose 復原 reopens it as typed; × keeps it.

What the agent meets, as built:

- Every refused action writes nothing. The deprecated `reply_handoff` on an
  item already drafted or ended is taken and writes nothing (the old flow
  ended an item with a draft, then replied); on a withdrawn or replaced
  item it is refused like any action.
- Restoring a withdrawn item rewritten from one that still waits replaces
  that one again; otherwise it follows it.
- A sent-back item ends when its draft or its scenario is gone for good; a
  scenario only set aside (its delete still undoable) leaves it waiting.
  The agent's `restore_draft` or `delete_draft` without `item=` leaves the
  item as it is.
- `get_inbox(id)` on an item already drafted or ended says so instead of
  how to end it. `playlikeme inbox wait` with no engine on the folder says
  so and exits 2; `inbox watch` says when the engine stops and comes back,
  and started again with `--after` it says only what is new.

### 3. Agent runs (using a finished scenario, through MCP)

An agent may run a scenario as a tool: `run_scenario(scenario, inputs,
mode)` starts it, `get_run_output(run)` returns its result. This is for
using a finished scenario, for example to read values out of a system or to
enter a table of rows; debugging still works only from bundles and replays.

- **The author sets the permissions per scenario**: which modes an agent may
  start (replay, observe, safe, live) and whether irreversible actions are
  allowed. The default is replay and observe only.
- **Every agent-started run is visible** in the panel as started by the
  agent, with its inputs (secrets hidden), and the author can hold or stop
  it like any run. The user-first rule applies unchanged.
- **The graph decides, not the agent.** The agent chooses what to run and
  with which inputs; once started, the run is the same deterministic graph
  a person would start, and stops with a readable reason when it cannot go
  on.

### 4. Live correction (milestone 2c, not built yet)

**Live correction is the agent with its changes approved automatically.** It
is a flag, not a third kind of author: its versions are the agent's, marked
`auto-approved`. With a human in the loop, a person approves each change.
With live correction, the agent may pause a run, deploy a changed graph and keep watching it,
as far as the scenario's settings allow. Both use the same path (draft,
verify, go live, version history); only who may go live differs.

It is for authors only: it is set up and reviewed in author mode (see Who it
is for). In player mode a scenario runs as deployed, and an
exception stops it with a reason.

**Running needs only the engine.** A run lasts for days, and the author's IDE
or agent may be closed or updated meanwhile. So the engine itself calls the
AI service, not the author's coding agent, and it is started outside both:
one started in an IDE's terminal, or by the agent, may end with it, and
turning live correction on says so.

While it handles an exception, AI works as a computer-use agent, within the
settings: it judges the screen, acts, and patches the graph. **Stopping is an
action with consequences too.** Where a process already depends on running, a
sudden stop can do more harm than a correction, so the design never assumes
that stopping is the safe answer: it asks the author. In exchange, everything
AI did can be reviewed afterwards.

1. **Pause.** The Runner calls AI on an Unknown state, a timeout, a loop, or
   a failed outcome check, once the graph's own recovery has failed. A
   warning such as score drift may call it too. A confident wrong match
   raises none of the first three, so outcome checks matter here.
2. **Diagnose** from the frame, the recent steps, the expected state and the
   scenario's goal. To get the run going again AI may also act on the
   screen, within the settings. The graph confirms the return to a known
   state; AI never declares it.
3. **Change** the graph as a draft, and verify it on recorded frames.
4. **Deploy** at a safe point, as a version by the agent, marked `auto-approved`.
5. **Watch** a trial period. The success conditions are written down before
   the deploy and judged by the engine, not by AI. The author sets the least
   they must include; AI may add conditions, never remove or loosen one.
   Until the review they are the only check on the change. Held: the version
   stays, marked **not reviewed**. Not held: it is rolled back, and AI tries
   again or asks a person.
6. **Review.** Each correction waits for a person as one item: the frame it
   started from, AI's diagnosis and reason, each action it took with its
   frame, what changed in the graph, the verify and trial results, and what
   happened since. The person keeps it, changes it or rolls it back. An item
   that changed nothing in the graph is there too, to be marked as seen.
   A change not reviewed yet goes on running: switching it off for want of a
   review would be the sudden stop this is meant to avoid. The panel shows
   how many are waiting.

**Everything is a setting, nothing is locked.** The author sets, for each
scenario:

| Setting | Choices | Default |
|---|---|---|
| Live correction | Off, on | Off |
| Changes it may deploy | None (propose only), looks (templates, regions), flow (states, transitions, branches), anything | None |
| Actions it may take on the screen | None, those judged to be undoable, any within the goal | None |
| Rules for single actions | Always allow, always ask, never | No rules |
| Irreversible actions, by AI or on a changed path in its trial | Ask, allow | Ask |
| Actions the judge is not sure about | Ask, allow, never | Ask |
| When nobody answers in time | How long to wait, then: stay paused, go to a state the author named, or let AI go on | Stay paused, and alert |
| When nobody answers about an irreversible action, or one the judge is not sure about (set apart) | Do not take it, or let AI take it | Do not take it |
| Trial period and success conditions | Length, the least the conditions must include | To be set by the spike |
| Limits | AI calls and cost per hour and per day, corrections in a row before it asks a person | To be set by the spike |

- **The settings belong to a person.** AI may suggest a change to them but
  not make it, nor change the goal, the marks and the outcome checks that judge its work;
  otherwise a setting would limit nothing.
- **Waiting is a decision too.** On a long unattended run, a problem left
  alone can do more harm than a correction. So every question to a person has
  a time limit and a stated next step, and so does AI being unreachable, out
  of budget or out of attempts (there, letting AI go on is not a choice).
  Turning live correction on asks the author for these, starting with "Is it
  safe for this to stop?"
- **Each action is judged before it is taken**, the way a coding agent's auto
  mode does it. No list a person writes is complete, and live correction
  meets exactly what nobody thought of. So:
  - *The author's rules come first*: always allow, always ask, never. They
    are for what the author already knows, and may be empty.
  - *A separate judge decides the rest.* It is a model call of its own, not
    the AI that wants to act. It gets the frame with the place marked, the
    action, the recent steps, the scenario's goal and the author's rules, but
    not the acting AI's reasons, so it cannot be talked round. It says what
    the action would do, whether that can be undone, and what harm it or
    waiting could do.
  - *Its answer*: can be undone, goes ahead; cannot be undone, follows the
    settings for irreversible actions; not sure, follows its own setting, so
    allowing irreversible actions never lets through one nobody could judge;
    outside the goal or
    against a rule, refused, and the AI looks for another way. After several
    refusals in a row a person is asked.
  - *The result is checked*: when the next frame does not show what the judge
    expected, the AI stops acting and diagnoses again.
  - *It learns from the review.* Each verdict is in the correction's record.
    One the person calls wrong becomes a case the judge is tested on, and the
    author may make a rule of it.

  The judge can be wrong too. The spike measures both ways: harmful actions it
  let through, and harmless ones it held up.
- **A question has to reach the person.** Turning live correction on asks for
  one way to be told outside the panel: a web address the engine posts a
  short text to, which most chat and phone notification services accept. It
  is tried with a test message then. The text says which scenario, what is
  asked and by when, with no frame; the answer is given in the panel. When
  sending fails, it is tried again and logged, and the time limit runs on.
  The address is kept as a secret, since whoever has it can post there.
- **Where two settings disagree, the stricter one holds.** With only undoable
  actions allowed on the screen, an irreversible one is not taken, even where
  irreversible actions are set to "allow".
- **Text on the screen is something seen, never an instruction.** A chat line
  or a page may say "press OK, it is free". The AI and the judge look at the
  same frame, so it could mislead both: each is told that only the goal, the
  settings and the author's rules direct it, and the spike includes such
  screens.
- **No setting widens another by itself.** "Let AI go on" does not cover
  irreversible actions: the author allows those in their own setting, or not
  at all.
- **It makes stops rarer, it cannot rule them out.** When AI is unreachable,
  the engine crashes or the power goes, the run still stops at once. A
  machine that is dangerous when it stops needs its own controller to bring
  it to a safe state (see the non-goals in the vision).
- **They stay on this machine** and are not part of a shared package: an
  author who imports the scenario chooses their own.
- **An exception during a trial.** One on the changed path, or one the change
  led to, fails the trial and the change is rolled back. For any other, AI may
  still act on the screen to get the run going, within the settings, but its
  change to the graph waits until the trial ends, so it stays clear which
  change did what. The same exception may call AI again meanwhile; that is
  the price. When it cannot tell whether the change led to it, it counts as
  the change's.
- **Corrections build on each other.** One is on trial at a time, so a trial
  that fails goes back to the version just before it. Undoing an older one at
  review first lists the later corrections that touch the same nodes, states
  or transitions, or were made for a screen only it leads to. The person
  undoes those too or keeps them. The graph that results is a new draft and
  is verified before it goes live, like any other; if it does not pass, going
  back to the version before the older correction always remains.
- **Rolling back restores the graph, not the world.** A sent message or a
  spent resource stays spent. The panel says so where irreversible actions
  are allowed.
- **Not reviewed, not shared.** A version that holds a correction nobody has
  reviewed cannot be exported (see The package). A scenario is also shared
  through git, where the engine cannot stop a push: the version's commit says
  "not reviewed" in its trailers, and whoever installs it is told.
- It uses the user's own API key, kept as a secret. Frames are cropped to the source, and the
  user can mark regions to blank out (names, chat). Every call, change,
  deploy and rollback is logged with its reason.

## Version history

Every change to a scenario is a version, whoever made it:

| Field | Content |
|---|---|
| Author | User or agent |
| Approved | By a person, or `auto-approved` (live correction), and then whether a person has reviewed it since |
| Reason | Linked incident, hypothesis or user request |
| Diff | Graph, events, templates, thresholds, parameters |
| Verification | Replay and regression results at the time |
| Run record | Runs, incidents and success rate while this version was live |

The author (and, for imported scenarios, the player) can compare versions, roll back, and pin a version so updates do
not reach it. Run records per version make "did the change help" a
question with an answer.

Under the hood each scenario library is a git repository: graphs and
parameters are diffable text, templates are files, versions are commits.
A shared package is a tagged version.

### Where scenarios live

Scenarios live in one folder, `scenarios/`: the author's own and the ones
installed from others, side by side. Each is a git repository of its own, so
an author commits and pushes a scenario to a repository of theirs, and another
author clones it into their `scenarios/` and carries on from there.

A version is by the person git knows: their `user.name` and `user.email`,
from the scenario's own config or else their global one, so a scenario they
share is credited to them (a GitHub noreply address keeps their email
private). When git knows no one, it is by `PlayLikeMe <playlikeme@localhost>`,
so saving a version never fails for want of an identity. Whether the author
or an agent made it stays in the commit's trailers.

The folder is `scenarios/` in the app's folder (see What the engine stores).

What a scenario recorded is in its own folder, beside the rules it recorded:
`runs/NNNN/` (the log, frames and incidents), and `.plm/` for what this
computer keeps for it (the export cache, its nodes' packages, `state.json`
with its pin, `drafts/` with the drafts' trial results). Where each goes and how it is cleaned up:
What the engine stores. A new scenario's `.gitignore`
(from `store/scenario_template/`) lists the three folders, and before the
engine first writes one of them it adds them to the repository's own
`.git/info/exclude` when missing, with the `__pycache__/` that running its own
nodes makes, so nothing recorded is ever versioned,
whatever the scenario's history; the engine never edits the author's
`.gitignore`.

A scenario goes by its folder's name, and the folder a record is in says whose
it is (owner, 2026-12-24). The record's own folder never repeats the name: a
run is `runs/NNNN/`, an incident `incidents/<seq>-<kind>/`. The API, MCP and
the panel know them by ids that do name the scenario (`<scenario>-NNNN`,
`<scenario>-<seq>-<kind>`): `run_dir`, `incident_dir` and `incident_owner` of
the workspace turn an id into a path and back, and nothing else does. So when
a person renames the folder, its runs and incidents stay, under ids with the
new name. A file inside a record that still says the old name is not asked
whose it is. What is kept outside the folder does not follow: an inbox item
still names the old scenario (the item keeps its own copies of its frames),
and so does the page and window chosen for it in `workspace.json`.

Deleting a scenario deletes its records with it. What is not about one scenario (the
token, `workspace.json`, the log) is in `workspace/` in the app's folder.

A workspace laid out the old way (`runs/`, `incidents/`, `cache/`, `state/`,
`drafts/`, `samples/` at its root, or incidents in a scenario's `incidents/`)
has them moved into their scenarios once, when `serve` starts: by exact name,
so `plm-space` and `plm-space-ship` never take each other's, and an incident
into the run it names (deleted when that run is gone). Runs and incidents in a
scenario's folder that still carry a scenario's name (`<scenario>-NNNN`) lose
it at the same time, whichever name it is; one whose number is taken stays as
it was. A move is a rename within a
disk, across disks a copy checked by size before the original goes. What
names no scenario or run there, or fails to move, stays where it was, is not
read, and is named in the log; a second start moves nothing. Spec:
`docs/superpowers/specs/2026-12-22-records-in-the-scenario.md`.

In a clone, `scenarios/` at its root is the place for it: the folder is in `.gitignore`, so a scenario there is never
part of the PlayLikeMe repository or its pull requests. The repository's own
tests use generic fixtures: small test pages written for the purpose.

### Adding and sharing scenarios from the panel

In this order. Parts 1 and 2 belong to the author panel's pull request; part 3
is planned. Each part that changes the panel is a demo on the board first.

1. **A draft goes live on top of the newest version.** A draft made from an
   older version never undoes what went live after it: its own changes are
   applied to the live version, the result is checked as any draft is, and
   only then does it go live. A waiting draft is shown, compared and verified
   as that result, so what is reviewed is what goes live, and a check made
   before the live version moved no longer counts. Where the two changed the
   same place, or the result does not load, the draft cannot go live: the
   panel says so, and the agent proposes again from the newest version.
2. **New and installed scenarios**, from the scenario list of the run picker:
   - *New* takes a name (and, from schema version 2, the goal; see Scenario
     model) and makes an empty scenario, already a git repository,
     for the agent to build in. Until it has a state it runs only in
     Observe (▶ opens the start box with the other modes greyed, saying
     why): every screen is unknown and that is expected, so the run never
     pauses for it and opens no incident, and it saves a frame whenever the
     screen changes. The author pauses just after the moment a rule is
     about, scrubs back to its frame and hands it to the agent, which cuts
     the first template from it.
   - A scenario's first commit, new or put in the folder by hand, brings the
     files of `src/playlikeme/store/scenario_template/` it lacks: a README
     saying what the repository is and linking back to PlayLikeMe. An
     installed one arrives with its own history and gets nothing added.
   - *Install* takes a git address and clones it into `scenarios/`. Only
     `https` and `ssh` addresses are accepted, and nothing in the repository
     is executed by installing it (custom nodes: see Importing). The main branch may have any name.
   - An installed scenario starts untrusted (see Importing): it does not run
     until the person trusts it.
   - With no scenario at all, the canvas says so and offers both, each
     opening its field in that same list (where the next one is made). The
     title has no status to tell and ▶ has nothing to run. The first scenario
     to appear, made here or put in the folder by hand, is viewed; one the
     viewed scenario's folder leaves, the panel moves to the next, or to
     nothing.
3. **Push and update.** A scenario with versions its remote lacks says how
   many, beside the button that pushes them. Signing in is git's own: the
   panel never asks for or keeps a password. Templates are cut from
   screenshots and can show an account name, so the first push shows every
   image that becomes public. An update from the remote is reviewed as a diff
   before it goes live (see Updates and forks) and needs part 1.

## Prior art

### Klick'r (Smart AutoClicker)

An open-source (GPL-3.0) Android auto-clicker built on image detection
(https://github.com/Nain57/Smart-AutoClicker). PlayLikeMe takes its scenario
model as a starting point.

What it has:

- Scenarios of events (conditions + actions). Trigger events (counter
  reached, timer reached with optional restart, broadcast received) are
  checked before screen events each frame; both run in list order.
- Image conditions with Visible / Hidden, detection area (Exact, In Area,
  Whole Screen) and a tolerated difference. Number, text and colour
  conditions also exist.
- Actions: click (at a fixed position or on the detected condition with an
  offset), swipe, pause, notification, intent, change counter, change event
  state (enable, disable, toggle).
- A live test for conditions and actions, a debug report with a timeline,
  zip import/export of scenarios, and a community discussion category for
  sharing them.

What its users ask for and do not get: variables, conditional jumps and
nested sub-flows (issues #980, #1023), more control over moving events
between scenarios (#1022). Whole-screen detection is the common cause of
slow runs (#1047), detection resolution changes confidence, and some games
block it (an obfuscated build exists for that).

**Decision: a desktop engine that ports Klick'r's engine layer.**
PlayLikeMe does not fork Klick'r as an app: its platform code (accessibility
service, screen capture, overlay, billing) is Android-specific, while phase 1
targets browser games on the desktop with the daemon, MCP server and panel
on one machine. Its engine layer is platform-independent and proven, so it is
ported to Python and reused as far as it fits:

| Klick'r module | Reused as |
|---|---|
| `core/smart/domain` (scenario, event, condition, action, counter models) | The event and condition model inside each state |
| `core/smart/processing` (scenario processor, condition verifier, counters, timers, cooldowns, event state) | The per-frame evaluation of a state's events |
| `core/smart/debugging` (debug engine, recorders, report model) | The basis of incident bundles and run records |
| `core/smart/detection` (template, colour and text matching, scaling) | Reference for the detection primitives, extended with look-alike ranking |

Ported files carry an attribution header (see AGENTS.md and NOTICE.md).
Mobile games come later through an Android emulator backend over ADB, and
importing Klick'r scenario backups is a later feature on top of that backend.

What PlayLikeMe adds on top of that model:

- **A graph of states** in place of enable/disable flow, so the current
  state and the possible next states are always visible.
- **Modules** and **conditions beyond one image** (see Scenario model): the
  complex decisions its users ask for.
- **The agent sets thresholds** from sampled positives and look-alikes,
  with margins, instead of one hand-set tolerance.
- **Hidden is never a state on its own**: it is allowed only alongside a
  positive identification of the screen.
- **Incidents, drift alerts, replay and version history**.
- **Many scenarios with preemption** across scenarios and targets.
- **Learning from demonstration**, and later **live correction**.
- **Sharing with a compatibility check** on import.

### ComfyUI

A node-graph tool for image-generation pipelines, with a large ecosystem of
community custom nodes. PlayLikeMe's node design is close to it, and so are
its risks.

**What we take:**

- **Typed sockets in a visual editor.** Inside a state, an event is a small
  dataflow graph (read field -> compare -> commit). The editor draws it the
  way ComfyUI draws a workflow: typed, coloured connections, and parameters
  as widgets on each node. The state graph is the level above it. So the
  editor has two levels: scenario flow between states, and node wiring
  within a state (see [The full editor](planned/full-editor.md), which comes later if at all).
- **A preview on every node**, so the author sees what each step did to the
  frame, live.
- **Subgraphs as composite nodes**, collapsing wiring into one reusable
  node.
- **Missing-node handling at load.** A scenario that names a node the app
  does not have shows exactly which ones, and which release adds them.
- **The portable release.** The released app is a clone of the repo with its
  own runtime, start and update scripts (see Distribution).

**What we avoid:**

- **Code from strangers.** ComfyUI custom nodes are arbitrary Python
  installed from anywhere, and a malicious one stole users' credentials
  through its dependencies (the 2024 LLMVISION case). Custom nodes are also
  why ComfyUI is worth using, so we allow them, and avoid the silent part:
  code and the packages it brings are installed only after one clear
  question, and most scenarios need none. A good one becomes a reviewed core node.
- **Dependencies in core nodes.** A core node may use only the platform's
  declared dependencies, and adding one is a reviewed platform change. Custom
  nodes may install their own, as in ComfyUI, and can then conflict with each
  other: that is accepted, and theirs to fix.
- **Breakage on core updates.** The node protocol and core nodes are
  versioned compatibility contracts (see Compatibility).

## Compatibility

Players keep scenarios for months and authors share them with people on
older or newer releases, so the platform treats these as public contracts:

| Contract | Rule |
|---|---|
| Scenario schema | Versioned. Every release loads every older schema, migrating it in memory; migrations are tested on stored samples of each old version. A newer schema than the app knows is refused with "needs PlayLikeMe x.y or later", never half-loaded. |
| `.plm` package | Carries its schema and minimum app version; same rule. |
| Detection behaviour | A change that alters scores can silently change what a scenario does. Engine changes run against a corpus of reference scenarios with recordings (generic fixtures), and any changed decision fails the build. `model` and `varying` nodes answer there from kept answers. |
| MCP tools | Additive changes only within a major version; removals and renames go through a deprecation period with the old name still working. Deprecated, still working: `get_samples` (`get_marks`), `get_handoffs` and `reply_handoff` (`get_inbox`, `close_item`; `reply_handoff` still ends the item, its words shown to nobody in the panel). |
| Workspace files | Read by every later release. The inbox's queue lines are additive: what an older release cannot fold it reads as a free handoff or ignores (The agent's inbox, spec `2026-12-22-agent-inbox.md`). |
| Backend interface | Versioned; capabilities are added, never repurposed. |
| Node protocol | Versioned. A node written for an older protocol keeps running. |
| Core nodes | Semver per node. Within a major version: parameters may be added with defaults, never removed or changed in meaning; outputs keep their type. A breaking change is a new major version of the node, and the old one stays available until a migration moves scenarios over. |
| Agent setup files | The MCP config files are rewritten by `serve` in their `playlikeme` entry only; the skill ships with the platform version. |

The app follows semantic versioning. A release that breaks any contract
above is a major version, says so in its notes, and ships the migration.

## Language

The repository (code, docs, commits, agent-facing text) is in English.
The App UI is localised: English, Traditional Chinese, Simplified Chinese,
Japanese, Korean. All UI strings go through translation files from the start; none
are hard-coded.

## Spikes (riskiest first)

0. **Composition coverage**: build one complex reference scenario (list
   scanning, choosing by read values, irreversible commits, interrupts,
   stale counters, recovery) mostly from core and pattern nodes. List the
   custom nodes it needs. Success is that each one adds a genuinely new kind
   of decision, builds on existing nodes rather than re-implementing them,
   and is general enough to propose as a core node.
1. **Guess decisions from a recording**: record a manual run of a simple
   menu-driven loop that contains a choice, segment it into states, and see
   whether the agent can infer the choice rule with evidence and
   alternatives. The author states the real rule afterwards as the answer key.
2. **Recorder in the browser**: capture the author's input inside the page
   (event listeners reported back over CDP) so coordinates are page pixels
   with no DPI mapping; measure how precisely frames and input events align
   in time.
3. **App wakes the agent**: MCP has the agent call tools, so how does an
   "Ask Claude" button trigger a pass (`claude -p` headless, the Agent SDK, or
   the agent polling a queue)?
4. **CDP as a backend**: screenshot rate and latency, whether a covered or
   background window keeps rendering, and whether page input reaches canvas
   games the way real input does.
5. **Preempt and resume**: on the spike 1 recordings, interrupt a run
   with a simulated timed event and check that the suspended scenario
   re-identifies its state and re-enters the graph correctly.
6. **Portability**: does a graph built on one machine pass the Observe check
   on another with a different window size and DPI, and what has to be
   re-cut when the client language differs?
7. **The judge of live correction**: on recorded incidents and prepared
   screens, some with misleading text, how many harmful actions does it let
   through and how many harmless ones does it hold up? Much of live
   correction's design rests on it.
8. **(After phase 1) Background input for native windows**: do desktop game
   clients accept input without taking the real mouse? If not, they share
   the foreground lock and run one at a time.

The lessons behind these decisions are in [lessons.md](lessons.md).
