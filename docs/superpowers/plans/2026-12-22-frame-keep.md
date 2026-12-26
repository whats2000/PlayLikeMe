# Frame keeping by time, an optional storage limit, Settings > Advanced: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: done, kept as the record (the boxes below were not ticked). The rule now lives in design.md, What the
engine stores, and ui-data-contract.md, Frame retention.

**Goal:** Ordinary frames are kept by time (default 5 min) or count, an optional storage limit trims the oldest
ordinary frames across all runs, the engine reports how much the frames take, and the panel's Settings > Advanced
sets it all, as the approved board demo `plm2-frame-keep` shows.

**Architecture:** The run's `FrameStore` (in the worker process) keeps a time window measured from its newest saved
frame and re-reads its settings from `workspace.json` when the file changes, as it already re-reads `held.json`.
The daemon owns what crosses runs: a `FrameBudget` (new) that measures usage, applies the storage limit oldest
first by file time, clears ordinary frames on request, and marks a run whose frames the limit cut. The panel reads
and writes the settings and the usage through new endpoints and replaces the demo's `demoKeep.ts` fakes.

**Tech Stack:** Python 3 (Starlette daemon, pytest), Vue 3 + TypeScript + Pinia + PrimeVue 4 (Slider, ToggleSwitch,
Popover, Menu), vue-i18n, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-probe-and-frame-retention.md`, sections 2–4. The UX bar is the
approved demo: `git diff demo/mirror..demo/plm2-frame-keep` (read for the behaviour; never merge or copy it).

## Global Constraints

- `workspace.json` keys are optional; a missing key means its default; an older workspace reads as before. No schema bump.
- Keys (beside `runs_keep`): `frames_keep_by` (`"time"` | `"count"`, default `"time"`), `frames_keep_minutes`
  (1–120, default 5), `frames_keep_count` (50–5000, step 50, default 300), `frames_limit_gb` (absent or `null` = no
  limit; 1–500), `frames_per_screen` (5–100, default 20), `runs_keep` (1–20, default 3).
- Never deleted, by any rule, the limit or Clear now: pinned frames (a warning's frame, frames around an error)
  and held frames (`held.json`, a draft uses them). They count in the usage total.
- A time window is counted back from the run's newest saved frame's engine time (`Frame.t_ms`), never the wall clock.
- A paused or stopped run deletes nothing by the window rule (it saves nothing new).
- A change to the settings applies to the next frame saved, also in a running run, and to finished runs the next
  time the budget sweeps.
- The run loop is real-time: nothing added to `FrameStore.put` may block it beyond one `stat` of `workspace.json`.
- Every UI string in all five locales (en, zh-TW, zh-CN, ja, ko); take the demo's approved wording from its locale files.
- Public contracts: the UI data contract gains fields only (additive), documented in `docs/ui-data-contract.md`.
- Examples and fixtures are generic; no game names.

## Review Focus

1. **A frame shared by two puts** (content-addressed ids repeat): its time is its latest put. Test in Task 1.
2. **Settings file missing, unreadable or half-written** while a run reads it: the store keeps its last good
   settings. Test in Task 2.
3. **Protected frames alone above the limit:** nothing protected is deleted, the usage says the protected part, the
   panel shows the over-limit warning. Test in Task 3 and Task 6.
4. **Clear now while a run is live:** the live run goes on, its next put works, the replay shows the cleared range
   as cleared (not by limit). Test in Task 4.
5. **An old run with no frame times** (pins.json before this change, files only): kept by the old count (newest
   50), nothing it pinned is lost. Test in Task 1.

---

### Task 1: The run's store keeps ordinary frames by time or count

**Files:**
- Modify: `src/playlikeme/engine/frames.py` (`FrameStore.__init__`, `put`, `_prune`, `finalize`, `adopt_order`, `_load`, `_save`; module docstring)
- Modify: `src/playlikeme/store/workspace.py:208-232` (`_finish_run` passes the log's times)
- Test: `tests/test_frame_keep.py` (new)

**Interfaces:**
- Produces: `@dataclass(frozen=True) class Keep: by: Literal["time","count"] = "time"; minutes: int = 5; count: int = 300; per_screen: int = 20` in `frames.py`;
  `FrameStore(dir, max_bytes=None, keep: Keep = Keep(), janitor=None, settings: Path | None = None)` (the `keep_recent`
  parameter goes; `max_bytes=None` = no per-run budget);
  `FrameStore.put(frame, state=None) -> str` records `frame.t_ms` for the id;
  `FrameStore.adopt_order(ids, times: Mapping[str, int] | None = None)`;
  `pins.json` gains `"window": {fid: t_ms}` (frames kept by the window at the run's end: ordinary, trimmable) and
  `"times"` is not stored for anything else.
- Consumes: nothing new.

- [ ] **Step 1: Write the failing tests** in `tests/test_frame_keep.py` with a helper `put(store, n, t_ms)` that puts a distinct 4×4 image:
  - `test_time_window_keeps_the_last_minutes_from_the_newest_frame`: `Keep(by="time", minutes=1)`; puts at t=0, 30 000, 61 000, 90 000 ms → files of t=0 and t=30 000 gone, 61 000 and 90 000 kept (90 000 − 60 000 = 30 000 is the edge: strictly older goes).
  - `test_a_paused_run_deletes_nothing_however_long`: same store, no puts for a long time → still the same files.
  - `test_count_rule_keeps_the_newest_n`: `Keep(by="count", count=3)`, 5 puts → newest 3 remain.
  - `test_a_repeated_frame_takes_its_latest_time`: put A at 0, B at 30 000, A again at 70 000 with `minutes=1` → A kept, B kept (≥ 10 000), nothing else.
  - `test_pinned_held_and_per_screen_frames_outlive_the_window`: a flagged frame, a held one, and `per_screen=2` state frames older than the window stay; a third state frame beyond 2 goes once outside the window.
  - `test_finalize_keeps_the_window_as_ordinary_not_pinned`: after `finalize()`, `pins.json["window"]` has the window's ids with their times and `pinned` does not.
  - `test_an_old_run_without_times_keeps_its_newest_50`: files on disk and a pins.json without `window`, re-finalized with `adopt_order(ids)` and no times → newest 50 kept, pinned ones kept.

- [ ] **Step 2: Run** `uv run pytest tests/test_frame_keep.py -q` — Expected: FAIL (`Keep` not defined).

- [ ] **Step 3: Implement** in `frames.py`: a `_time: dict[str, int]`; `_prune` drops ordinary frames outside the window (time: `t < newest_t - minutes*60_000`; count: beyond the newest `count`; frames with no known time fall under the count rule with 50), keeps the per-run byte backstop only when `max_bytes` is set; `_PER_STATE` becomes `keep.per_screen`; `finalize` writes the window to `pins.json["window"]` instead of pinning the tail. `_finish_run` passes `{frame: t_ms}` from the log lines to `adopt_order`.

- [ ] **Step 4: Run** `uv run pytest tests/test_frame_keep.py tests/test_frames.py -q` — Expected: PASS (update tests in `tests/test_frames.py` that relied on `keep_recent`/the pinned tail to the new rule, saying so in the commit).

- [ ] **Step 5: Commit** `feat(engine): ordinary frames are kept by time from the newest frame, or by count`

### Task 2: Settings in workspace.json, read by the running store

**Files:**
- Create: `src/playlikeme/store/frame_settings.py`
- Modify: `src/playlikeme/store/workspace.py` (`runs_keep` reads through it; `new_run` passes `settings=self.root / "workspace.json"`), `src/playlikeme/daemon/worker.py:87` (the worker's `FrameStore` gets the same path via the run spec), `src/playlikeme/engine/frames.py` (`put` calls `_take_settings()`)
- Test: `tests/test_frame_settings.py`

**Interfaces:**
- Produces: `@dataclass(frozen=True) class FrameSettings: keep: Keep; limit_gb: float | None; runs_keep: int`;
  `read_settings(path: Path) -> FrameSettings` (missing file/key/out-of-range value → that key's default, clamped);
  `write_settings(ws: Workspace, changes: dict) -> FrameSettings` (validates, keeps other keys, uses `Workspace._change_settings`);
  `FrameStore._take_settings()` — one `stat`; re-read only when `(mtime_ns, size)` changed; on a read error keep the last good `Keep`.

- [ ] **Step 1: Failing tests:** `test_missing_keys_read_as_defaults` (`{}` → `Keep("time",5,300,20)`, `limit_gb None`, `runs_keep 3`); `test_values_are_clamped` (`frames_keep_minutes: 999` → 120, `frames_per_screen: 1` → 5); `test_other_keys_survive_a_write` (`chrome_port` and `launch` unchanged after `write_settings`); `test_a_running_store_takes_a_change_on_its_next_put` (store with `minutes=5`, write `frames_keep_by: "count", frames_keep_count: 50`, next put applies the count rule); `test_a_broken_file_keeps_the_last_good_settings` (write `{` → store keeps its `Keep`, put still works).
- [ ] **Step 2: Run** `uv run pytest tests/test_frame_settings.py -q` — FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** the new tests plus `tests/test_frames.py tests/test_workspace*.py` — PASS.
- [ ] **Step 5: Commit** `feat(store): frame keeping settings live in workspace.json and reach a running run`

### Task 3: The budget across runs: usage, the storage limit, the cut mark

**Files:**
- Create: `src/playlikeme/store/frame_budget.py`
- Modify: `src/playlikeme/daemon/host.py` (runs `budget.sweep()` on the janitor after each run finishes and every 30 s while any run is live; never on the run's thread)
- Test: `tests/test_frame_budget.py`

**Interfaces:**
- Produces: `class FrameBudget(ws: Workspace)`;
  `usage() -> Usage` with `@dataclass Usage: used: int; protected: int; free: int; total: int; rate: float` (bytes; `free`/`total` from `shutil.disk_usage(ws.root)`; `rate` = frames saved in the last 60 s across runs by file mtime ÷ 60);
  `sweep() -> int` (bytes freed): for finished runs, applies the current window to `pins.json["window"]`; then, if `limit_gb` is set and `used > limit`, deletes ordinary frames (not pinned, not held, any run, live ones included) oldest mtime first until `used ≤ limit`, and writes `limit_cut.json` (`{"at": <ms>}`) in each run's frames folder it cut;
  `clear() -> int` (bytes freed): deletes every ordinary frame of every run now, writes no cut mark.
  "Ordinary" = a `.png` not in that folder's `pins.json["pinned"]` nor `held.json`.

- [ ] **Step 1: Failing tests** (two runs in a temp workspace, sizes by writing files of known byte length):
  `test_no_limit_deletes_nothing`; `test_limit_trims_oldest_ordinary_across_runs` (limit just under the total → the single oldest ordinary file, in the other run, goes); `test_protected_frames_are_never_trimmed_even_over_the_limit` (all pinned/held, limit below → nothing deleted, `usage().protected == used`); `test_a_cut_run_is_marked` (`limit_cut.json` only in runs that lost a frame); `test_usage_counts_protected_inside_used`.
- [ ] **Step 2: Run** `uv run pytest tests/test_frame_budget.py -q` — FAIL.
- [ ] **Step 3: Implement**; the per-run 200 MB budget goes (`new_run` passes `max_bytes=None`).
- [ ] **Step 4: Run** the new tests and `uv run pytest -q tests/test_host*.py` — PASS.
- [ ] **Step 5: Commit** `feat(store): an optional storage limit for all frames, oldest ordinary first, and a mark where it cut`

### Task 4: API and the replay's cut note

**Files:**
- Modify: `src/playlikeme/daemon/api.py` (routes), `src/playlikeme/daemon/uidata.py:127-134,195,254` (`run.limit_cut`), `docs/ui-data-contract.md`
- Test: `tests/test_frame_keep_api.py`

**Interfaces:**
- Produces:
  `GET /api/settings/frames` → `{"keep_by","keep_minutes","keep_count","limit_gb","per_screen","runs_keep"}`;
  `PUT /api/settings/frames` (any subset of those keys; out of range → 400 `code:"range"`) → the full object;
  `GET /api/frames/usage` → `{"used","protected","free","total","rate"}` (bytes, frames a second);
  `POST /api/frames/clear` → `{"freed": bytes}`;
  `run.limit_cut: bool` in `/api/ui/run` and `/api/ui/steps` (true when the run's frames folder has `limit_cut.json`).
  Bus event `frames.usage` after a sweep or clear, same body as `GET /api/frames/usage`.

- [ ] **Step 1: Failing tests** with the TestClient pattern of `tests/test_add_scenario.py`: settings round-trip and a 400 for `keep_minutes: 0`; clear during a live fake run (`test_clear_now_while_a_run_is_live`: the run keeps stepping, its next frame is saved, cleared steps read `false` in `frame_ranges` and `limit_cut` stays false); usage after clear equals protected.
- [ ] **Step 2: Run** `uv run pytest tests/test_frame_keep_api.py -q` — FAIL.
- [ ] **Step 3: Implement**; document each field in `docs/ui-data-contract.md` (additive).
- [ ] **Step 4: Run** the new tests and `uv run pytest -q` — PASS.
- [ ] **Step 5: Commit** `feat(daemon): frame settings, usage and clear now over the API; a run says when the limit cut it`

### Task 5: Panel: the settings store and Settings > Advanced

**Files:**
- Create: `panel/src/stores/frameKeep.ts` (Pinia: settings, usage, `save(changes)`, `clear()`; refresh usage on open and on the `frames.usage` event), `panel/src/components/AdvancedSettings.vue`, `panel/src/components/NumBox.vue`
- Modify: `panel/src/components/SettingsMenu.vue`, `panel/src/api/client.ts`, `panel/src/i18n/locales/*.json`, `panel/src/styles/tokens.css` (`--z-tip`, see below)
- Test: `panel/src/components/AdvancedSettings.test.ts`, `panel/src/components/NumBox.test.ts`, `panel/src/stores/frameKeep.test.ts`

Build to the demo exactly (operate it on the board first): two groups under muted 11 px headers with a divider like
the settings menu (保留; 磁碟空間); unit switch 分鐘／張 sliding one Slider + NumBox to the other value; the 張 line
"照最近的速度，約 N 分鐘" (from `rate`); 更多 fold with per screen and runs kept; 所有錄下的畫面 with its two-line tip,
the GB value, 立刻清除 cross-fading to its one-line question; 儲存上限 toggle folding open its Slider + NumBox and the
over-limit warning. A change saves at once (debounced 300 ms; no Apply). The gear closes Advanced and opens the menu
in its place; Esc closes. NumBox: a typed in-range value applies at once, clamps on blur or Enter.
Also in this task: `--z-tip: 2147483000` with the demo's comment (PrimeVue raises each overlay opened while another
is on screen by about 1000; a tip at 3000 ends up under them).

- [ ] **Step 1: Failing tests:** each control writes its key through `save`; unit switch keeps both values; NumBox clamps 999 → max on Enter and applies 30 at once; Clear now asks, then calls `clear` and shows the toast with the freed GB; the gear while Advanced is open closes it and opens the menu; with `limit_gb` below `used` the warning shows.
- [ ] **Step 2: Run** `pnpm -C panel exec vitest run src/components/AdvancedSettings.test.ts src/components/NumBox.test.ts src/stores/frameKeep.test.ts` — FAIL.
- [ ] **Step 3: Implement** with PrimeVue `Slider`, `ToggleSwitch`, `Popover`; the existing `SegThumb`, `tooltip` directive, toasts and Esc registry.
- [ ] **Step 4: Run** the same — PASS; then `pnpm -C panel typecheck`.
- [ ] **Step 5: Commit** `feat(panel): settings > advanced keeps frames by time or count, a storage limit, clear now`

### Task 6: Panel: the disk row and the replay's limit note

**Files:**
- Modify: `panel/src/composables/useHealth.ts`, `panel/src/components/HealthStrip.vue`, `panel/src/components/FrameViewer.vue`, `panel/src/components/Timeline.vue`, the run store type for `limit_cut`
- Test: `panel/src/composables/useHealth.test.ts`, `panel/src/components/FrameViewer.test.ts`, `panel/src/components/Timeline.test.ts`; e2e `panel/e2e/frame-keep.spec.ts`

**Interfaces:**
- Consumes: `useFrameKeep()` from Task 5 (`usage`, `settings`), `run.doc.run.limit_cut`.
- Health kind `'disk'` when `free / total < 0.10` or (`limit_gb` set and `used ≥ 0.9 × limit`); words `health.bannerDisk` / `health.bannerLimit`, short `health.bannerDiskShort`; button 整理 opens Advanced; folds like the other kinds (`health.reopenDisk`).
- A cleared range of a run with `limit_cut` reads `fv.clearedLimit` / `timeline.clearedLimit` with its tip.

- [ ] **Step 1: Failing tests** for each line above, plus an e2e on the fixture daemon: open Advanced from the gear, switch to 張, set 120 in the box, reload → the setting is back; Clear now asks and the usage drops.
- [ ] **Step 2: Run** them — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -C panel test`, `pnpm -C panel typecheck`, `pnpm -C panel build`, `pnpm -C panel e2e` — all PASS.
- [ ] **Step 5: Commit** `feat(panel): a disk row when frames fill the disk, and the replay says where the limit cut`

### Task 7: Docs and the live check

**Files:**
- Modify: `docs/superpowers/specs/2026-12-22-probe-and-frame-retention.md` (status: built; open questions answered: usage is shown with Clear now; the count stays as the second unit), `docs/design.md` (frame keeping section: the new rule, settings, limit, Clear now)

- [ ] **Step 1: Live check** on a workspace copy (never `.claude/testws7`): own engine on a free port, headless Chrome, a run whose page changes every second: with 1 minute, frames older than a minute behind the newest are gone, a pause keeps all; switch to 50 frames while it runs → applies on the next put; set a limit below usage → oldest ordinary frames go, the replay says 已清除 · 儲存上限; Clear now → usage equals protected. Panel at 400, 600, 750 and 1200 px, light and dark, with per-frame samples of every open and close path (Advanced, folds, clear row, unit switch).
- [ ] **Step 2: Commit** `docs: frames kept by time, the storage limit and clear now are built`
