# A limit on a run's record

Status: planned, not approved for building. Part of [the design](../design.md).

To settle before it is built: "built in, not a setting" below contradicts the
owner's later rule that every cleanup limit can be changed in the panel under
Settings > Advanced (`../superpowers/specs/2026-12-22-probe-and-frame-retention.md`).

A run's whole record has a limit in time, its newest 7 days.
People ask whether it is stuck now and what went wrong while they were away, a
weekend at most; an error from weeks ago is hardly ever opened. So it is built
in, not a setting. Nobody has to restart a run to keep it small:

- The run is never stopped or slowed by it. Steps, frames, warnings, errors and
  incident reports all go by the same limit, in the background, so that nothing
  left points at something gone.
- What is older is only counted: the time the run has taken, its totals, and how
  often each kind of error came, on which screen.
- The clock is the newest step, not today: a run that has stopped loses nothing
  more, however late somebody looks. A run stuck on an error has it as its newest.
- The timeline must go on working. The strip, ⏮ and the log begin at the oldest
  step kept, and the run's length still says all of it. A part being looked at
  stays on screen when its time passes, until the author moves; a step that is
  gone, from a link or a handoff, is said to be gone and not replaced by another.

It matters only for runs longer than a week. The 48 hours kept in full, and the
number of runs kept, stay as they are.
