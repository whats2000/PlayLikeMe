# PlayLikeMe vision

This document is the reference for every design trade-off. When a feature
does not serve the goal below, it waits.

## Goal

PlayLikeMe lets people build game automation that makes complex decisions
**and can be trusted**, without writing scenario-specific code:

- every action is based on a confirmed detection;
- every stop has a reason a person can read;
- every game update is fixed by re-cutting templates, not by changing code.

AI is the means, not the point. It turns a person's intent and a recording
of their play into a composition of nodes, and it keeps scenarios working as
games change.

## What each audience gets

- **Players get trust.** Import, preview, run. When something goes wrong
  the scenario stops safely and says so in plain words.
- **Scenario authors get leverage.** A recording and an agent do the
  tedious and expert parts (states, anchors, thresholds, evidence); the
  author decides the game logic. Anything the agent does, the author can
  also do or change by hand in a node editor that is as easy to pick up as
  Klick'r.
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

## Non-goals

PlayLikeMe automates what a person could do by looking at the screen and
using a mouse and keyboard. It does not:

- bypass, disable or evade anti-cheat systems;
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
| **1. Trustworthy engine** | Node protocol, core and pattern nodes, CDP backend, state-machine runner, incident bundles, author web panel with live status, evidence and a node editor (add nodes by drawing boxes on the frame, preprocessing with previews, live per-node output), MCP for the author's agent, one scenario per window. The reference scenario runs. | Authors |
| **2. Recording-assisted authoring** | Recorder, segmentation into states, action alignment, the agent's draft scenario and hypotheses, confirmation in the panel. | Authors |
| **3. Many scenarios** | Scheduler with priorities, preemption and resume across scenarios and windows. | Authors, players |
| **4. Players** | Packaged desktop app, player mode, `.plm` sharing with import checks, version history UI. | Players |
| **Later** | Live correction through an AI API, native window backend, Android emulator backend, a shared gallery. | |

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
