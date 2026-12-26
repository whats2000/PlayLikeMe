# Probing a new scenario, and keeping frames by time

Status: built. It now lives in design.md: What the engine stores (the ordinary and
protected frames rows and the runs kept) and Adding and sharing scenarios from the
panel (a scenario with no states runs in Observe), with the settings and the whole
frame rule in ui-data-contract.md (Frame retention); those win where they differ.

## Who it is for

The author who builds a scenario with an agent. The agent cuts every template from
a frame the engine recorded, at the engine's own size and position: a picture
pasted into a chat is not the same frame. So the agent needs recorded frames of the
real app before it can write the first rule, and of the moment a rule went wrong
before it can fix one.

## What goes wrong today

- **A new scenario cannot run.** One with no states is refused ("has nothing to
  run yet"), so it records nothing, and the agent has no frame to cut the first
  template from. A placeholder state can be built from existing nodes (a condition
  that never holds, plus a long `unknown_grace_ms`), and a probe showed it records
  every change, but every new scenario would need the same boilerplate, two extra
  drafts to approve, and a setting that must be put back by hand, or a real run
  later never pauses on an unknown screen.
- **The frame the author wants is gone.** Authors pause a few seconds after the
  moment that matters, then scrub the replay back to pick the frame that becomes a
  condition. Ordinary frames are the newest 50. While the screen keeps changing,
  each step saves one, and 50 last only seconds.
- **Nothing about cleaning can be changed** without editing files. The newest 50,
  the latest ten of each state, the 200 MB budget are fixed in code; the runs kept
  are a key in `workspace.json`.

## The author's way through

1. Make a new scenario, press ▶. The start box opens the app as usual. Only
   *Observe* can be chosen, and the box says why: the scenario has no states yet.
2. Start, use the app by hand up to the screen the first rule is about. A few
   seconds later, pause.
3. Scrub the replay back to that frame, mark it in the composer, say what it is and
   what should happen there, send.
4. The agent cuts the template and proposes the first state. The author approves
   it. From here on it is the ordinary flow: a run, a pause, a handoff.

## 1. A scenario with no states can observe

- The engine starts a scenario with no states in *Observe*. Other modes stay
  refused with the present reason.
- With no states, every screen is unknown and that is expected: the run does not
  pause for it, and it opens no incident. It saves a frame whenever the screen
  changes, which the present rule already does for unknown screens.
- The panel's ▶ opens the start box for such a scenario. The other modes are shown
  disabled with one short reason. Five languages.
- Once the scenario has a state, everything is as today.

## 2. Ordinary frames are kept by time, or by count

- The author chooses: the frames of the last *N minutes*, or the newest *N
  frames*. Default: 5 minutes.
- Time is counted back from the run's newest saved frame, not from the wall
  clock. A paused or stopped run saves nothing new, so nothing more is deleted
  while the author scrubs, however long they take.
- Each saved frame carries its engine time, so the window can be measured. A run
  recorded before this change has no times: it keeps its frames by the old count.
- What is never deleted stays as it is: a warning's frame, the frames around an
  error, the frames a draft points at.

## 3. A storage limit, only if the author sets one

- No limit is set by default: frames go by the time or count rule alone.
- The limit is for all recorded frames on this computer together (every scenario,
  every run kept), not for one run: the panel shows the total beside it.
- With a limit set, ordinary frames are kept by the same rule until all of them
  reach the limit; then the oldest ordinary frames go first, from any run. Frames that
  are never deleted (warnings, errors, frames a draft uses) count in the total but are
  never trimmed; if they alone pass the limit, the panel says so.
- When the limit cuts into the chosen window, the replay says so where the
  frames stop ("kept up to 14:02 by the storage limit"), never a silent gap.
- Rough size, to show beside the setting: a frame is about 0.7 MB. A run at about
  2 steps a second whose screen changes every step saves about 420 MB in 5
  minutes; a run that saves only on events and new screens, a few tens of MB.

## 4. Settings > Advanced

A new *Advanced* part of the settings menu, for the workspace (it is about this
computer's disk, not about a scenario):

| Setting | Default | Today |
|---|---|---|
| Keep ordinary frames | 5 minutes (or a count) | newest 50 |
| Storage limit for all frames | none | 200 MB a run |
| Latest frames of each screen | 20 | 10 |
| Runs kept for each scenario | 3 | 3, `runs_keep` in `workspace.json` |

- Stored in `workspace.json` beside `runs_keep`. Every key is optional; a missing
  key means its default, so an older workspace reads as before. No schema bump.
- A change applies to the next frame saved, also in a running run, and to older
  runs the next time they are cleaned.
- The panel shows it as a demo on the review board first.

## 5. What the agent is told

In `.agents/skills/plm-authoring/SKILL.md` and the MCP server's instructions:

- To see the real app, ask the author to run in *Observe*, pause at the screen the
  rule is about, and hand that frame over. A scenario with no states can do this
  from the start.
- Never cut a template from a picture outside the engine's recording.

## Not in this spec

- **Saving every screen change in every mode.** In a scenario with states, a
  change on the same screen is not saved, so a popup the scenario missed may have
  no frame. Saving it means encoding a PNG in the run loop on most steps; this
  waits for a measurement of the loop's time, with encoding moved off the loop.
- **The 7-day limit** (`docs/planned/run-record-limit.md`): for runs that go on for
  weeks; it stays planned.

## How it is checked

- Engine: a scenario with no states starts in *Observe* and is refused in the other
  modes; it never pauses on an unknown screen; it saves a frame on each change.
- Frames: the time window keeps what is inside it and deletes what is older; a
  paused run deletes nothing; the count option behaves as today's rule; the
  storage limit trims only ordinary frames, oldest first, and the cut is reported;
  an old run without times keeps its frames by count.
- Settings: a missing key reads as its default; a change reaches a running run.
- Panel: the start box for an empty scenario; the Advanced settings; the replay's
  note where the storage limit cut. Vitest, typecheck, build, e2e.
- Live, on the dev panel: an empty scenario observed, paused, scrubbed back, a
  frame marked and handed over.

## Open questions

1. Should the Advanced settings show how much disk the runs use now?
2. The count option: is a count still useful once time is there, or only time?
