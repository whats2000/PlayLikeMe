# What a run uses that this computer may set: other run settings

Status: built; the demo (`plm2-auto-pause`) was approved on 2027-01-02. It now lives in design.md: Other run
settings, What the engine stores (this computer's settings for a scenario) and the `<runtime>` part of the handoff,
and in ui-data-contract.md (Opening the game's page); those win where they differ.

Changes design.md: "The user comes first" (the wait is "a setting": this says whose, and where),
"Opening the game's page" (more that this computer sets above the scenario),
"What the engine stores" (the `workspace.json` row), and the `<runtime>` part of the handoff.
Changes ui-data-contract.md: a new endpoint, and three names in `runtime`.
It contradicts no chapter. Owner, 2027-01-01 and 02: set at the start only; the agent must always be told; nothing
rarely used between the mode and *Start*; a setting that may need another value in some case is in the panel.

## Who it is for

Whoever runs a scenario, the author or a player, on a computer that is not the one it was tuned on. Today these
values are only in the scenario file, so changing one means editing the author's file, for everyone.

## Which settings

One belongs here when the right value depends on **the computer or the person at it**, not on the scenario:

| Setting | In the scenario file | Default | Here | Why it differs |
|---|---|---|---|---|
| Pause while I play | `settings.resume_after_idle_ms` | 60 s | off (`0`), or 1-120 s | whether a run stops for the person is that person's choice |
| When no new picture comes | `limits.frame_stall_ms` | 5 s | 1-60 s | a slow computer or network |
| When the screen is unknown | `limits.unknown_grace_ms` | 3 s | 1-60 s | pages that load slowly |

The page and the window are set the same way already and stay where they are. How input is humanised, how many
repeats count as stuck and how many recoveries are tried are the author's tuning of the scenario: see "Next".

## The rule

- The scenario's value is the **default**. The schema does not change.
- What is set in the start box goes before it, **on this computer, for that scenario**, and is
  never written into the scenario. Setting the default again, or the button beside the field,
  forgets it, so a later change of the scenario's value is followed again.
- Whole seconds. A scenario's own value may be any other (1.5 s, a day): it still works, the box shows it as it
  is, the slider keeps its range, and it can be gone back to.
- They are read **when a run starts** and hold until that run ends. A new version going live in the
  middle brings its own settings, but not over these. A run carried on after an engine
  restart reads them again.
- With nothing set, a run follows the scenario's values, a new live version's included, as today.
- Not changed: Observe never gives way, a replay has nobody beside it and uses the scenario's own values, *Continue*
  ends the wait at once, and `playlikeme run` on the command line follows the scenario, as it does for the page and window.

## In the start box: "Other run settings"

Every start is the same three acts: pick the tab, pick the mode, press *Start*. These are set once
and rarely again, so nothing of them stands between the three:

- **"Other run settings" is the box's last line, under *Start*,** after the settings' line between groups.
  It is folded each time the box opens, as Settings > Advanced folds what is rarely used.
  Unfolding it, or changing the mode, moves neither the mode nor *Start*, and Tab goes from the mode to *Start*.
- A later setting of this kind is a new row here, never a new place in the box.
- **What is changed is never hidden**: folded, the line says how many settings differ from the scenario
  ("2 changed"), and its tooltip says which and to what. Nothing differs, nothing is said.
- **Each is a row as in Settings > Advanced**: the name, the slider and the number box, and for the pause a switch.
  A change is saved once it is settled and the row says so. A button goes back to the
  default and shows only when there is something to undo.
- *Start*, Ctrl+Enter included, waits for a change being typed or saved. One that could not be saved is said
  in the box's one error place, the group unfolds, and the run does not start.
- In a window too low for it, the unfolded group scrolls inside the box: the mode and *Start* stay in view.
- The group shows in every mode. Observe never gives way, which that row's tooltip says;
  what is set there serves the other modes.

## The agent is always told

An agent that reads only the scenario file would explain a run wrongly, or edit a value that has
no effect here. So whenever a value of this computer differs from the scenario's, all of these say it, with both values:

| Where | What it says |
|---|---|
| A handoff's `<runtime>`, and `runtime.pause`, `.stall`, `.grace`, each `{now, own}` (ms), in its context | "When no new picture comes: stops after 20 s (the scenario's own: ...)" |
| `get_status` and `get_scenario` | the line "set on this computer, above the scenario's own", with these added to the window and page |
| The answer to `propose_change` when the draft changes one of the three in the scenario | that the draft's value will not be used on this computer while its own is set |

Nothing set: none of them says anything. A setting added to the group later is told in the same places. The
plm-authoring skill names them beside the window and the page. These tell about the next run. What a past run
used is in its log's first line: each of the three, and whether it came from `computer` or `scenario`.

## Data

- `workspace.json`: `"run": {"<scenario>": {"resume_after_idle_ms": n, "frame_stall_ms": n, "unknown_grace_ms": n}}`, only
  the ones set, written by the same code path as `launch`.
- `GET /api/scenarios/{id}/run-settings` answers the three in use and `default`, the same three from
  the live version. `PUT` takes any of them; null forgets one. Out of range is 400 with the code `bad_run_setting` and its name.
- The run is given the values when it starts (`RunSpec`), and the runner uses them wherever it reads the
  settings: whether the user is active, both limits, and the words of each reason.

What the engine stores:

| What | Where | Parent | How it goes, and when | Limit |
|---|---|---|---|---|
| This computer's run settings for a scenario | `workspace/workspace.json` (`run`) | the scenario | Set back to the default; or with the scenario, once its deletion can no longer be undone | three numbers a scenario |

A scenario folder removed or renamed by hand leaves its entry. It is dropped at the engine's start when
no folder has that name. `launch` has the same gap today and gets the same cleanup.

## Tests

- Engine, each of the three: this computer's value wins over the scenario and over a version that goes live;
  nothing set follows a swapped version's. A pause of 0 never gives way. A replay ignores them.
- Store: default again forgets; the entry goes with its scenario, is kept while a deletion can be undone,
  and an orphan goes at start. A broken `workspace.json` is refused, never overwritten.
- Agent: each row of the table above, set and not set.
- Panel: the group's fold, count, settling, error and a low window; `runtime` in the handoff; five languages.
- No detection score changes; the reference corpus must pass unchanged.

## Next: the scenario's own settings in the panel (its own demo, not built here)

A value that may need changing in some case is set in the panel, not only by the agent or in the file. The
scenario-wide ones (`settings`, `limits`) have no place there, and `feat/edit-values` sets only what belongs to a state, an
event or a node. Owner, 2027-01-02: **"Scenario settings" in the gear menu, beside "Advanced"**, opening
the same kind of box. It differs from Advanced in what a change does, and has to look it:

- It changes the scenario, for everyone: a change is an unsaved edit in the same bar as the others, saved as a
  draft, verified and taken live. Nothing in it is saved at once. Its title names the scenario.
- It lists every setting that still does something, the seldom changed ones under *More*; not the deprecated ones.
- Where this computer has its own value, the row says that the scenario's is not the one used here.
- It starts when `feat/edit-values` is merged, and uses its fields and its one edit operation.
