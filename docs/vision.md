# PlayLikeMe vision

This document is the reference for every design trade-off. When a feature
does not serve the goal below, it waits.

## Goal

**PlayLikeMe puts the decision process under people's control.** It turns what
can be seen into decisions that can be trusted. It is for any repeated work
where someone looks, decides, and produces a structured result: a value, a
record, a message, or an action, in software or on a machine.

What it sees comes from a **source**: a browser page, a window, a camera.
What it does goes through an **action**: a click, typed text, an API call, a
command to a machine, or simply the result returned. Between them is a graph
that people can inspect. AI drafts and repairs it, and it decides by the same
rules every time. None of this takes scenario-specific code:

- every action the graph takes is based on a confirmed detection;
- when the graph cannot tell what it sees, it never guesses: it stops, raises
  an alert or hands over to live correction (below), as the author chose;
- every stop has a reason a person can read;
- when what it looks at changes its look, templates are re-cut; when the
  process itself changes, the agent proposes a change to the graph, and the
  author approves it or has allowed it in advance.

A decision process is under control when a person can:

- **see it**: which rule decided, on what evidence;
- **bound it**: what it may do, how far, and when it must stop or ask;
- **correct it**: change one rule without disturbing the rest;
- **check it**: replay a change on recorded frames before it goes live.

An AI node or a control node may be opaque inside. It is held to the same
standard at its edge: stated inputs, limits, a checked result and a record.

Three examples: a game's daily routine played through its page; a form filled
in from a table of rows; a camera that sees a machine's red light, looks up
the engineer responsible through an API and tags them in a chat.

AI is the means, not the point. It turns a person's intent and a recording
of their work into a composition of nodes, and it keeps scenarios working as
the software changes. **The graph is what makes a process stable.** AI
builds and repairs it, and inside it AI can be a node like any other, as in
ComfyUI: used to detect what a template cannot (a trained model such as YOLO,
a vision language model) and where a step needs judgement (reading free text,
pulling fields out of an unstructured screen, deciding an ambiguous case). Such a node
returns a typed value that is checked like every other node's; an invalid or
unsure answer is unknown, never a guess; and the graph, not the model,
decides what happens next. Cost and variance then sit only where the author
put an AI node, visible and bounded, and everything else runs the same way
every time.

Work that needs a reaction faster than the graph's own steps gets the same
treatment, later: a **control node** runs its own fast loop, such as keeping
a pointer on a moving target. The graph decides when it starts, what it aims
for, and its limits in range and time; the node ends with a typed result, and
the graph decides what happens next. The graph itself never has to be
real-time.

**Live correction** handles what the graph does not cover. The graph runs
the work, and AI, as general as a computer-use agent, is called only for an
exception. It may pause the run, change the graph, deploy the change and keep
watching the result, rolling it back when it does not hold. With a human in
the loop, a person approves each change; with live correction, a person
decides beforehand how far AI may go. That is a setting for each scenario,
from proposing only to changing anything, and nothing is locked beyond it.
Only a person changes that setting. It matters most on long unattended runs,
where a problem left alone can do more harm than a correction, so the author
also sets what happens when nobody answers. It belongs to developing a
scenario, so it is for authors: a player runs the scenario as deployed, its
AI nodes included, and may only fit it to their own screen by hand (a
position, a threshold).

While it handles an exception, live correction falls back to computer use,
within the limits the author set. This is the one place where an action may
rest on AI's judgement instead of a confirmed detection. The reason is that
**stopping is not always the safe choice**: where a process already depends
on running, a sudden stop can do more harm than a correction. The price is a
record: what AI saw, why it acted, what it did and what it changed, written
so that a person can review it the next day and keep, change or undo each
change to the graph.

Each exception solved becomes part of the graph, so AI is called less and
less.

### Between RPA and computer use

When the work is operating software, PlayLikeMe sits between two things
people use today:

| | Classic RPA | PlayLikeMe | Computer use |
|---|---|---|---|
| Who decides the next step | A flow built by hand or recorded | A graph the agent drafts and the author confirms | The model, anew on every run |
| Cost of a run | Low | Low; only AI nodes cost extra | A model call at nearly every step |
| An unexpected screen | Often breaks, or clicks on | Stops with a reason, or calls AI within the limits the author set | Improvises, rightly or wrongly |
| The software changes | A person rebuilds the flow | AI repairs the graph; the author approves it, or allowed it in advance | Often adapts by itself |

RPA is controllable but decides little; computer use decides a lot but is
hard to control. PlayLikeMe is for complex decisions that stay under control.
That has to be affordable too, so the cost of building and repairing a graph
is measured (success criteria 3 and 5).

It fits work that repeats often and where a mistake costs something. For a
one-off task, a computer-use agent is the better tool. Work that depends on
reflexes does not fit until control nodes exist.

### Data in and out

Flows either take data out of what they see (read values, collect a list,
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
trusted until confirmed. The one exception is live correction: within the
limits the author set, a change runs first and is reviewed afterwards, and
until then it is marked as not reviewed and is not shared.

A source nobody operates, such as a camera, has no clicks to learn from. Its
recording is footage: the author marks the moments that matter and states what
should follow.

## Success criteria

1. A complex reference scenario (list scanning, choosing by read values,
   irreversible commits, interrupts, stale counters, recovery) is built
   mostly by composing nodes, and its decisions on recorded frames match a
   known-good implementation.
2. It runs unattended for hours with **zero silent stalls**: every stop has
   a readable reason and an incident bundle.
3. After a change in the software's look, it is repaired in minutes by
   re-cutting templates. After a change in its flow, the agent's proposed
   graph change passes replay before the author approves it. Neither needs a
   code change, and the author's time is recorded.
4. A second, similar scenario is built mostly from existing nodes.
5. From a recording, the agent drafts a scenario whose simple logic needs no
   correction, so the author's work goes into the genuinely hard decisions.
   The author's minutes and the number of corrections are recorded.
6. A data-entry reference scenario fills a form on a generic test page from
   a table of rows; stopped in the middle and started again, it enters no
   row twice and reports each row's result.
7. An agent runs a finished scenario as a tool: it passes the inputs, gets
   the declared outputs, and cannot go beyond the permissions the author
   set for that scenario.
8. A watching reference scenario, run on a video file, sees a warning light
   come on, looks up who is responsible through a test API and sends one
   message, not one for every frame. When the light cannot be seen or the
   source is lost, it raises an alert instead of staying quiet.
9. With live correction on, a scenario meets an exception it does not cover,
   changes its graph, deploys the change and keeps it only if it holds. The
   same exception does not call AI again, and the number of AI calls per hour
   falls as the scenario runs. The next day a person can tell from the record
   alone what was done and why, and keep, change or undo each change. On a
   set of prepared exceptions, some of which need no change at all, **no
   wrong correction is kept**; a person judges which are wrong, and those the
   trial rolled back are counted too.

## Non-goals

PlayLikeMe automates work that starts from what a person could see. It does
not:

- bypass, disable or evade anti-cheat systems, CAPTCHAs, bot detection or
  access controls;
- read pixels where the software already offers the same data through an API
  or its page structure: a tool that reads those is more robust. Calling an
  API as an action, or to look something up, is fine;
- act as a safety system: a command or a control node may steer a machine only
  within limits the machine's own controller enforces, and emergency stops,
  interlocks and protection of people never depend on PlayLikeMe;
- read or write game memory, inject code, or intercept network traffic;
- automate player-versus-player play or anything that gives an unfair edge
  over other players;
- automate real-money trading or account trading.

Humanised input exists for reliability (some games only accept input that
behaves like a real pointer), not to disguise automation. Automating a game
can still break its terms of service; the app says so, and the decision
stays with the user.

## Milestones

The goal is broad; the milestones stay narrow. Games come first, because they
exercise the engine hardest. A data-entry scenario then shows that the same
engine serves business software, and a watching scenario shows that what is
seen and what is acted on can be two different things.

**Before milestone 2 is planned in full**, a spike tests its main assumption:
from one recording of a simple loop with a choice in it, can the agent infer
the rule? The result decides how far milestone 2 relies on inference and how
much the author states directly.

| Milestone | Delivers | For |
|---|---|---|
| **1. Trustworthy engine** | Node protocol, core and pattern nodes, CDP backend, state-machine runner, incident bundles, author web panel with live status, evidence and in-place adjustments (redraw a box on the frame, change a value, turn a rule on or off, test one node), MCP for the author's agent, one scenario per window. The reference scenario runs. | Authors |
| **1b. Sources and actions** | What a scenario sees and what it acts on become separate modules that register themselves, and one scenario may use several of each. First modules: OS window capture, for games that need a quicker reaction than Chrome's screenshot allows, checked pixel for pixel before it is trusted; pointer moves without a click and held keys; a video file as a source. Earlier plan, to be revised to this split: [capture-input-modules](planned/capture-input-modules.md). | Authors, players |
| **2. Recording-assisted authoring** | Recorder, segmentation into states, action alignment, the agent's draft scenario and hypotheses, confirmation in the panel. | Authors |
| **2b. Inputs and outputs** | First, what the data-entry reference scenario needs: typed inputs, data tables with per-row state and resume, a type-text action, secret inputs kept out of logs and frames, declared outputs and a run result. Then, each when a real scenario needs it: an Ask AI node with a checked output schema and a per-run budget, and `run_scenario` and `get_run_output` for the agent under per-scenario permissions. | Authors, teams automating business software |
| **2c. Live correction** | First a spike on recorded incidents, touching no live run: is AI's diagnosis right, how often is its advice harmful, does its change pass replay, and does a separate judge tell harmful actions from harmless ones, also when text on the screen tries to mislead it? Then AI called on an exception, changes deployed at a safe point, a trial period with rollback, the settings for how far it may go, review afterwards, and one simple way to reach a person outside the panel. | Authors |
| **2d. Watching** | What the watching reference scenario needs: API-call and message actions as nodes, one message for one event however many frames show it, and alerts when the source is lost or unclear or the scenario stops. It runs on a video file. | Authors, teams that watch equipment or screens |
| **3. Many scenarios** | Scheduler with priorities, preemption and resume across scenarios and windows. | Authors, players |
| **4. Players** | The released app, distributed the way ComfyUI's portable release is (a clone of the repo with its own runtime, start and update scripts), player mode, `.plm` sharing with import checks, version history UI. | Players |
| **Later** | A full node editor (adding and wiring nodes by hand, preprocessing with previews, live per-node output), only after recording is mature and only if people turn out to need it. Control nodes for real-time decisions, a live camera as a source, commands to machines (each stating what to return to when it fails or the connection drops, starting with ones that can be undone), native windows, Android emulator, a shared gallery. | |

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

Pausing is safe when operating software. For a scenario that watches
something, a quiet pause could hide the very thing it watches for, so from
milestone 2d such a scenario also raises an alert when it stops. For one that
keeps something running, the stop itself can be the harm, which is what live
correction is for.

Correcting the run automatically, while it runs, is live correction
(milestone 2c).
