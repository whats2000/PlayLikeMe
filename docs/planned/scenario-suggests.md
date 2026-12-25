# The author plays, the scenario suggests

Status: planned, not approved for building. Part of [the design](../design.md).

In Observe mode the Runner already works out which event it would fire and
sends nothing. Two uses build on that:

- **Guide**: for someone who wants to play by hand. The scenario only
  suggests the next action (where to click, which way to drag); the player
  acts or does something else. It moves on because it recognises the next
  screen, not because it saw the click, so ignoring a suggestion is never an
  error: it suggests again from wherever the player is.
- **Compare**: the player's input is recorded and set beside what the
  scenario would have done. Agreement over many steps is the evidence for
  switching to Safe or Live; a step where they differ is a correction, kept as
  a demonstration. The suggestion is shown only after the player has acted: a
  player who sees it first tends to follow it, and the agreement means nothing.

Missing today:

- Actions do not run in Observe mode, so the counters and flags they set never
  change, and a suggestion that depends on them drifts. Updating them when the
  rule holds would be wrong: until the player acts it holds on every step, and
  a counter would climb each time. So a suggested event's counters and flags
  are applied **only once the run reaches the state the event expects**; if the
  player goes elsewhere they are not. An event that declares no expected state
  needs its own rule (leaving the current screen is one candidate).
- The player's input is not recorded; only how long they have been idle is
  known. Compare needs its kind and place, recorded only with the player's
  consent and only inside the game.
- The panel is beside the game, so the eyes go back and forth and a
  suggestion may come late. Drawing over the game page itself is a separate
  decision, as it puts something of ours into that page.

A difference between the player and the scenario says one of three things, and
each changes something else:

| Difference | Means | What it would change |
|---|---|---|
| Acted on another thing | A different decision | The event's conditions |
| Same thing, another place, path or speed | A different way of operating | How the action node carries it out |
| Acted sooner or later | A different pace | The delays |

One pass proves nothing. Over many, the player's way must do measurably better
(success, time to the next screen) before a change is proposed, and the author
approves it.

Compare comes with recording (step 1 of
[Who demonstrates](who-demonstrates.md)). The panel's marks are shared: a
solid mark is what was done, a dashed one what would be done.
