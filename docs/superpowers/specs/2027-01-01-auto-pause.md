# Whether a run gives way to the author is set on this computer

Status: waiting for the demo (`plm2-auto-pause`) to be approved. No code before that.

Changes design.md: "The user comes first" (the wait is "a setting": this says whose, and where),
"Opening the game's page" (a second thing this computer sets above the scenario),
"What the engine stores" (the `workspace.json` row), and the `<runtime>` part of the handoff.
Changes ui-data-contract.md: a new endpoint, and `runtime.pause`.
It contradicts no chapter. Owner, 2027-01-01: set at the start only, and the agent must always be told.

## Who it is for

Whoever runs a scenario, the author or a player. Whether a run stops for the person at the computer, and for
how long, is that person's choice. Today it is only `settings.resume_after_idle_ms` in the
scenario file, so changing it means editing the author's file.

## The rule

- The scenario's `settings.resume_after_idle_ms` stays as it is and is the **default**
  (60000 when not written). The schema does not change.
- What is set in the start box goes before it, **on this computer, for that scenario**, and is
  never written into the scenario. Setting the default again, or the button beside the field,
  forgets it, so a later change of the scenario's value is followed again.
- `0` means the run does not give way. Otherwise 1–120 whole seconds. A scenario's own
  value may be any other (1.5 s, 5 minutes): it still works, is shown as it is, and can be gone back to.
- It is read **when a run starts** and holds until that run ends. A new version going live in the
  middle brings its own settings, but not over this one. A run carried on after an engine
  restart reads it again.
- With nothing set, a run follows the scenario's value, a new live version's included, as today.
- Not changed: Observe never gives way, a replay has nobody beside it, *Continue* ends the wait
  at once, and `playlikeme run` on the command line follows the scenario's value, as it does for the page and
  window.

## In the start box: "Other run settings"

Every start is the same three acts: pick the tab, pick the mode, press *Start*. This is set once
and rarely again. So (owner, 2027-01-02) nothing rarely used stands between the three, and the box gets one place for
such settings:

- **"Other run settings" is the box's last line, under *Start*,** after the settings' line between groups.
  It is folded each time the box opens, as Settings > Advanced folds what is rarely used.
  Unfolding it, or changing the mode, moves neither the mode nor *Start*, and Tab goes from the mode to *Start*.
- **It is for what a run uses, this computer may set above the scenario, and is seldom changed.** A later one is
  a new row here, never a new place in the box. It holds one for now. The page, the window and the port stay
  where they are.
- **What is changed is never hidden**: folded, the line says how many settings differ from the scenario
  ("1 changed"), and its tooltip says which and to what. Nothing differs, nothing is said.
- **The setting, "Pause while I play", is a row as in Settings > Advanced** (the storage limit's): a switch, and with
  it on the slider and the number box. A change is saved once it is settled and the row says so.
  A button beside the switch goes back to the default and shows only when there is something to undo.
- *Start*, Ctrl+Enter included, waits for a change being typed or saved. One that could not be saved is said
  in the box's one error place, the group unfolds, and the run does not start.
- The group shows in every mode. Observe sends no input and never gives way, which the row's tooltip says;
  what is set there serves the other modes.

## The agent is always told

An agent that reads only the scenario file would explain a run wrongly, or edit a value that has
no effect here. So whenever this computer's value differs from the scenario's, all of these say it, with both values:

| Where | What it says |
|---|---|
| A handoff's `<runtime>`, and `runtime.pause` `{now, own}` (ms) in its context | "Pause while the author plays: goes on 5 s after they stop (the scenario's own: …)" |
| `get_status` and `get_scenario` | the line "set on this computer, above the scenario's own", with this added to the window and page |
| The answer to `propose_change` when the patch changes `settings.resume_after_idle_ms` | that the draft's value will not be used on this computer while its own is set |

Nothing set: none of them says anything. A setting added to "Other run settings" later is told in the same places. The plm-authoring skill names it beside the window and
the page. These tell about the next run. What a past run used is in its log's first line:
`resume_after_idle_ms` and whether it came from `computer` or `scenario`.

## Data

- `workspace.json`: `"pause": {"<scenario>": <ms>}`, written by the same code path as `launch`.
- `GET /api/scenarios/{id}/pause` answers `{"resume_after_idle_ms": n, "default": n}`, the default from
  the live version. `PUT` takes `{"resume_after_idle_ms": n | null}`, where null forgets it. Out of
  range is 400 with the code `bad_pause`.
- The run is given the value when it starts (`RunSpec`), and the runner uses it in both places
  that read the setting: whether the user is active, and the words of the waiting reason.

What the engine stores:

| What | Where | Parent | How it goes, and when | Limit |
|---|---|---|---|---|
| This computer's wait for a scenario | `workspace/workspace.json` (`pause`) | the scenario | Set back to the default; or with the scenario, once its deletion can no longer be undone | one number a scenario |

A scenario folder removed or renamed by hand leaves its entry. It is dropped at the engine's start when
no folder has that name. `launch` has the same gap today and gets the same cleanup.

## Tests

- Engine: the override wins over the scenario, over a version that goes live, and 0 never gives way.
  Nothing set follows a swapped version's value.
- Store: default again forgets; the entry goes with its scenario, is kept while a deletion can be undone,
  and an orphan goes at start. A broken `workspace.json` is refused, never overwritten.
- Agent: each row of the table above, set and not set.
- Panel: the start box's fold, settling, error and Observe; `runtime.pause` in the handoff; five languages.
- Detection is untouched; the reference corpus must pass unchanged.
