# PlayLikeMe vision

This document is the reference for every design trade-off. When a feature
does not serve the goal below, it waits.

## Goal

PlayLikeMe lets people automate software that can only be driven through its
screen (games, and business software without a usable API) with automation
that makes complex decisions **and can be trusted**, without writing
scenario-specific code:

- every action is based on a confirmed detection;
- every stop has a reason a person can read;
- every update of the target software is fixed by re-cutting templates, not
  by changing code.

AI is the means, not the point. It turns a person's intent and a recording
of their work into a composition of nodes, and it keeps scenarios working as
the software changes. **The graph is what makes a process stable.** AI
builds and repairs it, and inside it AI can be a node like any other, as in
ComfyUI: used where a step needs judgement (reading free text, pulling fields
out of an unstructured screen, deciding an ambiguous case). Such a node
returns a typed value that is checked like every other node's; an invalid or
unsure answer is unknown, never a guess; and the graph, not the model,
decides what happens next. Cost and variance then sit only where the author
put an AI node, visible and bounded, and everything else runs the same way
every time.

What PlayLikeMe replaces, for repetitive work, is two things:

- **A general-purpose agent doing the same task again and again**: an AI that
  looks at the screen and works the task out anew on every run, paid for on
  every run, slower than a graph, free to do it differently next time, and
  unable to say exactly why it failed.
- **A script a person built by hand or recorded** (classic RPA and macro
  recorders): expensive to build in a flow designer, and a recording only
  knows where it clicked, not why, so it breaks when the screen changes and
  cannot say where.

PlayLikeMe keeps what each does well and drops the rest. A recording and an
agent build the graph once, with every step tied to a confirmed detection
and every branch a stated decision; the runs are that stable graph, with an
AI node only where a step really needs judgement; and when the software
changes, the agent repairs the graph instead of a person rebuilding it.

Flows either take data out of the software (read values, collect a list,
report what they saw) or put data in (fill a form from a table of rows,
one row at a time). A scenario declares its inputs and outputs, so a person,
another program or an agent can run it like a function.

## What each audience gets

- **Players get trust.** Import, preview, run. When something goes wrong
  the scenario stops safely and says so in plain words.
- **Scenario authors get leverage.** A recording and an agent do the
  tedious and expert parts (states, anchors, thresholds, evidence); the
  author decides the logic of the game or the business process. The agent
  builds; the author adjusts the result in place (a box, a value, a rule), as
  directly as in Klick'r.
- **The platform gets accumulation.** Every good node becomes everyone's
  capability, and every incident becomes a regression test. Knowledge
  compounds instead of every bot starting from zero.

## The role of recordings

Most of a scenario's logic is simple and visible in a recording: which
screens exist, what was clicked, in which order, and usually why. A
recording should get an author most of the way to a working scenario in one
pass, so building one starts from a draft instead of from nothing.

Recordings are also the evidence base: the samples thresholds are set from,
the cases hypotheses are checked against, and the replays changes are
verified on. The author confirms what the agent infers; nothing inferred is
trusted until confirmed.

## Success criteria

1. A complex reference scenario (list scanning, choosing by read values,
   irreversible commits, interrupts, stale counters, recovery) is built
   mostly by composing nodes, and its decisions on recorded frames match a
   known-good implementation.
2. It runs unattended for hours with **zero silent stalls**: every stop has
   a readable reason and an incident bundle.
3. After a game UI change, it is repaired in minutes by re-cutting
   templates, with no code change.
4. A second, similar scenario is built mostly from existing nodes.
5. From a recording, the agent drafts a scenario whose simple logic needs
   no correction, so the author's work goes into the genuinely hard
   decisions.
6. A data-entry reference scenario fills a form on a generic test page from
   a table of rows; stopped in the middle and started again, it enters no
   row twice and reports each row's result.
7. An agent runs a finished scenario as a tool: it passes the inputs, gets
   the declared outputs, and cannot go beyond the permissions the author
   set for that scenario.

## Non-goals

PlayLikeMe automates what a person could do by looking at the screen and
using a mouse and keyboard. It does not:

- bypass, disable or evade anti-cheat systems, CAPTCHAs, bot detection or
  access controls;
- replace an API or page structure the software already offers: where one
  exists, a tool that reads it is more robust than reading pixels;
- read or write game memory, inject code, or intercept network traffic;
- automate player-versus-player play or anything that gives an unfair edge
  over other players;
- automate real-money trading or account trading.

Humanised input exists for reliability (some games only accept input that
behaves like a real pointer), not to disguise automation. Automating a game
can still break its terms of service; the app says so, and the decision
stays with the user.

## Milestones

| Milestone | Delivers | For |
|---|---|---|
| **1. Trustworthy engine** | Node protocol, core and pattern nodes, CDP backend, state-machine runner, incident bundles, author web panel with live status, evidence and in-place adjustments (redraw a box on the frame, change a value, turn a rule on or off, test one node), MCP for the author's agent, one scenario per window. The reference scenario runs. | Authors |
| **1b. Capture and input modules** | A target, its capture and its input as separate modules that register themselves, so a new device is added as a module; OS window capture for frames fast enough for real-time games, checked pixel for pixel before it is trusted; pointer moves without a click and held keys. Planned: [capture-input-modules](planned/capture-input-modules.md). | Authors, players |
| **2. Recording-assisted authoring** | Recorder, segmentation into states, action alignment, the agent's draft scenario and hypotheses, confirmation in the panel. | Authors |
| **2b. Inputs, outputs and agent runs** | Typed inputs and data tables with per-row state and resume, a type-text action, secret inputs kept out of logs and frames, declared outputs and a run result, an Ask AI node with a checked output schema and a per-run budget, `run_scenario` and `get_run_output` for the agent under per-scenario permissions, the data-entry reference scenario. | Authors, teams automating business software |
| **3. Many scenarios** | Scheduler with priorities, preemption and resume across scenarios and windows. | Authors, players |
| **4. Players** | Packaged desktop app, player mode, `.plm` sharing with import checks, version history UI. | Players |
| **Later** | A full node editor (adding and wiring nodes by hand, preprocessing with previews, live per-node output), only after recording is mature and only if people turn out to need it. Live correction through an AI API, native window backend, Android emulator backend, a shared gallery. | |

Kept from day one, so later milestones do not break earlier work: schema and
protocol versions, translation files for UI strings, Klick'r attribution
headers.

## When a scenario gets stuck

In milestone 1 there is no automatic correction at runtime. A stuck scenario:

1. pauses safely, never guessing its way forward;
2. turns its lane **red** in the panel, with the reason in one sentence;
3. writes an incident bundle;
4. offers **Debug with agent**, which hands the bundle to the author's
   agent through MCP. The agent diagnoses from the evidence and proposes a
   fix as a draft version for the author to approve.

Correcting the run automatically, while it runs, is future work.
