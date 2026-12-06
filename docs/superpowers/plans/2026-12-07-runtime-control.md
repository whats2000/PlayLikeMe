# Runtime and Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything a long-running scenario needs around its perception:
perception computed once per state, configurable humanised input, scroll,
drag and key actions, the user taking over, timers, flags for stale values,
recovery from unknown screens, trying candidates in turn, settling before an
irreversible action, stopping on purpose, and evidence kept for re-cutting.

**Architecture:** Builds on the engine core, the CDP backend and the
perception patterns. Most items are runner features configured in the
scenario file; the rest are small core nodes. Input humanising lives in one
`Humanize` settings object that the runner hands to the backend for every
gesture, so no timing or path is fixed in code. The user's own input is read
through a `UserActivity` provider (the operating system's last-input time on
Windows), never from the page.

**Tech Stack:** Python 3.12, uv, the engine core, `ctypes` for the Windows
idle time.

**Spec:** [docs/design.md](../../design.md) (On the player's machine: the user
comes first, humanised input is configurable; Running many scenarios:
preemption and resume; Alerts; Pattern nodes: Try candidates, Commit, Wait
for value, Dismiss interrupt, Go to screen, Cooldown-gated action; Scenario
model: Triggers), [CLAUDE.md](../../../CLAUDE.md).

## Global Constraints

- Generic only: no real game, and no node written for one game.
- Nodes never wait. Delays, settling and timeouts are runner behaviour, driven
  by the engine clock, so `FakeClock` tests stay deterministic.
- Every scenario that loads today keeps loading, with the same decisions:
  new settings have defaults that reproduce current behaviour, and both
  decision corpora stay unchanged unless a task says so.
- Irreversible actions keep every existing guard; nothing here may run one
  on weaker evidence than today.
- Humanising is configurable per scenario and per action; defaults are the
  values measured earlier (listed in Task 2).
- The user comes first: no gesture starts while the user is active, and a
  run resumes only after the configured idle time.
- Adapted Klick'r code (timers) carries the attribution header.
- New parameters and pause sentences get labels in all four locale files.
- Verification per task: `uv run pytest -q` and
  `uv run python -m pyflakes src tests spike` both clean.

## Review Focus

1. **The user moves the mouse in the middle of a multi-step event** (after
   one action, before the next). The remaining actions must not run; the
   event resumes from re-identification, never half-way. Test in Task 4.
2. **A recovery event on an unknown screen that keeps "working"** (its
   click lands but the screen stays unknown). Bounded by `max_attempts`, then
   the normal UNKNOWN_STATE pause. Test in Task 7.
3. **Try-candidates where every candidate fails.** The run must end in a
   pause or a stop with a reason, never loop forever. Test in Task 8.
4. **Settling that never settles** (the value flickers). Refused when
   `settle_ms` runs out, with the reason. Test in Task 9.
5. **Shared perception with an UNKNOWN result.** Events that read it must
   not fire; events that do not read it must still run. Test in Task 1.

---

## File Structure

```
src/playlikeme/scenario/schema.py        + State.perceive, Settings, Humanize, Expect.on_timeout,
                                           Event.delay_after_ms, Event.settle_ms, Scenario.on_unknown, flags
src/playlikeme/engine/runner.py          + shared perception, delays, user activity, control, recovery,
                                           retry on timeout, settle, stop
src/playlikeme/engine/processor.py       + seed results from shared perception
src/playlikeme/engine/activity.py        UserActivity protocol, WindowsActivity, FakeActivity
src/playlikeme/engine/humanize.py        Humanize, plan_path, delays (pure functions)
src/playlikeme/engine/timers.py          Timers                               [Klick'r port]
src/playlikeme/engine/samples.py         near-miss sample writer, retention
src/playlikeme/backends/base.py          + gesture(profile) parameters
src/playlikeme/backends/cdp/backend.py   + humanised paths and timings
src/playlikeme/nodes/core/actions.py     + core.wheel, core.drag, core.key, core.stop, core.flag
src/playlikeme/nodes/core/compare.py     + core.flag_is, core.timer
src/playlikeme/nodes/core/pick.py        + exclude (a collection of items already tried)
tests/test_perceive.py, test_humanize.py, test_actions_more.py, test_activity.py,
tests/test_timers.py, test_flags.py, test_recovery.py, test_try.py, test_settle.py,
tests/test_stop.py, test_samples.py
```

---

### Task 1: Perception once per state

**Interfaces:**
- `State.perceive: list[NodeRef] = []`: CONDITION or PERCEPTION refs, each
  with an `as`, evaluated once per step after the state is identified. Their
  results seed every event's conditions (`result.<as>`); an event may not
  redefine those names (loader).
- An UNKNOWN in `perceive` does not stop the step: it is just a result.
  Events that read it end on it (UNKNOWN ends a list); events that do not,
  still run.
- `EventProcessor.select(events, frame, type, seed: dict[str, Result] | None = None)`
  and `evaluate(event, frame, seed=None)` start from `seed`.
- Irreversible re-verification re-runs `perceive` on the fresh frame before
  the event's conditions.

- [ ] **Step 1: Failing tests** (`tests/test_perceive.py`)

```python
def test_perceive_runs_once_per_step(list_world_runner):     # a counting node in perceive: one call per step with two events
def test_events_read_perceived_results(list_world_runner):   # the list scenario rewritten with perceive decides the same as list.decisions.json
def test_unknown_perception_stops_only_its_readers(tmp_path)  # event A reads it (no fire), event B does not (fires)
def test_event_cannot_redefine_a_perceived_name(tmp_path)    # ScenarioError
def test_reverify_reruns_perceive(tmp_path)                  # fresh frame differs -> refused "precondition changed"
```

- [ ] **Steps 2-5:** fail, implement, pass. Rewrite `list_doc` with
  `perceive` (the list corpus must stay identical); commit
  `feat(engine): perceive once per state`

---

### Task 2: Configurable humanising

**Interfaces:**
- `Humanize` (pydantic, in `Scenario.settings.humanize`, all optional, these
  defaults):
  `jitter_px = 3` (click spread), `jitter_center_bias = 0.7` (r = radius·√U·bias),
  `move_ms = [90, 850]` and `move_log_scale = true` (duration grows with
  log2(distance + 1), lognormal factor σ 0.44), `path = "straight"`
  (`"straight"` or `"bow"`), `bow = 0.035`, `overshoot_chance = 0.0`,
  `overshoot_px = [4, 14]`, `dwell_ms = [60, 550]` (before press),
  `hold_ms = [95, 135]`, `step_ms = [7, 11]` (between move events),
  `wheel_gap_ms = [22, 50]`, `extra_pause_chance = 0.07`,
  `extra_pause_ms = [250, 900]`.
- `Event.delay_after_ms: tuple[int, int] = (0, 0)`: the runner holds further
  input until a random time in the range has passed (by the engine clock);
  steps during the hold capture and identify but run no events.
- `engine/humanize.py`: pure `plan_path(a, b, h, rng) -> list[tuple[Point, int]]`
  (points with millisecond offsets), `click_timing(h, rng) -> (dwell, hold)`,
  `delay(range, h, rng) -> int`. Deterministic per seed.
- Backend gestures take an optional `profile: GesturePlan`: the CDP backend
  sends the planned moves with their offsets (sleeping by a clock it is
  given; tests pass a fake sleeper); the replay and toy backends record the
  plan. `core.click` gains `jitter_px: int | None = None` (None = the
  scenario setting).

- [ ] **Step 1: Failing tests** (`tests/test_humanize.py`)

```python
def test_path_starts_and_ends_on_target():
def test_straight_path_has_no_bow():                     # every point within 1 px of the segment
def test_bow_bends_by_the_setting():
def test_duration_grows_with_distance():                 # median over seeds, 50 px vs 800 px
def test_same_seed_same_plan():
def test_delay_after_holds_input(toy):                   # next event waits until the drawn delay has passed
def test_defaults_keep_existing_decisions():             # both corpora unchanged
def test_cdp_click_sends_planned_moves(backend):         # fake transport sees the path, then press, hold, release
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(engine): configurable humanised input`

---

### Task 3: Scroll, drag and key actions

**Interfaces:** in `nodes/core/actions.py`, all ACTION with `SEND_INPUT, INPUT_LOCK`:
- `core.wheel` 1.0.0: `at: str | None` (a result position) or `point`, or
  `region` (`RegionSpec`, a random point inside it); `notches: int` (sign =
  direction, positive scrolls down); `burst: list[int] | None` (draw the
  notch count from this list instead). Refuses (UNKNOWN) when its anchor is
  not confirmed.
- `core.drag` 1.0.0: `from_` / `to` each `{at | point, offset}`, anchored like
  clicks; always releases (backend guarantee).
- `core.key` 1.0.0: `key: str`.

- [ ] **Step 1: Failing tests** (`tests/test_actions_more.py`)

```python
def test_wheel_in_region_scrolls_the_list(list_backend):
def test_wheel_burst_draws_from_list(list_backend):
def test_wheel_refuses_unknown_anchor(list_backend):
def test_drag_between_anchored_points(list_backend):
def test_key_is_sent(list_backend):
def test_scroll_and_collect_end_to_end(list_world_runner):   # scenario scrolls the list, collects 10 distinct rows, then picks row 6
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): scroll, drag and key actions`

---

### Task 4: The user comes first, and run control

**Interfaces:**
- `engine/activity.py`: `UserActivity` protocol `idle_ms() -> int | None`
  (None = unknown on this platform). `WindowsActivity` uses
  `GetLastInputInfo` and `GetTickCount64`; `NoActivity` returns None;
  `FakeActivity` for tests.
- `Settings.resume_after_idle_ms: int = 60000` (the user's setting).
- Runner: before each event's actions, and between actions of one event,
  if `idle_ms() < resume_after_idle_ms` → the event stops there, the runner
  enters `RunStatus.YIELDED` (not a pause, no incident), and the panel
  sentence `pause.user_active` explains it. While yielded, steps capture
  nothing. Once idle long enough, the runner re-identifies the state and
  continues; an interrupted event is not resumed half-way.
- `Runner.pause(reason: str)`, `Runner.resume()`, `Runner.stop()`:
  thread-safe flags checked at the same points; `stop` ends with
  `RunStatus.STOPPED`.
- When `idle_ms()` is None the runner warns once in the trace and does not
  yield (no false yields on platforms without the signal).

- [ ] **Step 1: Failing tests** (`tests/test_activity.py`)

```python
def test_user_active_yields_before_input(toy):
def test_user_active_between_actions_stops_the_event(toy):   # Review Focus 1: second action not run
def test_resumes_after_idle_and_reidentifies(toy):
def test_unknown_idle_never_yields(toy):
def test_pause_resume_stop(toy):
def test_windows_idle_reads_a_number():                      # skipped off Windows
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(engine): yield to the user and accept pause, resume, stop`

---

### Task 5: Timers (Klick'r port)

Upstream: `core/smart/processing/.../processor/state/TimersState.kt`, commit
`699bff818519bc418addb7f0bdad5fbfb6c3f720`, Copyright (C) 2024 Kevin Buzeau.

**Interfaces:**
- `engine/timers.py` `Timers`: end times per timer ref, started when the run
  starts (Klick'r: on processing start), cleared on stop, restartable.
- `core.timer` 1.0.0, CONDITION, no effects: params `every_ms: int`,
  `restart: bool = True`. TRUE once the time has passed (and restarts, or
  disables itself when `restart` is false); FALSE before. Allowed in trigger
  events.

- [ ] **Step 1: Failing tests** (`tests/test_timers.py`)

```python
def test_timer_fires_after_interval_and_restarts(fake_clock):
def test_timer_without_restart_fires_once(fake_clock):
def test_timer_in_trigger_event_runs_before_screen_events(toy):
```

- [ ] **Steps 2-5:** fail, port, pass; commit `feat(engine): timers adapted from Klick'r`

---

### Task 6: Flags for stale values

**Interfaces:**
- `Scenario.flags: list[{name, default: bool = False}]`, kept in `Values`.
- `core.flag` 1.0.0, ACTION, no effects: `name`, `set: bool`.
- `core.flag_is` 1.0.0, CONDITION, no effects: `name`, `is_set: bool = True`.
  Allowed in trigger events. The loader checks flags are declared.
- Pattern this enables: an interrupt that dismisses a popup also sets
  `stale`; an event conditioned on `flag_is stale` resyncs and clears it; a
  `core.timer` every N ms sets it too.

- [ ] **Step 1: Failing tests** (`tests/test_flags.py`)

```python
def test_flag_set_and_cleared(tmp_path):
def test_undeclared_flag_refused(tmp_path):
def test_interrupt_marks_stale_and_resync_clears(toy):   # popup dismissed -> stale -> resync event -> cleared
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): flags for stale values`

---

### Task 7: Recovery from unknown screens

**Interfaces:**
- `Scenario.on_unknown: list[Event] = []`, run (screen events, in order) on
  steps where no state is identified, before `unknown_grace_ms` ends.
  Actions must be reversible (the loader refuses `irreversible` and
  `IRREVERSIBLE` nodes here). `Settings.max_recovery_attempts: int = 3`
  bounds how many of them run per unknown spell; after that, and after the
  grace, the usual UNKNOWN_STATE pause, whose reason names the attempts made.

- [ ] **Step 1: Failing tests** (`tests/test_recovery.py`)

```python
def test_recovery_event_brings_back_a_known_state(toy):     # unknown screen with a close button -> clicked -> menu
def test_recovery_is_bounded(toy):                          # Review Focus 2: click lands, screen stays unknown -> 3 attempts then pause
def test_irreversible_recovery_refused(tmp_path):
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(engine): bounded recovery on unknown screens`

---

### Task 8: Trying candidates in turn

**Interfaces:**
- `Expect.on_timeout: Literal["pause", "continue"] = "pause"`. With
  `continue`, a timed-out transition returns to the state's events instead
  of pausing, and the trace records it.
- `core.pick` gains `exclude: str | None` (a collection name) and
  `exclude_by: str | None` (the field compared by appearance, as in
  `collect`): items already in the collection are not eligible.
- The pattern: pick (excluding `tried`), `collect` the choice into `tried`,
  click it, expect the next state with `on_timeout: continue`; a counter or
  `collection.tried.count` bounds the attempts; the last resort is
  `core.stop` or a reversible close action.

Fixtures: `ListBackend` (tests/fixtures/toy_list.py) gains `ignore_cards: set[int]`
(cards whose click does nothing, like a busy item the screen does not mark);
`card_backend` is a `ListBackend` that starts on the grid. `list_backend` and
`fake_clock` are plain fixtures in conftest.

- [ ] **Step 1: Failing tests** (`tests/test_try.py`)

```python
def test_second_candidate_tried_after_first_ignored(card_backend):   # first card ignores the click, second boards
def test_all_candidates_fail_ends_with_reason(card_backend):          # Review Focus 3: stop with a reason after N
def test_continue_timeout_is_traced(toy):
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(engine): try candidates in turn`

---

### Task 9: Settling before an irreversible action

**Interfaces:**
- `Event.settle_ms: int = 0`. For an irreversible event, re-verification
  keeps taking fresh frames until the conditions hold or `settle_ms` has
  passed (engine clock); only then is it refused (`"did not settle"`). With
  0, behaviour is as today (one fresh frame).

- [ ] **Step 1: Failing tests** (`tests/test_settle.py`)

```python
def test_settles_when_value_appears_late(toy):     # the qualifying value is drawn 3 frames late -> runs
def test_flicker_never_settles(toy):               # Review Focus 4: refused "did not settle"
def test_zero_settle_is_unchanged(toy):            # corpus unchanged
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(engine): settle before an irreversible action`

---

### Task 10: Stopping on purpose

**Interfaces:** `core.stop` 1.0.0, ACTION, no effects: `reason: str` (a
plain sentence, or a locale key `stop.*`). The runner ends with
`RunStatus.STOPPED` and `StepReport.stop_reason`; no incident bundle (a stop
is not a failure). `playlikeme run` and `replay` exit 0 and print the reason.

- [ ] **Step 1: Failing tests** (`tests/test_stop.py`)

```python
def test_stop_ends_the_run_with_reason(toy):
def test_stop_after_n_rounds(toy):                 # counter + compare + stop
def test_cli_prints_stop_reason(toy_path, capsys):
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(nodes): stop a run on purpose`

---

### Task 11: Evidence kept for re-cutting

**Interfaces:**
- `Evidence.bar: float | None` (the threshold the score was compared with),
  set by `match`, `classify`, `find_all` and `read_glyphs`.
- `Settings.samples: {dir: str | None = None, near_miss: float = 0.15, keep: int = 500}`:
  when `dir` is set, the runner saves the crop of every evidence whose score
  is below its bar by at most `near_miss`, named by node, score and time,
  and prunes the folder to the newest `keep` files.
- `Settings.incidents_keep: int = 30`: incident bundles beyond this are
  pruned, oldest first.

- [ ] **Step 1: Failing tests** (`tests/test_samples.py`)

```python
def test_near_miss_crop_saved(toy, tmp_path):     # a template scoring bar - 0.05 -> one file
def test_clear_hit_not_saved(toy, tmp_path):
def test_samples_pruned_to_keep(toy, tmp_path):
def test_incidents_pruned_to_keep(toy, tmp_path):
```

- [ ] **Steps 2-5:** fail, implement, pass; commit `feat(engine): keep near misses and prune evidence`

---

## After this plan

- A check on recorded frames and then a live Observe run, both outside the
  repo, rebuilding a real complex scenario from these nodes.
- Next plans: MCP for the author's agent, then the author panel and node
  editor (React, React Flow, FastAPI; pywebview for the player shell, to be
  confirmed in that plan).
