# Lessons behind the design

Automating a game through screen matching fails in predictable ways. Each
lesson states the general failure and the design decision it forces.

## Perception

**1. An action inherits the error of its detection.** An action is only as
correct as the match it was derived from.
-> Every state is positively identified, searches are bounded to the game
window, and the Runner refuses to act below the bar.

**2. Not finding something proves nothing.** A detector that finds nothing may
simply have missed.
-> The graph has no "not X" conditions. "Unknown" is a state of its own.

**3. A threshold is only as good as the samples behind it.** A bar checked only against
easy negatives, or set without knowing the worst positive, looks safe until
it is not.
-> A detector is ranked against its look-alikes, never trusted on one bar.
Verification always reports the margin over the nearest wrong answer.

**4. Match the distinctive part, not the whole.** Similar-looking elements
share most of their pixels; only the part that differs separates them.
-> Anchor-finding searches for the discriminating region, not the obvious
crop. The agent must show why its choice discriminates.

**5. The UI changes.** Updates and in-game progression alter how elements
render, and a detector can fall below its bar without anything else
looking different.
-> Templates have variants (old and new side by side), and score drift is
an alert before it becomes a failure.

**6. Geometry floats.** Window position, size and content offsets change.
-> Positions are relative to anchors found per frame. Calibration belongs
to the window, not to any one scenario.

**7. Labels need proof, not eyes.** Fine visual differences are easy to
misjudge, and a wrong exemplar turns a refusal into a confident misread.
-> The agent may not assert a value it read off a crop. Labels come from
the user, from identity with a confirmed sample, or from a stated rule.

## Game state

**8. Displayed state can be stale.** What the screen shows is not always
current.
-> Conditions can declare a freshness limit; a value that never moves is
distrusted and re-read through a declared refresh action.

**9. Check immediately before an irreversible act.** Conditions can change
between arriving on a screen and acting on it.
-> Actions are marked irreversible. Their preconditions are re-verified on
the frame immediately before acting, and they never run on an unconfirmed
hypothesis.

**10. Interruptions can appear on any path.** Handling them per call site
always misses one.
-> Screen-level interrupts are global handlers owned by the scheduler, not
branches copied into every scenario.

**11. Keep evidence, then bound it.** Without saved frames, failures are
diagnosed by luck; without cleanup, saved frames grow without bound.
-> Incident bundles and a retention policy from day one.

## Input

**12. Real input is not what it feels like.** Intuitions about natural input
timing and motion are unreliable, and not every input API produces events
the target application sees.
-> Humanised motion is calibrated from the user's own recordings.

**13. The user and the automation may share one device.** Automatic yielding
is needed when the user is present and wrong when they are not, and an
interrupted gesture can leave input in a bad state.
-> Gestures are atomic; pause and preemption happen between gestures.
Background backends let the user keep the device.

**14. Two drivers on one screen corrupt each other.** Nothing in either
output reveals it.
-> Exactly one scenario holds a window's input at a time, enforced by the
scheduler; the agent's probes go through the same lock.

## Process

**15. Running code is not the code on disk.** A long-lived process keeps
the code it started with and can look healthy while running stale logic.
-> The daemon shows which code and graph version each scenario runs. Graph
edits are drafts, replayed, then promoted at a safe point.

**16. Say exactly what a mode does.** A mode named loosely gets assumed to
be safer than it is.
-> Modes are defined by what they may touch: Observe, Safe, Live.

**17. Demonstration beats specification.** Assumptions written down before
trying the real system are rarely right.
-> The user's demonstration is the spec.

## Structure

**18. Bespoke detection code does not scale.** When every new screen element
gets its own detection function, each one re-implements finding an anchor,
cropping relative to it, matching, thresholding and saving evidence, each
slightly differently. A fix in one never reaches the others, and adapting to
a new screen means writing more code instead of describing the screen.
-> Building a scenario is composing nodes and setting parameters. Layout is
data (anchors and offsets), thresholds are data managed by tools, and the
common patterns are ready-made nodes. New code goes into nodes, never
around them: a genuinely new kind of decision becomes a node that follows the
protocol, and a good one becomes part of the library.
