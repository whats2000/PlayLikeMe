# Engine Observability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The engine records every decision it makes in enough detail for the author panel and the agent:
- each event it checked, each condition's verdict, value, score and box, and the condition that blocked it;
- the step frames it decided on;
- a run log of every step.

It can also swap in a new scenario version at a safe point, and it tells listeners about every step.

**Architecture:** Five small engine features, each usable on its own:
- `EventProcessor` collects decision records while it evaluates. Nothing about which events fire changes.
- The `Runner` attaches those records to each `StepReport`.
- A disk-backed `FrameStore` keeps step frames by content id within a byte budget.
- A `RunLog` writes one JSON line per step.
- `Runner.request_swap` and `Runner.subscribe` add the hot reload and the event bus.

A spike first settles the two things the later plans depend on: MCP image results and channel push.

**Tech Stack:** Python 3.12, uv, numpy/opencv (already used), pytest. The spike also uses the official MCP Python SDK.

**Spec:** [docs/superpowers/specs/2026-12-07-author-panel-mcp.md](../specs/2026-12-07-author-panel-mcp.md), section "Engine changes needed" and build-order steps 1–2.

**This is plan 1 of 5:**
1. Engine observability (this plan)
2. Store and authoring core
3. Daemon and MCP server
4. Claude Code plugin
5. Panel port

Each later plan is written when the previous one has landed, against the code as it then is.

## Global Constraints

- **Generic only.** No real game in code, tests, fixtures or docs. Tests use `tests/fixtures/toy.py`.
- **Behaviour unchanged.** Every existing scenario keeps the same decisions. Recording is observation only. Both decision corpora (`tests/test_corpus.py`) stay unchanged.
- **Engine clock only.** Nodes never wait; the engine never reads wall time except through the clock. Tests use `FakeClock`.
- **Never drive a real game to test.** Everything runs on the toy backend, replay frames, or a fake.
- **Commits:** one per task, with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Verification:** `uv run pytest -q` stays green after every task. `uv run --extra dev python -m pyflakes src tests` reports nothing.

## Review Focus

Tests must pin each of these to the task that owns it:
1. **A condition chain cut short.** In an AND chain, conditions after the blocking one were never run. They must be recorded as not reached, not as false. → Task 2 `test_conditions_after_the_blocker_are_not_reached`.
2. **Screen events after the one that fired.** These are never evaluated. They must show as not reached, so the panel can say "沒輪到". → Task 2 `test_screen_events_after_the_fired_one_are_not_reached`.
3. **Perception FALSE that a later condition reads.** This does not end the chain, so it must not be recorded as the blocker. → Task 2 `test_perception_false_read_later_is_not_the_blocker`.
4. **Swap requested mid-expect.** A swap requested while a transition is still expected must wait until the expect resolves, and must never land inside an irreversible step. → Task 5 `test_swap_waits_for_pending_expect`.
5. **Frame budget exceeded.** Writing past the byte budget must prune the oldest frames without deleting a frame a later log line still points to in the same session's last N steps. → Task 3 `test_prune_keeps_recent_frames`.

---

### Task 1: Spike — MCP image results and channel push

**Files:**
- Create: `spike/mcp_probe/server.py`
- Create: `docs/spikes/2026-12-mcp-images-and-channels.md`

No production code; the result is a written finding.

- [ ] **Step 1:** Write `spike/mcp_probe/server.py`, a FastMCP server (streamable HTTP on 127.0.0.1) with:
  - a tool `frame()` that returns one PNG image content block (a 640×360 toy frame from `tests/fixtures/toy.render("list")`) plus a text block;
  - the experimental capability `claude/channel`, and a `/notify` HTTP route that emits a `notifications/claude/channel` event with content `"incident 1 handed to you"`.
- [ ] **Step 2:** Run it with `uv run --with mcp python spike/mcp_probe/server.py`. Add it to a scratch `.mcp.json`. In Claude Code (terminal), call the `frame` tool. Record whether the image shows inline and what the result path is.
- [ ] **Step 3:** Start the terminal Claude Code with `--dangerously-load-development-channels server:<name>`, POST to `/notify`, and record whether a turn starts.
- [ ] **Step 4:** Repeat steps 2 and 3 in the VS Code extension. Record the result.
- [ ] **Step 5:** Write the findings doc: what works where, the exact config, the limits observed. Commit only the spike and the doc. The spike folder is excluded from the package.

```bash
git add spike/mcp_probe docs/spikes/2026-12-mcp-images-and-channels.md
git commit -m "Record what MCP image results and channel push do in Claude Code"
```

---

### Task 2: Decision records

**Files:**
- Create: `src/playlikeme/engine/decisions.py`
- Modify: `src/playlikeme/engine/processor.py` (`evaluate_refs`, `select`)
- Modify: `src/playlikeme/engine/runner.py` (`StepReport`, `step`, `_run_events`)
- Test: `tests/test_decisions.py`

**Interfaces:**
- Produces, in `playlikeme.engine.decisions`:
  - `class Check(Enum)`: `TRUE`, `FALSE`, `UNKNOWN`, `NOT_REACHED`.
  - `@dataclass(frozen=True) class ConditionRecord`, with fields:
    - `index: int`
    - `node: str`
    - `as_: str | None`
    - `check: Check`
    - `value: str | None`: `repr` of `Result.value`, cut to 80 characters
    - `score: float | None`: the first evidence score
    - `bar: float | None`
    - `region: tuple[int, int, int, int] | None`: the first evidence region as x, y, w, h
  - `@dataclass(frozen=True) class EventRecord`, with fields:
    - `event_id: str`
    - `kind: str`: `"trigger" | "screen"`
    - `outcome: str`: `"fired" | "blocked" | "not_reached" | "cooling" | "disabled"`
    - `blocker: int | None`: the index of the condition that ended the chain
    - `conditions: tuple[ConditionRecord, ...]`
  - `def to_json(r: EventRecord) -> dict`
- Produces:
  - `EventProcessor.decisions: list[EventRecord]`, reset by the runner each step like `evidence`.
  - `StepReport.decisions: list[EventRecord]`, with default `[]`.

- [ ] **Step 1:** Write the failing tests in `tests/test_decisions.py`. The toy list has rows (12, 73, 40); `pick_row_0` reads 12, so its `compare >= 50` is FALSE.

```python
def test_blocked_event_names_its_blocker(tmp_path):
    report = step_until_state(tmp_path, "list")        # helper: runs the toy runner to the list screen
    rec = {r.event_id: r for r in report.decisions}
    assert rec["pick_row_0"].outcome == "blocked"
    assert rec["pick_row_0"].blocker == 1              # the compare
    assert rec["pick_row_0"].conditions[0].check is Check.TRUE and rec["pick_row_0"].conditions[0].value == "'12'"
    assert rec["pick_row_1"].outcome == "fired"

def test_conditions_after_the_blocker_are_not_reached(tmp_path):
    rec = {r.event_id: r for r in step_until_state(tmp_path, "list").decisions}
    assert rec["pick_row_0"].conditions[2].check is Check.NOT_REACHED

def test_screen_events_after_the_fired_one_are_not_reached(tmp_path):
    rec = {r.event_id: r for r in step_until_state(tmp_path, "list").decisions}
    assert rec["pick_row_2"].outcome == "not_reached" and rec["pick_row_2"].conditions == ()

def test_perception_false_read_later_is_not_the_blocker(tmp_path):
    ...  # a perception FALSE that a later compare reads; the compare is the blocker

def test_recording_does_not_change_decisions(tmp_path):
    ...  # same scenario, fired lists identical with and without reading .decisions
```

- [ ] **Step 2:** Run `uv run pytest tests/test_decisions.py -q`. Expected: FAIL, `ModuleNotFoundError: playlikeme.engine.decisions`.
- [ ] **Step 3:** Implement `decisions.py`. In `evaluate_refs`, take an optional `record: list | None` and append one `ConditionRecord` per ref that ran. Fill in the refs that did not run as `NOT_REACHED`. A perception FALSE that is read later is recorded with check `FALSE`, but it is not the blocker. `select` writes an `EventRecord` per event:
  - `cooling` or `disabled` when skipped for that reason;
  - `not_reached` for screen events after the first that fired (unless `keep_detecting`);
  - `fired` / `blocked` otherwise.

  The runner clears `processor.decisions` at the start of `step` and copies it to `report.decisions`.
- [ ] **Step 4:** Run `uv run pytest -q`. Expected: all pass, the corpus tests unchanged.
- [ ] **Step 5:** Commit: `git commit -m "Record every condition the engine checked and what stopped each event"`.

---

### Task 3: Frame store

**Files:**
- Create: `src/playlikeme/engine/frames.py`
- Test: `tests/test_frame_store.py`

**Interfaces:**
- Produces:
  - `class FrameStore(dir: Path, max_bytes: int = 200_000_000, keep_recent: int = 50)`, with methods:
    - `put(frame: Frame) -> str`: the id is the sha1 of the PNG bytes, first 16 hex characters; storing the same frame twice stores it once.
    - `path(id: str) -> Path | None`
    - `get(id: str) -> np.ndarray | None`
  - Pruning removes the oldest files by mtime once the total size passes `max_bytes`, but never one of the last `keep_recent` ids put.

- [ ] **Step 1:** Write the tests: `test_put_returns_stable_id` (same pixels give the same id), `test_get_round_trips`, `test_prune_keeps_recent_frames` (budget 3 frames, put 10: total ≤ budget except the protected recent ones, all of the last `keep_recent` still present), `test_missing_id_is_none`.
- [ ] **Step 2:** Run them. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement with `playlikeme.imageio.write_image`/`read_image`. Track `put` order in memory for `keep_recent`.
- [ ] **Step 4:** Run `uv run pytest -q`. Expected: pass.
- [ ] **Step 5:** Commit: `git commit -m "Keep step frames on disk by content id within a byte budget"`.

---

### Task 4: Run log

**Files:**
- Create: `src/playlikeme/engine/runlog.py`
- Modify: `src/playlikeme/engine/runner.py` (optional `run_log` and `frame_store` parameters)
- Test: `tests/test_run_log.py`

**Interfaces:**
- Consumes: `EventRecord`/`to_json` (Task 2), `FrameStore` (Task 3).
- Produces:
  - `class RunLog(path: Path)`:
    - `append(report: StepReport, t_ms: int, frame_id: str | None) -> None`: one JSON line with `t_ms`, `seq`, `state`, `fired`, `refused`, `status`, `pause` (kind and reason or null), `frame` and `decisions`.
    - `read(path) -> Iterator[dict]`: a static method.
  - `Runner(..., run_log: RunLog | None = None, frame_store: FrameStore | None = None)`:
    - With a frame store, the step frame is stored when the step fired or refused an event, when it paused, or when the state changed. The log line carries its id; other steps log `frame: null`.

- [ ] **Step 1:** Write the tests:
  - `test_every_step_is_one_line`: run 20 toy steps, 20 lines, seqs ascending.
  - `test_decision_steps_carry_a_frame`: a step whose `fired` is not empty has a `frame` that `FrameStore.path` resolves.
  - `test_idle_steps_have_no_frame`.
  - `test_log_survives_reopen`: append, close, read back.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. Write line by line with flush, no buffering across steps, so a crash keeps everything before it.
- [ ] **Step 4:** Run `uv run pytest -q`. Expected: pass.
- [ ] **Step 5:** Commit: `git commit -m "Write a run log with every step's decisions and its frame"`.

---

### Task 5: Swap at a safe point, and step listeners

**Files:**
- Modify: `src/playlikeme/engine/runner.py`
- Test: `tests/test_swap.py`, `tests/test_listeners.py`

**Interfaces:**
- Produces:
  - `Runner.request_swap(loaded) -> None`: the swap is applied at the start of the next step where no expect is pending (`self._expect is None`) and the runner is not halted.
    - On apply, `self.loaded`, `self.scenario` and the processor are replaced.
    - Values keep counters, flags and collections whose names exist in both versions.
    - The trace gets a `swapped` entry with the scenario id. `StepReport.swapped: bool` is True on that step.
  - `Runner.pending_swap -> bool`
  - `Runner.subscribe(fn: Callable[[StepReport], None]) -> Callable[[], None]`:
    - `fn` is called after every `step()` return, including paused, held and stopped reports, in subscription order.
    - An exception in `fn` is recorded in the trace as `listener_failed` and never stops the run.
    - The return value unsubscribes.

- [ ] **Step 1:** Write the tests:
  - `test_swap_applies_on_next_step` (idle state).
  - `test_swap_waits_for_pending_expect`: the swap is requested right after `start` fired with an expect to `list`, and is applied only on the first step after `list` is identified.
  - `test_swap_keeps_shared_values` (a counter kept; a counter removed in the new version is dropped).
  - `test_swap_when_stopped_applies_immediately`.
  - `test_listener_sees_every_report`.
  - `test_listener_error_does_not_stop_run`.
  - `test_unsubscribe`.
- [ ] **Step 2:** Run them. Expected: FAIL (attributes missing).
- [ ] **Step 3:** Implement. Check the swap at the top of `step()` before any capture. While halted (stopped, paused or held), apply immediately so a stopped scenario switches at once.
- [ ] **Step 4:** Run `uv run pytest -q` and pyflakes. Expected: pass and clean.
- [ ] **Step 5:** Commit: `git commit -m "Swap in a new scenario version at a safe point and tell listeners about every step"`.

---

## After this plan

- Open a PR from `feat/engine-observability` (ask before pushing).
- Write plan 2 (store and authoring core) against the merged code.
- Carry the UI acceptance list into plan 5. These are the small issues from the demo review, handled in the panel port:
  1. Mark mode must open in the mode the author picked; it defaulted to 漏認 while the form said 認錯了.
  2. The detector save area was cut off.
  3. "#4472 已處理" used a pink, error-like background.
  4. Fixing a version hid the pending v9 from the chip.
  5. The "✗沒選" lead-in on blocking chips used red, which read as an error.
  6. The 漏認 picker showed code names (`popup_reward`).
  7. "上線" did not tell an upgrade from a rollback.
  8. There was no "修範本" entry on the rest screen.
  9. Toasts covered the graph.
  10. Rule cards wrapped to two lines.
