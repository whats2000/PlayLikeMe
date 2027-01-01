# UI data contract

`GET /api/ui/run?scenario=<id>&run=<run|latest>` answers one JSON document
with everything one panel screen needs: the scenario's structure, one run's
steps, the version state and the names of the scenario's memory. The panel
ports against this contract, not against data baked into a demo page.

- `scenario` is required. An unknown scenario is 404.
- `run` is a run id of that scenario, or `latest` (the default): the run going, or
  else the newest run of the version that is live. A run of
  another scenario, or one that does not exist, is 404. With `latest` and no
  such run, `run` is `null`, and `scenario` is the live version.
- Errors are `{"error": "<one sentence>"}`, as everywhere in the API.
- The request needs the token, like every `/api` route (the panel page's
  cookie does).

Every field below is always present. Where the engine does not record a
value, the field is `null`, and the field is listed under [Gaps](#gaps).
Nothing is filled in by guessing.

## Times

`t_ms`, `start_ms` and `end_ms` are the engine's clock, in milliseconds. It
is monotonic and its zero is arbitrary: show differences, never clock times.
A replay keeps time with a fake clock that advances one frame interval per
frame, so a replay's times are **synthetic**: they say in what order things
happened, not how long they took. `run.clock` says which kind a run has.

## Fields

The field column is the path in the document. `[]` is a list; a path under it
describes each element. `{}` is a map whose keys are data (state names, event
ids, memory keys); its values are described in the row. A test reads this
table and checks it against the served document both ways, so a field added
to one and not the other fails the build.

| field | type | source |
|---|---|---|
| `scenario` | object | the version the run last ran (`auth.scenario` at `v<n>`), else the live version |
| `scenario.id` | string | the scenario's id |
| `scenario.name` | string | the scenario file's `name` |
| `scenario.ref` | string | `v<n>` of the version described, or `live` when the run's version is unknown |
| `scenario.version` | int or null | the version number described; null when the run's version is not a known version |
| `scenario.viewport[]` | [int, int] | the recorded view size, device pixels; a run may have another (`run.viewport`) |
| `scenario.states[]` | list | the states, in file order |
| `scenario.states[].id` | string | the state's key |
| `scenario.states[].title` | null | **gap**: the file has no display name for a state |
| `scenario.states[].sketch` | null | **gap**: the file has no picture of a state |
| `scenario.states[].identify[]` | list of nodes | the nodes that identify the state (all must hold) |
| `scenario.states[].identify[].node` | string | node type, e.g. `core.match` |
| `scenario.states[].identify[].params{}` | map | the node's parameters, as written |
| `scenario.states[].identify[].template` | string or null | `params.template` when it is a string, else null |
| `scenario.states[].identify[].as` | string or null | the name the node's result is kept under |
| `scenario.states[].identify[].irreversible` | bool | the node is marked irreversible |
| `scenario.states[].perceive[]` | list of nodes | nodes read once per step in this state |
| `scenario.states[].perceive[].node` | string | as above |
| `scenario.states[].perceive[].params{}` | map | as above |
| `scenario.states[].perceive[].template` | string or null | as above |
| `scenario.states[].perceive[].as` | string or null | as above |
| `scenario.states[].perceive[].irreversible` | bool | as above |
| `scenario.states[].events[]` | list of events | the state's events, in priority order (first that holds wins) |
| `scenario.states[].events[].id` | string | the event's id |
| `scenario.states[].events[].title` | null | **gap**: the file has no display name for an event |
| `scenario.states[].events[].type` | string | `screen` or `trigger` |
| `scenario.states[].events[].operator` | string | `and` or `or` over the conditions |
| `scenario.states[].events[].enabled` | bool | the event is switched on |
| `scenario.states[].events[].cooldown_ms` | int | minimum time between two firings |
| `scenario.states[].events[].conditions[]` | list of nodes | the event's conditions, in order |
| `scenario.states[].events[].conditions[].node` | string | as for nodes above |
| `scenario.states[].events[].conditions[].params{}` | map | as above |
| `scenario.states[].events[].conditions[].template` | string or null | as above |
| `scenario.states[].events[].conditions[].as` | string or null | as above |
| `scenario.states[].events[].conditions[].irreversible` | bool | as above |
| `scenario.states[].events[].actions[]` | list of nodes | the event's actions, in order |
| `scenario.states[].events[].actions[].node` | string | as above |
| `scenario.states[].events[].actions[].params{}` | map | as above |
| `scenario.states[].events[].actions[].template` | string or null | as above |
| `scenario.states[].events[].actions[].as` | string or null | as above |
| `scenario.states[].events[].actions[].irreversible` | bool | as above |
| `scenario.states[].events[].expect` | object or null | the state the event leads to; null when it stays |
| `scenario.states[].events[].expect.state` | string | the target state |
| `scenario.states[].events[].expect.timeout_ms` | int | how long the target may take to appear |
| `scenario.states[].events[].expect.on_timeout` | string | `pause` or `continue` |
| `scenario.global_events[]` | list of events | events checked before every state's own; same shape as a state's events |
| `scenario.global_events[].id` | string | as above |
| `scenario.global_events[].title` | null | **gap**, as above |
| `scenario.global_events[].type` | string | as above |
| `scenario.global_events[].operator` | string | as above |
| `scenario.global_events[].enabled` | bool | as above |
| `scenario.global_events[].cooldown_ms` | int | as above |
| `scenario.global_events[].conditions[]` | list of nodes | as above |
| `scenario.global_events[].conditions[].node` | string | as above |
| `scenario.global_events[].conditions[].params{}` | map | as above |
| `scenario.global_events[].conditions[].template` | string or null | as above |
| `scenario.global_events[].conditions[].as` | string or null | as above |
| `scenario.global_events[].conditions[].irreversible` | bool | as above |
| `scenario.global_events[].actions[]` | list of nodes | as above |
| `scenario.global_events[].actions[].node` | string | as above |
| `scenario.global_events[].actions[].params{}` | map | as above |
| `scenario.global_events[].actions[].template` | string or null | as above |
| `scenario.global_events[].actions[].as` | string or null | as above |
| `scenario.global_events[].actions[].irreversible` | bool | as above |
| `scenario.global_events[].expect` | object or null | as above |
| `scenario.global_events[].expect.state` | string | as above |
| `scenario.global_events[].expect.timeout_ms` | int | as above |
| `scenario.global_events[].expect.on_timeout` | string | as above |
| `scenario.on_unknown[]` | list of events | recovery events tried on a screen no state matches; same shape |
| `scenario.on_unknown[].id` | string | as above |
| `scenario.on_unknown[].title` | null | **gap**, as above |
| `scenario.on_unknown[].type` | string | as above |
| `scenario.on_unknown[].operator` | string | as above |
| `scenario.on_unknown[].enabled` | bool | as above |
| `scenario.on_unknown[].cooldown_ms` | int | as above |
| `scenario.on_unknown[].conditions[]` | list of nodes | as above |
| `scenario.on_unknown[].conditions[].node` | string | as above |
| `scenario.on_unknown[].conditions[].params{}` | map | as above |
| `scenario.on_unknown[].conditions[].template` | string or null | as above |
| `scenario.on_unknown[].conditions[].as` | string or null | as above |
| `scenario.on_unknown[].conditions[].irreversible` | bool | as above |
| `scenario.on_unknown[].actions[]` | list of nodes | as above |
| `scenario.on_unknown[].actions[].node` | string | as above |
| `scenario.on_unknown[].actions[].params{}` | map | as above |
| `scenario.on_unknown[].actions[].template` | string or null | as above |
| `scenario.on_unknown[].actions[].as` | string or null | as above |
| `scenario.on_unknown[].actions[].irreversible` | bool | as above |
| `scenario.on_unknown[].expect` | object or null | as above |
| `scenario.on_unknown[].expect.state` | string | as above |
| `scenario.on_unknown[].expect.timeout_ms` | int | as above |
| `scenario.on_unknown[].expect.on_timeout` | string | as above |
| `scenario.edges[]` | list | one per state event with an `expect` (`ScenarioView.edges`) |
| `scenario.edges[].from` | string | the state the event belongs to |
| `scenario.edges[].event` | string | the event's id |
| `scenario.edges[].to` | string | the expected state |
| `scenario.counters[]` | list | declared counters |
| `scenario.counters[].name` | string | the counter's name |
| `scenario.counters[].default` | number | its starting value |
| `scenario.flags[]` | list | declared flags |
| `scenario.flags[].name` | string | the flag's name |
| `scenario.flags[].default` | bool | its starting value |
| `scenario.collections[]` | list | declared collections |
| `scenario.collections[].name` | string | the collection's name |
| `run` | object or null | the run named, or the latest; null when the scenario has no runs, and for `latest` when `versions.unrun` |
| `run.id` | string | the run id, `<scenario>-<number>` |
| `run.scenario` | string | the scenario id |
| `run.kind` | string or null | `replay` or `live` while this daemon hosts the run; null for a run from an earlier daemon (**gap**: the log does not record it) |
| `run.mode` | string or null | `observe`, `safe` or `live`; null for a run logged by an older daemon |
| `run.viewport[]` | [int, int] | the size of the run's frames, device pixels: the size it was launched at where this computer has one of its own (hosted: as started; ended: its newest frame still kept), else `scenario.viewport` |
| `run.clock` | string or null | `synthetic` for a replay, `engine` for a live run, null when `kind` is null. See [Times](#times) |
| `run.wall_start` | int or null | wall-clock time of the first step, ms since 1970; null when the run has no steps yet |
| `run.wall_end` | int or null | that of the last step |
| `run.wall_estimated` | bool | the run is from a version that recorded no wall-clock time: worked out from its log's last write |
| `run.steps_total` | int | steps the run has taken, those only counted too |
| `run.stretch` | object | which part of the run `steps` holds, see [A long run](#a-long-run) |
| `run.stretch.from` | int or null | wall-clock time it begins |
| `run.stretch.to` | int or null | and ends |
| `run.stretch.whole` | bool | it is the whole run |
| `run.before` | object | what the run had done when the first of `steps` began |
| `run.before.dwell_ms{}` | int | as `run.dwell_ms`; only states reached |
| `run.before.unknown_ms` | int | as `run.unknown_ms` |
| `run.before.waiting_ms` | int | as `run.waiting_ms` |
| `run.before.fired{}` | map of string to int | state to event to the times it fired there (an observe run: would have fired) |
| `run.moves{}` | map of string to int | over the whole run: a state to the next state recognised to how often |
| `run.landed{}` | list of strings | over the whole run: an event to the other states the run was next recognised in after it fired |
| `run.start_ms` | int or null | the first step's `t_ms`; null when the run has no steps yet |
| `run.end_ms` | int or null | the last step's `t_ms`; null when the run has no steps yet |
| `run.duration_ms` | int | `end_ms - start_ms`, 0 without steps |
| `run.status` | string or null | while hosted, the host's status (`running`, `held`, `yielded`, `paused`, `stopped`, `error`); otherwise `stopped` when the last step is `stopped`, else null (the run is not running in this daemon) |
| `run.reason` | string or null | why the run stopped, paused or failed, while hosted; for an unhosted run the reason recorded when it ended (`end.json` beside its log), else the stop reason its log recorded (null for logs written before it was recorded); `not running in this daemon` when `status` is null |
| `run.reasons{}` | map of string to string, or null | `run.reason` in every panel language (`en`, `zh-TW`, `zh-CN`, `ja`), while a hosted run waits (yielded or paused), or is `running` in Observe with the game out of view; null otherwise, and from an older daemon. `run.reason` stays the English sentence; a panel shows `reasons[its language]`, else `run.reason`. The same map is `reasons` on `/ws` items `run` and on `GET /api/status` entries |
| `run.frame_ranges[]` | list of [int, int, bool or null] | `[first step, last step, state]` ranges, in order, covering every step of `run.steps` (positions in that list, inclusive). A step shows its own frame, else the nearest earlier step's. `state` is `true` (kept: that frame's file exists), `false` (cleared: the frame existed and was deleted) or `null` (never had a frame: the step comes before the run's first saved frame, so nothing was cleared; a run that saved no frame at all is `null` throughout). A reader that only tests truthiness, as the field was read before `null` existed, sees `null` as not kept, which is what steps before the first frame always were. It is worked out from the files as the document is read. The panel finds a step's range by binary search and never asks `/frames` for a step in a `false` or `null` range |
| `run.limit_cut` | bool | true when the storage limit (Settings > Advanced) deleted some of this run's frames: its cleared ranges were cleared by the limit, not by the time or count rule. Also at the top of `/api/ui/steps`. See Frame retention |
| `run.steps[]` | list | one per run-log line, in order. A held, paused or yielded run logs one line when its wait begins (a run from an older daemon may repeat that line while it waits); the next line ends the wait |
| `run.steps[].seq` | int | the step number |
| `run.steps[].t_ms` | int | engine time of the step, see [Times](#times) |
| `run.steps[].at` | int | its wall-clock time, ms since 1970 |
| `run.steps[].state` | string or null | the identified state; null when no state matched |
| `run.steps[].fired[]` | list of strings | ids of the events that acted on this step. An observe run acts on nothing, so this is empty there; what would have fired is in `rules` |
| `run.steps[].refused[]` | list of [string, string] | `[event id, reason]` for events whose actions were refused (safe mode) |
| `run.steps[].acts[]` | list or null | every input the step sent, in order, also one sent by an event that then failed or was interrupted: `{event, index, kind, at, to, notches, key}`. `index` is the action's place in the event; `kind` is `click`, `drag`, `wheel` or `key`; `at` and a drag's `to` are `[x, y]` in frame pixels; `notches` (wheel) is positive scrolling down; `key` is the key pressed; a field the kind has no use for is absent. An empty list: it sent nothing (always so in an observe run). Null: logged by an older daemon |
| `run.steps[].would[]` | list or null | an observe run: every input the step would have sent, in the form of `acts`, aimed at the middle of where it may land. Null: a run that acts, or logged by an older daemon |
| `run.steps[].would[].event` | string | the event |
| `run.steps[].would[].index` | int | the action's place in the event |
| `run.steps[].would[].kind` | string | `click`, `drag`, `wheel` or `key` |
| `run.steps[].would[].at[]` | [x, y] or absent | where, in frame pixels (a key has none); `to`, `notches` and `key` are as in `acts` |
| `run.steps[].status` | string | `running`, `expecting`, `paused`, `yielded`, `held` or `stopped` |
| `run.steps[].pause` | object or null | why the run paused on this step |
| `run.steps[].pause.kind` | string | the incident kind, e.g. `unknown_state` |
| `run.steps[].pause.reason` | string | one sentence, in English |
| `run.steps[].pause.reasons{}` | map of string to string, absent on a step logged by an older daemon | `pause.reason` in every panel language (`en`, `zh-TW`, `zh-CN`, `ja`, `ko`). `pause.reason` stays the English sentence; a panel shows `reasons[its language]`, else says the pause kind in its own words and keeps the English sentence for a tooltip |
| `run.steps[].frame` | string or null | frame ref `run/<run>/<frame id>` for `/frames`; only steps that fired, refused, paused or changed state keep a frame, the rest are null |
| `run.steps[].held` | string or null, absent from an older daemon | the run was held or stopped on this line and the step had no frame: what it saw last, a `/frames` ref. Never the step's own frame, so `frame` and `frame_ranges` do not count it. Null once the file is gone |
| `run.steps[].swapped` | bool | a new scenario version took over at the start of this step |
| `run.steps[].version` | int or null | the scenario version the step ran; null when it is not a known version |
| `run.steps[].matched[]` | list of strings | ids of the events that would have fired on a step that acted on nothing (Observe), also where `rules` is null |
| `run.steps[].rules[]` | list or null | the engine's decision record: every event it considered on this step. Served only on eventful steps (the first step, and steps that fired, refused, paused, changed state or swapped) of a run sent whole; null on the others and in a stretch of a longer run, whose record `GET /api/runs/{run}/steps/{seq}` serves on demand |
| `run.steps[].rules[].event_id` | string | the event |
| `run.steps[].rules[].kind` | string | `screen` or `trigger` |
| `run.steps[].rules[].outcome` | string | `fired`, `blocked`, `not_reached`, `cooling`, `disabled` or `error` (`fired` also in observe mode, where nothing acts) |
| `run.steps[].rules[].blocker` | int or null | index of the condition that stopped the event |
| `run.steps[].rules[].conditions[]` | list | each condition the engine checked, in order |
| `run.steps[].rules[].conditions[].index` | int | its index in the event |
| `run.steps[].rules[].conditions[].node` | string | node type |
| `run.steps[].rules[].conditions[].as` | string or null | the result name |
| `run.steps[].rules[].conditions[].check` | string | `true`, `false`, `unknown` or `not_reached` |
| `run.steps[].rules[].conditions[].value` | string or null | the result's value, as text cut to 80 characters |
| `run.steps[].rules[].conditions[].score` | number or null | the first evidence's score |
| `run.steps[].rules[].conditions[].bar` | number or null | the score it had to reach |
| `run.steps[].rules[].conditions[].region[]` | [x, y, w, h] or null | where the first evidence was found, in frame pixels |
| `run.steps[].memory{}` | number | counters, flags and collection sizes after the step, keyed as in `memory_names[].key`; flags are 0 or 1 |
| `run.steps[].reads` | null | **gap**: per-row and per-item reads are not logged; only a condition's cut `value` is |
| `run.steps[].identify` | null | **gap**: identify scores per state (how close each state came) are not logged |
| `run.steps[].lookalikes` | null | **gap**: a detector's look-alike comparison is not logged: the look-alike template, its score and box, the margin the true template must win by, the labels of the pair, and the ranking of true against look-alike |
| `run.dwell_ms{}` | int | time spent in each state: every scenario state (0 if never reached), plus any other state the steps name. Time on step *i* counts from its `t_ms` to the next step's. Waiting steps do not count here |
| `run.unknown_ms` | int | time on steps whose state is null and that were not waiting (an unknown screen) |
| `run.waiting_ms` | int | time on `held`, `paused` and `yielded` steps, whatever their state. `sum(dwell_ms) + unknown_ms + waiting_ms == duration_ms` |
| `run.incidents[]` | list | incident bundles this run wrote: those kept in its folder; a bundle from before runs were recorded is matched on its pause line (see [Gaps](#gaps)) |
| `run.incidents[].id` | string | the bundle id, for `GET /api/incidents/{id}` |
| `run.incidents[].seq` | int | the step it paused on |
| `run.incidents[].kind` | string | the incident kind |
| `run.incidents[].reason` | string | one sentence |
| `run.incidents[].mode` | string or null | the run mode when it happened |
| `run.incidents[].recovered` | bool | a later step of this run ran again (`running` or `expecting`) |
| `run.incidents[].at` | int | its wall-clock time |
| `run.incidents[].near` | string or null | the last state recognised before it |
| `run.incidents[].back` | int or null | the step the run went on with |
| `runs[]` | list of strings | every run id of this scenario, oldest first |
| `run_versions{}` | int or null | run id to the version it ran last, a version taken back by the number it had; null when it is not a known version |
| `versions` | object | `auth.live_state` and `auth.pending` |
| `versions.live` | int | the version running, else the latest |
| `versions.going_live` | int or null | a version waiting for the runner's next safe point |
| `versions.pinned` | int or null | the version pinned, if any |
| `versions.pending` | int | drafts of this scenario waiting for the author |
| `versions.unrun` | bool | the live version has not run: no run is going, there are runs, and none is of it |
| `versions.history[]` | list | `auth.versions`, oldest first |
| `versions.history[].n` | int | version number |
| `versions.history[].author` | object | who made it |
| `versions.history[].author.kind` | string | `author` or `agent` |
| `versions.history[].author.name` | string | their name |
| `versions.history[].reason` | string | why it was made |
| `versions.history[].draft` | int or null | the draft it came from |
| `versions.history[].at` | string or null | when, ISO 8601 |
| `versions.history[].same_as` | int or null | a rollback: the version it repeats (going live with `v<n>` appends a new version with `v<n>`'s content; it names the version first made, never another rollback). A panel shows that version as live and does not list the rollback itself. A rollback written before the field existed is read from its reason (`rollback to v<n>`). Going live with a version already live (by its number or as the one a live rollback repeats) is refused |
| `memory_names[]` | list | one per memory value, in the order counters, flags, collections |
| `memory_names[].key` | string | the key in `run.steps[].memory`: the counter's name, `flag.<name>` or `collection.<name>.count` |
| `memory_names[].name` | string | the declared name |
| `memory_names[].kind` | string | `counter`, `flag` or `collection` |
| `memory_names[].default` | number | starting value (a flag's is 0 or 1, a collection's is 0) |
| `memory_names[].display` | null | **gap**: the file has no display name for memory |

## A long run

With `range_ms`, `GET /api/ui/run` holds only the newest `range_ms` of a run more than one and
a half times as long, and at most 10,000 steps (`stretch.from` says where it really begins).
The first step may be an earlier one: the step whose frame the next one shows, which is also
the one that entered its state. When the run stood still (held, paused, handed over) into the
stretch, the step it waited from comes too, after that one. `incidents`, `dwell_ms`, `moves` and `landed` are still the whole run's.

| Request | Answer |
|---|---|
| `GET /api/ui/steps?scenario=&run=` with `from=&to=` | `stretch`, `before`, `steps` and `frame_ranges` between two wall-clock times |
| ... with `seq=&range_ms=` | `range_ms` around a step |
| ... with `after=&range_ms=` | what came after a step (`stretch` null: nothing). Further back than `range_ms`: the newest stretch instead, and `more` is true |
| `GET /api/ui/overview?scenario=&run=&bucket_ms=&midnight=` | `buckets[]`: `t`, `steps`, `acts`, `refused`, `warns`, `errors`, `shed` per bucket of wall-clock time (one begins at `midnight`, ms since 1970; left out: UTC's); `events[]`: every warning and error, `seq`, `at`, `level`, `kind`, `back` (the step the run went on with, else null) |
| `GET /api/ui/notable?scenario=&run=&before=&limit=` | the steps in which something happened, newest page first, without rules; `next` is the `before` of the page before it, null when there are no more. With `odd=1`, only the steps with a warning or an error |

`ui/steps` also says `steps_total` and `wall_end`. A run with no step yet answers 404 to these.

## Frame retention

A run keeps its frames by one rule, applied while it runs and again when it ends
(and to an older run by rebuilding from its log):

- **Warning** (did not hold up the run: a refusal for any reason but not settling,
  the first step on an unidentified screen, a warning in the trace): that step's frame is always kept (`settings.frames.around_warning`
  more before and after, default 0).
- **Error** (a warning the run could not recover from: a pause, an incident, an
  unknown or unsettled screen that outlasts 5 s): the frames `around_blocking`
  (default 10) before and after are always kept, and every frame in between.
- **Neither** (an ordinary frame): those of the last `frames_keep_minutes` (default 5)
  stay, counted back from the run's newest saved frame's engine time, not the wall clock
  (a paused or stopped run deletes nothing); or, with `frames_keep_by: "count"`, the
  newest `frames_keep_count` (default 300). A run recorded before frames had times keeps
  its newest 50. The latest `frames_per_screen` (default 20) frames of each state stay
  as well. A near miss (a score just under its bar) is neither: it keeps no crop and
  does not keep the step's frame.

Pinned frames (a warning's, those around an error) are never deleted, not even by
the storage limit or Clear now, which only delete ordinary frames. A step whose frame was
deleted reads as cleared in `run.frame_ranges`; `run.limit_cut` (bool, also in
`/api/ui/steps`) is true when the storage limit deleted some of the run's frames
(`limit_cut.json` beside them), so the panel says the limit cleared them.

The settings are workspace.json keys beside `runs_keep`, all optional (a missing or
unusable value reads as its default, one out of range is clamped):

| Key | Range | Default |
|---|---|---|
| `frames_keep_by` | `"time"` or `"count"` | `"time"` |
| `frames_keep_minutes` | 1–120 | 5 |
| `frames_keep_count` | 50–5000 | 300 |
| `frames_per_screen` | 5–100 | 20 |
| `frames_limit_gb` | 1–500; absent: no limit | absent |
| `runs_keep` | 1–20 (a larger one written by hand is read as it is) | 3 |
| `inbox_keep_days` | 1–90 | 7 |

A change reaches a running run on its next saved frame and finished runs on the next sweep.
With a limit, once all runs' frames together pass it, the oldest ordinary frames (by file
time, of any run, live ones included) go first until they are under it. The daemon sweeps
after each run ends, every 30 s while a run is live, and after a settings change.

| Request | Answer |
|---|---|
| `GET /api/settings/frames` | `{keep_by, keep_minutes, keep_count, limit_gb, per_screen, runs_keep, inbox_keep_days}` (`limit_gb` null: no limit) |
| `PUT /api/settings/frames` | any of those keys; the full object back, with `inbox_cleared`: how many inbox items the change cleared (0 for none; an engine before 2026-12-26 leaves it out). A value out of range or an unknown key: 400, `code: "range"`, nothing changed |
| `GET /api/frames/usage` | `{used, protected, free, total, rate}`: bytes all runs' frames take, of which pinned or held (never cleared), the disk's free and total bytes, and frames saved a second over the last minute |
| `POST /api/frames/clear` | deletes every ordinary frame of every run now: `{freed: bytes}` |

`frames.usage` on `/ws` carries the same body as `GET /api/frames/usage`, after each sweep
and each Clear now.

- **Held by a draft**: an ordinary frame an unsent mark in the composer points at is
  kept like a pinned one, for as long as its run. The panel sends the frame refs when
  the mark is made: `POST /api/frames/keep` `{refs: ["run/<run>/<frame>", …]}` answers
  `{kept: n}` (refs of another kind, frames already gone and runs not kept are left out;
  `refs` that is not a list of strings is a 400). The daemon adds them to `held.json`
  beside the run's frames, which the run reads before it deletes anything. Nothing
  releases them: they go with the run.

A run's steps are kept in `run.db` beside its frames. Steps more than 48 hours older than
the newest are thinned: one in which nothing happened (no input, nothing fired or refused,
no change of state, no frame) is only counted, and another keeps its row without decisions
and values. The 5 minutes either side of an error and the 10 steps either side of a warning
stay whole, up to 200 MB a run. A run from an older version (`log.jsonl`) is converted the
first time it is read; its log stays.

A stop is told as soon as the loop has ended (`run` on `/ws`). The last steps may
still be on their way to disk then (`written` is false on that item): they follow as
`step` items, and a `written` item (`scenario`, `run`) says the run is all there and its
frames are swept. Read the run again then, not before.

Runs go by count alone: the newest `runs_keep` (default 3) of a scenario, plus any run
in progress. A handoff protects no run. When it is sent it copies every run frame it
names (its marks' frames and any `run/<run>/<frame>` in its words or context) into its
own storage beside the queue (`queue/frames/<id>/`), and a frame ref whose run is gone
reads from that copy (tools, `get_handoff_image`, `get_frame`). Inbox items clean up after
themselves (design.md, What the engine stores): every waiting item (`new`, `read`) stays, and
the rest go `inbox_keep_days` (default 7) after they were dealt with, each with its files and
queue entries; a withdrawn one keeps its files until then (spec
`2026-12-23-inbox-time-limit.md`). The daemon tidies them at start, after each inbox change
and after a settings change. The
routes are in The agent's inbox.

## The agent's inbox

Everything the author handed to the agent (design.md, The agent's inbox). Nothing here marks an
item read: only the agent's `get_inbox(id)` does.

`GET /api/inbox` answers `{items, waiting, unread, listening}`: the items kept, the waiting ones
(`new`, `read`) first, then the rest newest first; how many wait and how many of those are not
read; and whether a mailbox listens. Each item:

| field | meaning |
|---|---|
| `id` | its number, from the one counter every kind shares |
| `kind` | `handoff` (from the composer) or `returned` (a draft sent back) |
| `state` | `new`, `read`, `drafted`, `ended` or `withdrawn` |
| `added` | when it was handed over (local time, seconds) |
| `scenario`, `incident` | the scenario it is about (or null), and the incident a handoff was about (or null) |
| `note` | a handoff's words, or a returned draft's reason (may be empty) |
| `returned` | a returned item's draft number, else null |
| `marks` | the template marks it carried `{frame, box, label, template}` |
| `context` | the context the panel sent with it (its `marks` are the composer's marks, with their targets), or null |
| `pics` | the mark numbers whose own picture came with it (`GET /api/inbox/{id}/pics/{n}`) |
| `made`, `made_in`, `made_kept` | a drafted item's draft (`draft/<n>`), its scenario, and whether that draft is still kept (a deleted one leaves the number without a review) |
| `replaces`, `follows`, `replaced_by` | a rewrite: the waiting item it replaced, the item it was rewritten from when that one no longer waited, and on a replaced item, the item that replaced it |

The agent's words are never in it (an old `reply_handoff` text stays on its queue line, shown to
nobody).

| Route | Answer |
|---|---|
| `GET /api/inbox/{id}` | one item, as above; 404 when it is not kept |
| `GET /api/inbox/{id}/pics/{n}` | mark `n`'s own picture (PNG); 404 when none came |
| `POST /api/inbox/{id}/withdraw` | `{"ok": true}`: the item is `withdrawn` and the agent is refused on it; a replacing item gives its original back as it was. 409 `not_waiting` when it does not wait |
| `POST /api/inbox/{id}/unwithdraw` | `{"ok": true}`: back as it was (`new` or `read`); a rewrite whose original still waits replaces it again, else follows it. 409 `not_waiting` on an item not withdrawn by the author (a replaced one comes back only through its replacement) |
| `POST /api/inbox/{id}/undo` | the send toast's 復原: as withdraw |
| `GET /api/inbox/wait?after=<id>&timeout=<s>&known=<ids>` | the mailbox's long-poll: `{items: [{id, kind, subject, replaces}], top, withdrawn: [{id, replaced_by}], open}`, at once when there is something to tell, else held until there is, `timeout` seconds pass (default and most 60) or the caller goes away. `items`: the waiting items with a higher id, and any that waits again (restored). `withdrawn`: of the waiting items the mailbox knows of (`known`, comma-separated ids; without it, those up to `after` that wait when the request comes), each one withdrawn, or replaced (`replaced_by`). `open`: every waiting item, for the next request's `known`. `top` is the highest id given, or `after`. A mailbox listens while one is held and 5 s after |

`POST /api/handoffs` takes `rewrites` (the item rewritten, from 重新編寫) and answers `{id}`,
with `replaces` when the original still waited and was replaced; 404 when no such item is kept.
`GET /api/handoffs` and `POST /api/handoffs/{id}/withdraw` keep their older shape for older
panels: only handoffs, their state in the old words (`read` is `seen`, `drafted` and `ended`
are `answered`).

The bus item `{"type": "inbox", "waiting", "unread", "new", "listening"}` is sent whenever an
item is added or changes state (`new`: the added item's id, else null), and when `listening`
changes: true while a wait request is held, and 5 s after the last ends. The `/ws` snapshot
has `inbox: {waiting, unread, listening}`.

## State frames

`GET /api/scenarios/{id}/state-frames` names, for each state, its latest
frame still kept across the scenario's 20 newest runs (a workspace keeps the newest 3 runs of a scenario by default, `runs_keep` in workspace.json), so a state the current
run has not reached still shows what it looks like. The response maps a state
id to `frame` (a `/frames/` ref), `run` and `seq`. States never seen in a
kept frame are absent; unknown screens are not states. A recording's frame
per state is a later source (recordings arrive with milestone 2).

## Opening the game's page

A scenario may declare which page its debug Chrome opens and how large the page area is
(`launch` in the scenario file: `kind`, `url`, `window`; never a command, arguments or a
profile path). It is the default: the author can have one computer open another page or size,
which is kept in its workspace and never in the scenario. The start box shows both as fields
and offers to open them where no debug Chrome is found.

`GET /api/scenarios/{id}/launch` answers what a launch would open for this scenario, from
the version a run would use (the live one; a waiting draft is not used) and this computer's
own choice, every default filled in. An unknown scenario is 404; one that does not load is 400.

| field | type | source |
|---|---|---|
| `kind` | string | the backend that opens it: `chrome` |
| `url` | string or null | the page kept on this computer, else `launch.url` (http or https); null when there is none: a blank tab |
| `window` | [int, int] | the size kept on this computer, else `launch.window`, the page area in CSS px; else the recorded `viewport` divided by `scale` (by 1 when the scenario has none) |
| `default` | object | `url` and `window` without this computer's choice: what "back to the default" gives |

`PUT /api/scenarios/{id}/launch` with `url`, `window` or both keeps them for this computer
(`launch.<id>` in `workspace.json`) and answers what GET then answers. A part left out stays;
null, or the default itself, goes back to the default. A page that is not http or https is
`bad_url` (400), a size that is not two whole numbers from 1 to 16384 is `bad_window` (400);
either way nothing is kept.

`GET /api/scenarios/{id}/run-settings` answers how long the next run waits, in ms: the value set
on this computer, else the scenario's own (the live version's). An unknown scenario is 404.

| field | type | source |
|---|---|---|
| `resume_after_idle_ms` | int | how long after the person at the computer stops the run goes on; 0: it never gives way to them |
| `frame_stall_ms` | int | how long without a new picture before the run stops |
| `unknown_grace_ms` | int | how long on an unknown screen before it stops |
| `default` | object | the same three, the scenario's own |

`PUT` with any of them keeps them for this computer (`run.<id>` in `workspace.json`) and answers
what GET then answers. One left out stays; null, or the default itself, goes back to the default.
Each is whole seconds: 1-120 s, or 0, for the first, 1-60 s for the other two. Anything else is
`bad_run_setting` (400), whose sentence names it, and nothing is kept. They are for the next run:
one going on keeps what it started with.

`POST /api/launch` with `{"scenario": "<id>", "port": <1024-65535>}` opens it in the debug
Chrome on `port`, starting Chrome (on PlayLikeMe's own profile, `chrome-profile/` in the
workspace, detached from the daemon)
when none is there, and sizes the window until the page area measured over CDP is `window`.
It starts no run and sends no input. It answers

| field | type | source |
|---|---|---|
| `port` | int | the port the tab is on: `port`, or the one the profile was already open on |
| `remembered` | bool | always true: the port is kept as `PUT /api/chrome-port` keeps one |
| `targets[]` | list | the page tabs there, as `GET /api/targets` |
| `tab` | string | the id of the tab it opened |

An error is the usual `{"error": "<one sentence>"}` plus `code`, the part a panel words in
its own language: `bad_port` (400), `no_chrome` (503), `port_busy` (409), `profile_open`
(409), `timeout` (504), `launching` (409: another launch is running; the same launch asked
again joins the running one instead). Anything else has no `code`. A refused launch keeps
and changes nothing.

## Tools

Deterministic tools the panel and the agent share; they run the run's own node
code, so a score they report is the score a run gets. Each takes a `frame` ref
(`run/<run>/<frame>`, `incident/<bundle>/<seq>`, or a mark's own frame
`mark/<scenario>/<template>/<frame id>`); a frame no longer kept is 404.

- `POST /api/scenarios/{id}/identify` `{frame}`: one entry per state, `state`,
  `check` and its identify `conditions`.
- `POST /api/scenarios/{id}/test` `{frame, where, params?}`: the condition at
  `where` (`states.<s>.identify[i]`, `states.<s>.perceive[i]`,
  `states.<s>.events.<e>.conditions[i]`, `global_events.<e>.conditions[i]` or
  `on_unknown.<e>.conditions[i]`) and the conditions before it; `params`
  override its parameters for that call only.
- `POST /api/scenarios/{id}/cut` `{frame, box, template}`: `file` (the
  template's next file), `box`, `region` (the box grown by 8 px) and `png`
  (base64). Nothing is written; propose it as a draft.

Each condition entry has `where`, `index`, `node`, `as_`, `check`, `value`,
`score`, `bar` and `region`, as the run log writes them.

## What the approved demo reads, and where it comes from

The approved panel demo reads the following. Each item is served by this
document, served by another route, or a gap.

| the demo reads | source |
|---|---|
| state list, order, which state is current | `scenario.states[]`, `run.steps[].state` |
| a display name per state and per event | gap: `title` is null; show the id |
| a small sketch per state | gap: `sketch` is null; the real frame is at `run.steps[].frame` |
| identify detectors per state, negated ones | `scenario.states[].identify[]` (a negation is a node's own parameter) |
| events per state in priority order, trigger vs screen, conditions, actions, target | `scenario.states[].events[]` |
| events that apply on every screen, and recovery on unknown screens | `scenario.global_events[]`, `scenario.on_unknown[]` |
| edges between states, and counts per edge | `scenario.edges[]`; counts are counted from `run.steps[].rules[]` (outcome `fired`) or `fired[]` |
| a label per condition (requirement and what was seen) | node type and `params{}`; seen value from `rules[].conditions[].value` and `check` |
| which condition blocked each event on a step | `run.steps[].rules[].blocker` and `conditions[].check` (eventful steps; others through `GET /api/runs/{run}/steps/{seq}`) |
| a detector's look-alike comparison (look-alike template, score, box, margin, labels, true vs look-alike ranking) | gap: `run.steps[].lookalikes` is null |
| detector scores and thresholds, boxes on the frame | `rules[].conditions[].score`, `bar`, `region[]` |
| per-row reads on a list screen | gap: `run.steps[].reads` is null |
| how close each state came on an unknown screen | gap: `run.steps[].identify` is null |
| step number, time, timeline | `run.steps[].seq`, `t_ms`, `run.start_ms`, `run.end_ms` |
| clock time of day for a step | gap: `run.wall_start` is null; replay times are synthetic |
| spans where the run waited for the user | steps with `status` `yielded` or `held` (`yielded` in Observe: the game was out of view) |
| fired and refused events per step | `run.steps[].fired[]`, `refused[]` |
| waiting for an expected state | `run.steps[].status` `expecting` |
| memory values after each step, and their names | `run.steps[].memory{}`, `memory_names[]` |
| dwell per state and share of the run | `run.dwell_ms{}`, `run.unknown_ms`, `run.waiting_ms`, `run.duration_ms` |
| run status, stop reason | `run.status`, `run.reason` (from the log for an unhosted run) |
| unknown-screen marks on the timeline, stuck count, recovered or not | `run.incidents[]` and steps with `state` null and `status` `running` (a waiting step has no state; it is not an unknown screen) |
| the frame the bot saw on a step | `run.steps[].frame` through `GET /frames/<ref>` (null on uneventful steps) |
| what a run going on here sees now | `GET /frames/live/{run}` (optional `?max=<px>`, the longer side): a PNG from the run's memory, saved nowhere, `Cache-Control: no-store`, with the step in the `X-Step` header. 204: it has looked at none yet. 404: the run has ended or is not hosted here. An older daemon answers 404 too |
| what a hold or a stop saw last | `/ws` item `{"type": "held", "scenario", "run", "seq", "frame"}`, after the `step` item of the held or stopped line: `frame` (a `/frames` ref) is that line's `held` in `run.steps[]` |
| incident detail: frames, evidence, trace, feedback | `GET /api/incidents/{id}` |
| live version, going live, pinned, pending count | `versions` |
| version history | `versions.history[]` |
| per-version change lines (each history entry's diff lines) and before/after pictures | gap here: `versions.history[]` has only `reason`; a draft's verify result (`GET /api/scenarios/{id}/drafts`) holds the replay comparison |
| items waiting for review | `GET /api/pending` |
| take back a note handed to the agent (the undo beside "handed to the agent") | `POST /api/inbox/{id}/undo` (The agent's inbox): the item is `withdrawn`, the agent is refused on it, and a replaced original comes back. Only a waiting item can be withdrawn; it keeps its files, and `POST /api/inbox/{id}/unwithdraw` puts it back. The older `POST /api/handoffs/{id}/withdraw` still answers |
| which tab a live run drives | `title` on `/ws` items `run` and on `GET /api/status` entries: the attached tab's title (null for a replay or a run not hosted here) |
| the author's marks on a template | `GET /api/scenarios/{id}/marks/{template}` (A template's marks); the older `GET /api/scenarios/{id}/samples/{template}` still answers in its own shape |
| other runs to pick from | `runs[]`, then `?run=<id>` |
| live changes while a run steps | `/ws` items `step`, `run`, `live`, `pending`. A `step` item carries `scenario`, `run`, `seq`, `t_ms`, `state`, `status`, `fired`, `refused`, `pause` (worded as in `run.steps[]`), `swapped`, `acts`, `would` and `frame`; `t_ms` and `frame` (a `/frames` ref, or null) are those of the step's run-log line, so they match `run.steps[]` once the document is read again (`t_ms` is null if the step wrote no line) |

## Runs and versions

What starts, holds and ends a run, and what makes a version live. A run id not known to
this engine since it started, or a scenario that is not there, is 404.

| Route | Body | Answer |
|---|---|---|
| `POST /api/runs` | `{"scenario", "target", "mode"}`; `mode` has no default | `{"run"}`: the new run's id |
| `POST /api/runs/replay` | `{"scenario", "frames_dir"}`: a folder of PNG images | `{"run"}`: the live version, observing only, over the images in name order |
| `POST /api/runs/{run}/hold` | none | `{"ok": true}`; a run already paused or ended is left as it is |
| `POST /api/runs/{run}/resume` | none | `{"ok": true}` |
| `POST /api/runs/{run}/stop` | none | `{"ok": true}` once it is asked; the end itself comes as `run` on `/ws` |
| `GET /api/scenarios/{id}/versions` | | the versions, oldest first: `n`, `author` (`kind`, `name`), `reason`, `draft` (the draft it came from, or null), `at`, `same_as` (for a rollback, the version it repeats) |
| `POST /api/scenarios/{id}/drafts/{n}/verify` | none | the check's result, also kept on the draft: `draft`, `since`, `samples_checked`, `samples_passed`, `missed`, `look_alike_hits`, `min_margin`, `frames_checked`, `frames_identified`, `changed`, `thresholds`, `skipped`, `proven`, `why_not` |
| `POST /api/scenarios/{id}/go-live` | `{"ref"}`: `draft/<n>` or `v<n>` | the live state; 409 when the draft does not go together with the live version, or the scenario's folder has unsaved edits |
| `POST /api/scenarios/{id}/pin` | `{"version"}` | the live state |
| `POST /api/scenarios/{id}/unpin` | none | the live state |

The live state is `live` (the version the run uses, else the newest), `going_live` (a version
waiting for the run's next safe point, or null) and `pinned` (or null). Going live while pinned
moves the pin to the new version.

## Adding and deleting a scenario

Every folder in the scenarios folder is a scenario, and goes by the folder's name in
every route, ref and item, whatever `id` its file gives. A folder whose name begins
with a dot is not one, and one git cannot read is left out.

| Route | Body | Answer |
|---|---|---|
| `POST /api/scenarios` | `{"name"}` | `{"id"}`: a new one, with no states yet |
| `POST /api/scenarios/install` | `{"address"}`, https or ssh | `{"id"}`, once the clone is whole and loads |
| `POST /api/scenarios/install/cancel` | `{"address"}` | `{"ok": true}`; the install itself then answers `cancelled` |
| `POST /api/scenarios/{id}/delete` | `{"forGood": true}` or none | `{"ok": true, "bin"}`: `bin` false when it was deleted for good (its disk has no recycle bin); 409 `forGood` when its disk has no recycle bin and the body did not say `"forGood": true` (nothing is deleted), `running`, or `inUse` when a program holds its folder |
| `POST /api/scenarios/{id}/undelete` | none | `{"ok": true}`; 404 `gone` once it is in the recycle bin or was deleted for good, 409 `taken` when another one has its name |
| `POST /api/scenarios/reread` | none | `{"ok": true}`: the folder may have changed by hand |
| `POST /api/scenarios/open` | none | `{"ok": true}`: the folder shows in this computer's file manager |
| `PUT /api/scenarios/{id}/trust` | `{"trusted"}` | `{"ok": true}`. With `true`: once the packages its own nodes ask for are in, and a second call while one is going waits for the same install; 409 `cancelled`; 502 `packages` with `why` and `output`. With `false`: 409 `running` while any run of it is on |
| `POST /api/scenarios/{id}/trust/cancel` | none | `{"ok": true}`; the trust call itself then answers `cancelled` |
| `GET /api/scenarios/{id}/code?ref=` | | its own code: `live`, `v3` or `draft/2` |

A refusal is `{"error", "code"}`, with `scenario` where one is in the way: `badName`
(400), `taken` (409), `badAddr` (400), `not_found` (404), `no_scenario` (400),
`installed` (409), `installing` (409), `cancelled` (409), `failed` (502).

`why` is `{"kind", "package"}`: `not_found` with the package's name, `offline`, or `other`
(`package` is null). `output` is the last 200 lines the installer printed. Nothing of it is
stored: the panel holds it until the next try.

`GET …/code` answers `{"files": [{"path", "text"}], "nodes": [{"node", "file", "from", "to"}]}`:
every file under `nodes/`, `text` null for one that is not text or is over 256 KB, and where each
`local.` node is written (lines count from 1, both ends included). It is read, never run, so it
answers for an untrusted scenario too.

`GET /api/status` entries carry `source` (the address it was installed from; null for one
made here), `trusted`, `code` (its live version has files in `nodes/`), and `bin`: false when the disk its folder is on has no recycle bin
(a network or removable drive on Windows), so deleting it cannot be undone. An older daemon
leaves `bin` out; read that as true. One that leaves `code` out has no `/code` either, and the
panel then marks no code. While `trusted` is false nothing of the scenario runs: starting,
replaying, verifying and testing it are refused with 403 `untrusted`. Starting a scenario with no
states is refused with 400 `nothing`.

A deleted scenario leaves the list at once. Its folder is set aside whole, history and all,
for a minute (`undelete` puts it back, also after a restart) and then goes to the system's
recycle bin, from where it was. On a drive without a recycle bin nothing could undo it, so it is
deleted for good at once, and only when the request says `"forGood": true`; the panel asks
first (one confirm, under the scenario's line). A scenario that is a link loses only the link. A file
held open keeps what is left of it as `.gone-<when>-<name>`, deleted at the next try (a minute
later, or the next start). Its runs stay.

When a scenario is added or deleted, the folder is read again, or a scenario's trust changes, `/ws` sends
`{"type": "scenarios", "status": [...], "live": {...}}`: both as in the snapshot, and
they replace what the panel holds.

## Draft changes

`GET /api/scenarios/{id}/drafts/{n}/changes?lang=en|zh-TW|zh-CN|ja` (default `en`; another
language is a 400) answers what draft `n` changes against the live version, for the panel
and for agents (the MCP tool `get_draft_changes` reads the same list). A waiting draft is read
as it will go live: its own changes applied to the live version. The same holds wherever
`draft/{n}` is read (the scenario, verify), so the list is what going live changes.

| field | meaning |
|---|---|
| `draft`, `ref`, `author{kind,name}`, `state` | the draft |
| `title`, `why` | the first line of the draft's `reason`; the rest of it, or null |
| `against{ref,version}` | the version compared against: `live`, or for a conflict the version the draft was made from |
| `base_version`, `stale` | `stale` when the draft was made from an older version than live |
| `conflict` | null, or `{files[], text}`: the draft changes the same place as a newer version (`files`), or does not load on top of it (`files` is empty). It cannot go live (409), and it is read as it was made |
| `places[]` | where the changes are: state ids, `global`, `unknown`, `scenario`, `code` (its own nodes) |
| `verify` | null if never verified, or verified against files that are no longer live, else `{checked, identified, changed, proven, why_not}` (kept frames replayed, not full coverage) |
| `unattributed[]` | frames that decide differently and that no change explains |
| `changes[]` | one per changed object, in reading order (states, global events, unknown-screen events, scenario settings, files of its own code, template files) |

One change: `n`, `kind` (`changed|new|removed`), `scope` (`scenario|state|event|node|code|template`),
`lane` (`state|global|unknown|null`), `state`, `event`, `node{list,index,type,as}`, `path`
(named like `test_node`'s `where`), `place` (text), `fields[{name,label,before,after}]`
(a node with several changed parameters is one change), `before`/`after` (set when there is
exactly one field), `summary{key,args,text,consequence}`, `raw{path,lines[[" "|"-"|"+",text]],truncated}`,
`files[]` (template files a node reads that also changed), `uses[]` (template scope: the nodes
that read the file; code scope: the nodes it makes), `glyph`, and `hits` (null = never verified; `[]` = none differ; else
`{frame, run, seq}` or `{frame, incident, seq}`).

The scope `code` is a file under `nodes/`: `path` is the file, `fields` is empty and `raw` has its
lines with their indentation (none for a file that is not text). The panel marks it on the nodes in
`uses`, or on the canvas' corner when there are none, and opens the whole file of `draft/{n}`.

`POST /api/scenarios/{id}/drafts/{n}/restore` takes a rejected or superseded draft back to
`pending` (the undo of a reject or of a go-live; versions are never removed, so the undo of a
go-live is a rollback version plus this). It publishes the `pending` bus item.

## The draft archive

`GET /api/scenarios/{id}/drafts` gives each draft `n`, `ref`, `author{kind,name}`, `reason`,
`incident`, `base_version`, `state` (`pending|going_live|live|superseded|rejected`), `verify`,
`reject`, and:

| field | meaning |
|---|---|
| `archived` | in the archive: sent back (`rejected`), or replaced by a newer draft while it waited (`superseded` with `replaced_by`). A draft that went live and was later replaced reads `superseded` with no `replaced_by`, and is not archived |
| `archived_at` | when it went to the archive (local time, seconds); null on a draft sent back before the archive existed, and on any draft not archived |
| `replaced_by` | the draft that replaced it, or null |
| `reject` | null, or `{note, at}`: the author's reason (may be empty) and when; `at` is missing on older drafts |

| Route | Body | Answer |
|---|---|---|
| `POST /api/scenarios/{id}/drafts/{n}/reject` | `{"note", "marks"?, "context"?, "prompt"?, "pictures"?}` | `{"ok": true}`; the draft goes to the archive. The last three are what `POST /api/handoffs` takes, checked the same, and go on its inbox item |
| `POST /api/scenarios/{id}/drafts` | `{"patch", "reason", "incident"?, "replaces"?}` | `{"ref"}`; `replaces` (a waiting draft's number) archives that draft, replaced by this one; 400 when it is not waiting |
| `POST /api/scenarios/{id}/drafts/{n}/restore` | none | `{"ok": true}`: back to `pending`, out of the archive |
| `POST /api/scenarios/{id}/drafts/{n}/delete` | none | `{"ok": true}`: its branch and record go, then `git gc --auto`; 400 when it is not archived, 404 when there is no such draft |

Each publishes the `pending` bus item. A deleted draft's number is never given again. The
panel counts only `pending` drafts on the version chip; the archive is folded under them.
MCP: `restore_draft(scenario, draft, item=None)` and `delete_draft(scenario, draft, item=None)`
do the same with the same checks (`item`, an inbox item: restore makes it `drafted` with that
draft, delete makes it `ended`), and `propose_change(..., replaces=None, item=None)` replaces as
the route does. Sending a draft back adds a `returned` item to the inbox; the author's restore or
delete here withdraws the waiting item about that draft.

Sent back from the composer, the item's `context` has `returns` (`{draft}`).

The panel also puts `review` in a handoff's `context` while a draft is reviewed (`draft`,
`at`, `total`); the handoff text then has one line in `<where>`, "Draft #9 · 2/5". The
context carries nothing of the step beyond `step{seq,state}`: no stop reason, decision or
frame (the panel sends no `stop`, `judgements` or `review` details any more).

Every handoff and every draft sent back also has `runtime` in its `context`, and `<runtime>`
in its text, when something here ranks above the scenario: `window` and `page` (set in the
start box), `pause`, `stall` and `grace` (the run settings, in ms, in the order above) and `frames`
(the size of the run shown), each `{now, own}`, only where the two differ.

Gaps: a hit means the frame, replayed alone, decides differently; effects that need earlier
steps (counters, cooldowns, expects) are not attributed, and only frames still kept are
checked.

## A template's marks

`GET /api/scenarios/{id}/marks/{template}` lists every mark of a template, archived ones too, in
the order they were made:

| field | meaning |
|---|---|
| `id` | `<frame id>-<i>`, unique within the template |
| `label` | `should_match` or `look_alike` |
| `frame` | the mark's own kept frame, `mark/<scenario>/<template>/<frame id>`, read through `GET /frames/<ref>` like any frame |
| `origin` | the frame it was marked on (`run/…` or `incident/…`), which may be gone |
| `box` | `[x, y, w, h]` in frame pixels |
| `source` | `author`, `agent` or `auto` |
| `from` | `{kind, handoff, draft}`: `kind` `handoff` (with its id), `sent_back` (with the draft's number), or, for a mark saved before this was kept, its source |
| `at` | when it was marked (local time, seconds) |
| `score`, `bar` | the live version's best score on the box (grown by 8 px) and the bar of the first match node on the template; null when it cannot be scored, or no node uses it |
| `archived`, `archived_at` | archived (verify leaves it out) and when; null when not archived |
| `relabelled_at` | when its label was last changed, or null |

| Route | Body | Answer |
|---|---|---|
| `PUT /api/scenarios/{id}/marks` | `{template, mark, label?, archived?}` (one of the two at least) | `{"ok": true}`; 400 for a bad label or template, 404 for no such mark |
| `POST /api/scenarios/{id}/marks/delete` | `{template, mark}` | `{"ok": true}`: its row and crop go, and its frame when no other mark of the template is on it; 400 when it is not archived, 404 for no such mark |

The panel shows the list in a match node's details, and in a state's under each match condition that recognises it. Whether the live version does what a mark
says is worked out there: a `should_match` mark holds when its score reaches the node's own bar
(the engine's `bar` when the node sets none), a `look_alike` one when it stays under. The dot's
tip says only that: the template gets this box right, or gets it wrong.

A mark made on a box already kept (`POST /api/marks`, a handoff's or a sent-back draft's `marks`)
makes no second mark. The same box is the same frame picture (the frame id is its hash) and
exactly the same `box`. Not archived, with the same label, it is the mark already kept, as it
was. Archived, it comes back by itself: `archived` false, and the new `label`, `source`, `from`,
`origin` and `at` (one with the same label first, when the box has two in the archive).

After each change to a template's marks (one made or made again, relabelled, archived, taken
back or deleted, through a route or an MCP tool), `/ws` sends
`{"type": "marks", "scenario", "template"}`. The panel reads that template's list again when it
has read it already, so a mark that came back folds into the list. It also reads the list again
each time a node's details open. MCP does the same through `get_marks`, `add_mark`, `relabel_mark`,
`archive_mark`, `restore_mark` and `delete_mark`.

## Health

`GET /api/health` (token required) answers `{version, disk_version}`. `version` is the
`playlikeme.__version__` the daemon imported at launch; `disk_version` is the `__version__`
read from the package source at request time, or null when that file cannot be read. They
differ after an upgrade until the daemon restarts, which is when the panel shows its
"restart needed" notice.

`POST /api/restart` (token required, no body) restarts the daemon on the version on disk. It
answers 202 `{restarting: true, version}` at once (`version` is `disk_version`), 409 while a
restart is already under way, and 503 for a daemon that cannot restart itself. After the
answer, each hosted run is stopped at its next step with the stop reason `restart`; the
process ends and a new one starts with the same interpreter, arguments, folder and
environment, so on the same port, workspace and token. The panel's socket drops and
reconnects meanwhile.

The live run that was going (running, or yielded to the user; a held or paused run, and a
replay, are stopped but not continued) is written to `<workspace>/restart.json` before the
process ends: `{scenario, mode, tab, chrome_port, run}`, `run` being the run that was
stopped. The new process deletes the file first (a crash loop must not repeat it), then
starts that scenario again on the same tab and mode on the live version now on disk, with
the debug Chrome port the run had (for this start only; it is not saved). The new run's
first log line carries `"continues": "<previous run id>"`; no other line has the key. A
`restart.json` that cannot be read, or names a scenario or mode that does not exist, is
deleted and starts nothing. With several live runs going only the first continues.

## Gaps

These fields are `null` because the engine does not record the value. Plan 5
treats each as a deviation from the demo, not as data to fake.

- `scenario.states[].title`, `scenario.*events[].title`, `memory_names[].display`:
  the scenario file has no display names.
- `scenario.states[].sketch`: the scenario file has no picture of a state.
- `run.kind`, `run.clock`: known only while this daemon hosts the
  run; the log does not record them.
- `run.steps[].reads`: per-row and per-item reads are not logged.
- `run.steps[].identify`: identify scores per state are not logged.
- `run.steps[].lookalikes`: a detector's look-alike comparison (the look-alike
  template, its score and box, the required margin, the pair's labels, and the
  ranking of true against look-alike) is not logged.
- `versions.history[]`: a version's diff lines (what changed, line by line)
  and before/after pictures are not served; only its `reason`.
- `run.steps[].frame`: kept only on steps that fired, refused, paused or
  changed state, and pruned with the run's frame store; `run.frame_ranges` says
  which steps still show a frame (their own or the nearest earlier one).
- `run.incidents[]`: a bundle is kept in the folder of the run that wrote it
  (`runs/NNNN/incidents/`), goes with that run, and is listed for that run only.
  A bundle written before runs were recorded has no run id; it is matched on its
  step, kind and pause time (its log line within 10 s after).
