# Ship Author Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the author panel as maintainable product code. It is a Vue 3 + TypeScript app in `panel/`, served by the daemon. It implements spec phase 1 (View) and the 25 approved board tickets. Its data comes from the real daemon API.

**Architecture:**
- `panel/` is a standalone Vite project. Its build (`panel/dist`) is served by the existing `playlikeme serve --ui-dir`.
- Pure logic lives in `panel/src/domain/` as framework-free TS, unit-tested with Vitest. Examples: frame ranges, edges, log sections, the status sentence, the handoff text and auto layout.
- State lives in Pinia stores. Views are Vue SFCs.
- Both canvas levels use litegraph behind one adapter module.
- End-to-end behaviour is checked with Playwright against a real daemon serving a toy workspace that holds a replayed run.

**Tech Stack:**
- Vue 3.5, TypeScript, Vite, Pinia, PrimeVue (styled, Aura preset), Tailwind CSS v4 and vue-i18n.
- `@comfyorg/litegraph` 0.17.2 for the canvas.
- `@tanstack/vue-virtual` for the log.
- `html-to-image` for the panel screenshot.
- Tests: Vitest with @vue/test-utils and jsdom; Playwright.
- pnpm.
- Python side: Starlette daemon, tested with `uv run pytest`.

**Spec:**
- `docs/superpowers/specs/2026-12-08-author-panel-redesign.md` is the binding spec. Data comes from `docs/ui-data-contract.md`.
- Per-ticket acceptance is the ticket text on the review board. Its local source is listed in the table below.

**Ticket acceptance sources:** the ticket text in `.claude/demo/features/<file>.js`. These files are local and untracked. Read the ticket's `try` and `expect` strings, plus the `FX(...)` text appended to `expect`.

| file | tickets |
|---|---|
| `p2c.js` | canvas-nav, node-move, node-collapse, state-node, layout |
| `p2l.js` | enter-level, level2, judge, view-only |
| `p2i.js` | inspector-open, inspector-dock, sashes, inspector-step, frame-viewer |
| `p2r.js` (lines 1033 to the end) | timeline, log, log-filter, log-virtual, frame-cleared, status, health, versions, agent, run-start |
| `p2m.js` | feedback-marks |

Where a `p2r.js` entry and `.claude/demo/p2_ticket_text.js` disagree, `p2r.js` is the newer, approved text.

## Global Constraints

**Code**
- Ship code lives in `panel/`. Never in `.claude/demo/`, never copied from it.
- Demo code may be read to understand the intended behaviour. Code is written fresh in this stack.
- The panel is general software. Never name a specific game, its screens or its art in code, tests, fixtures, comments or commits.
- Tests and fixtures use the toy scenario (`tests/fixtures/toy.py`).
- Ticket texts contain names from the owner's private runs. They are never copied into anything.
- Before every commit, the controller greps the staged diff for the owner's private word list. That list is kept outside this repo and is never written into it. Any hit blocks the commit.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Toolchain**
- Python: `uv` only.
- Node: pnpm. Exact dependency versions are pinned in `panel/package.json` (no `^`).
- `@comfyorg/litegraph` is pinned to exactly `0.17.2`. Upstream has deprecated the npm package and merged litegraph into ComfyUI_frontend.
  - Import it only in `panel/src/canvas/lg.ts`. Every other file imports from there, so a later swap to a vendored copy touches one file.
  - A vendored copy is possible because ComfyUI_frontend is GPL-3.0 and so is this repo.

**Never**
- Never use port 9333. A daemon started by tests uses `--chrome-port 59997`.
- The e2e daemon uses port 47690.
- Never drive a game. No test starts a live run against a real tab. Run start is unit-tested with a stubbed `fetch`. Its e2e only covers the "no debug tab" path.

**Gates per task**
- `pnpm -C panel test` (Vitest).
- `pnpm -C panel typecheck` (`vue-tsc --noEmit`).
- `pnpm -C panel e2e` (Playwright) once Task 2 exists.
- For Python changes: `uv run pytest -q` and `uv run --extra dev python -m pyflakes src`.
- Docs-only commits run no tests.

**Layout**
- RWD from 400 px to full width.
- The inspector docks at the bottom below 1000 px and at the right from 1000 px (`DOCK_BREAKPOINT = 1000`).
- Checks run at 400, 600, 750, 1000 and 1200 px, light and dark.
- No sideways scroll at any width.

**Motion**
- 120–200 ms, ease-out. Default `--motion: 180ms`.
- With `prefers-reduced-motion: reduce`, no motion at all (things appear in place).

**Text**
- Every UI string goes through vue-i18n. Locales: `en`, `zh-TW`, `zh-CN` and `ja`.
- `zh-TW` carries the ticket wording. `en` is the fallback.
- Minimal text: explanations and shortcuts go in tooltips only. Icon only for frequent, view-only or reversible actions. Icon + word for actions that change what runs (上線, 退回).

**Keys**

| Key | Action |
|---|---|
| `.` | Fit |
| Space + drag | Pan |
| Ctrl/Shift + click | Add to selection |
| Ctrl + drag | Box select |
| Enter | Enter level |
| Backspace | Up a level |
| ← → Home End | Steps |
| F7 / Shift+F7 | Review changes |
| F8 / Shift+F8 | Log matches |
| Ctrl+Enter | Submit |

Esc acts on the first active layer in this order:
1. marking
2. popover or menu
3. leave review
4. clear selection
5. close inspector

When a text field has focus, Esc acts on that field first.

**Storage**
- Panel preferences go in `localStorage` under the prefix `plm.`. That covers positions, sash sizes, dock side, last target and last mode.
- They never go into the scenario.
- A corrupt or stale entry is ignored.

**Board**
- The controller sets each task's tickets to `porting` when the task starts.
- It sets them to `shipped` only with live evidence (Task 17 screenshots and measurements).
- `verified` is the owner's call.

## Review Focus

1. **A scenario with no runs** (`run: null`, `runs: []`). The panel shows the state graph with all states faint, an empty timeline and a ▶ to start. No crash, no console error. Tests: Task 7 `timeline renders empty for a null run`; Task 9 `level 1 draws faint states without a run`.
2. **The daemon drops mid-action** (WS closes while a go-live or a run start is in flight). The panel greys out and disables the controls. The request is not re-sent. The snapshot on reconnect re-syncs. Tests: Task 5 `reconnect replaces state from snapshot`; Task 14 `start during disconnect sends nothing`.
3. **Long runs** (thousands of steps, `rules: null` on uneventful steps). Timeline scrubbing stays smooth. A step's rules are fetched once from `/api/runs/{run}/steps/{seq}` and cached. The log only renders visible rows. Tests: Task 7 `step rules fetched once and cached`; Task 12 `5000 lines render under 60 row elements`.
4. **Steps whose frame is cleared or was never taken.** The panel never requests `/frames` for a step in a `false` or `null` range, and labels it "已清除" or "沒有畫面". Tests: Task 7 `frameRefFor never returns a ref in a cleared or none range`; Task 11 `viewer shows no-frame label without fetching`.
5. **Stale local preferences** (saved node positions for states that no longer exist, or corrupt JSON). They are ignored. Missing states get auto-layout. Tests: Task 6 `corrupt prefs fall back to defaults`; Task 9 `positions for removed states are dropped`.

---

## File Structure

```
panel/
  package.json, pnpm-lock.yaml, vite.config.ts, tsconfig.json, vitest.config.ts,
  playwright.config.ts, index.html, .gitignore (dist, node_modules, e2e/.ws, test-results)
  src/
    main.ts                     app, Pinia, PrimeVue, i18n, theme
    App.vue                     the shell: TitleBar, Breadcrumb+CanvasControls, Canvas, Inspector, Timeline, HealthStrip
    styles/tokens.css           colours (light/dark), --motion, density sizes
    i18n/index.ts, locales/{en,zh-TW,zh-CN,ja}.json
    api/contract.ts             TS types of /api/ui/run and the other routes used
    api/parse.ts                parseUiRun(): runtime check of every field the panel reads
    api/client.ts               fetch wrappers, ApiError
    api/socket.ts               reconnecting /ws client
    domain/                     pure, unit-tested logic (one file per concern, listed in tasks)
    stores/                     Pinia: connection, run, selection, layout, canvas, versions, review, log, agent, marks, runStart
    canvas/lg.ts                the only litegraph import
    canvas/GraphCanvas.vue      mounts LGraphCanvas, wires events to stores
    canvas/level1.ts, level2.ts build the LGraph for each level
    canvas/nodes/*.ts           StateNode, Level2 node classes
    components/                 TitleBar, StatusSentence, RunControls, RunStartPopover, VersionChip,
                                VersionsPopover, ReviewBar, AgentComposer, MarkLayer, Breadcrumb,
                                CanvasControls, InspectorPane, Inspector*.vue, FrameViewer, Sash,
                                Timeline, EventLog, LogFilter, HealthStrip, Toasts, JudgeMenu
  e2e/
    fixture.py                  builds a toy workspace with replayed runs, serves it on 47690
    helpers.ts                  openPanel(), guards: no console error, no sideways scroll
    *.spec.ts
tests/fixtures/toy_frames.py    toy frame folders (moved out of tests/test_daemon_host.py)
src/playlikeme/daemon/api.py    + GET /api/health
```

---

### Task 1: Scaffold the panel project

**Tickets:** none (foundation)

**Files:**
- Create: `panel/package.json`, `panel/vite.config.ts`, `panel/tsconfig.json`, `panel/vitest.config.ts`, `panel/index.html`, `panel/.gitignore`, `panel/src/main.ts`, `panel/src/App.vue`, `panel/src/styles/tokens.css`, `panel/src/i18n/index.ts`, `panel/src/i18n/locales/{en,zh-TW,zh-CN,ja}.json`, `panel/src/canvas/lg.ts`, `panel/src/App.test.ts`
- Modify: `CLAUDE.md` (add the panel gates), `docs/superpowers/specs/2026-12-07-author-panel-mcp.md` (Open decisions: the panel stack)

**Interfaces:**
- Produces:
  - `pnpm -C panel {dev,build,test,typecheck,e2e}` scripts.
  - `panel/dist/index.html`.
  - `i18n` with `t()`.
  - `lg.ts` re-exports `LGraph`, `LGraphCanvas`, `LGraphNode`, `LGraphGroup`, `LiteGraph` and the litegraph stylesheet import.
  - CSS variables `--motion`, `--bg`, `--fg`, `--muted`, `--accent`, `--danger`, `--warn`, `--ok`, `--review` (purple) for light and dark.

- [ ] **Step 1: Write the failing test** `panel/src/App.test.ts`
  ```ts
  it('mounts the shell with its five regions', () => {
    const w = mount(App, { global: { plugins: [createTestingPinia(), i18n, PrimeVue] } })
    for (const r of ['titlebar', 'canvas', 'inspector', 'timeline', 'health'])
      expect(w.find(`[data-region="${r}"]`).exists()).toBe(true)
  })
  ```
- [ ] **Step 2:** Run `pnpm -C panel test`. Expected: FAIL (no App).
- [ ] **Step 3:** Create the project with Vite's vue-ts template layout. Then:
  - Add the pinned deps.
  - Set `base: './'`.
  - Set the dev server proxy for `/api`, `/ws` and `/frames` to `http://127.0.0.1:47690`.
  - Make `App.vue` render the five empty regions, each with its `data-region`.
  - In `main.ts`, use a PrimeVue Aura preset whose dark mode follows the `.dark` class on `<html>`. Set that class from `prefers-color-scheme`.
- [ ] **Step 4:** Run `pnpm -C panel test && pnpm -C panel typecheck && pnpm -C panel build`. Expected: PASS, and `panel/dist/index.html` exists.
- [ ] **Step 5: Serve check.**
  1. Run `uv run playlikeme serve --port 47691 --workspace <tmp copy of a toy workspace> --ui-dir panel/dist --chrome-port 59997`.
  2. Open `/?token=<token>`. Expected: the shell renders.
  3. Stop the daemon.
- [ ] **Step 6: Docs.**
  - In `CLAUDE.md`, add the four panel gates under the verification section.
  - In the old spec's Open decisions, replace "vanilla web components or Svelte + Vite" with: "Vue 3 + TypeScript + Vite + Pinia + PrimeVue, litegraph canvas (the ComfyUI frontend stack); see the redesign spec and plans/2026-12-14-ship-author-panel.md".
- [ ] **Step 7:** Commit `feat(panel): scaffold the Vue/TS author panel`.

---

### Task 2: E2E fixture and harness

**Tickets:** none (foundation)

**Files:**
- Create: `tests/fixtures/toy_frames.py`, `panel/e2e/fixture.py`, `panel/e2e/helpers.ts`, `panel/playwright.config.ts`, `panel/e2e/shell.spec.ts`
- Modify: `tests/test_daemon_host.py` (import `frames` from the new module)

**Interfaces:**
- Produces:
  - `toy_frames.frames(dir, n, name, screens) -> Path` (moved unchanged).
  - `fixture.py --port P --workspace DIR` builds the workspace below, then runs `playlikeme serve --workspace DIR --ui-dir panel/dist --port P --chrome-port 59997`.
  - `helpers.ts` exports `openPanel(page, {width, theme, scenario?, run?})` and `guards(page)`. `guards` fails the test on any console error or `pageerror`. It also exposes `expectNoSidewaysScroll(page)`: `scrollWidth <= clientWidth` on `html`.

**The fixture workspace** (made by driving `create_app` with Starlette's `TestClient`, as `tests/test_daemon_uidata.py` does, so it holds real run logs):
1. Scenario `toy`. Run 1 replays `menu, list, result, menu(popup), blank ×4`. It pauses on an unknown screen, which writes an incident.
2. Run 2 replays `menu, list, result, menu` and ends stopped.
3. One pending draft from the agent, raising the `menu` identify bar to 0.9. It is made with `POST /api/scenarios/toy/drafts`.

- [ ] **Step 1:** Move `frames()` to `tests/fixtures/toy_frames.py`. Run `uv run pytest -q tests/test_daemon_host.py`. Expected: PASS.
- [ ] **Step 2: Write the failing e2e** `panel/e2e/shell.spec.ts`
  ```ts
  for (const width of [400, 600, 750, 1000, 1200]) for (const theme of ['light', 'dark'] as const)
    test(`shell at ${width} ${theme}`, async ({ page }) => {
      guards(page); await openPanel(page, { width, theme })
      await expect(page.locator('[data-region="titlebar"]')).toBeVisible()
      await expectNoSidewaysScroll(page)
    })
  ```
- [ ] **Step 3:** Write `fixture.py` and `playwright.config.ts`:
  - `webServer` command: `uv run python e2e/fixture.py --port 47690 --workspace e2e/.ws`, run from `panel/`.
  - Wait for `http://127.0.0.1:47690/api/ping`. Read `_ping`'s path in `app.py`.
  - `globalSetup` reads the token from `e2e/.ws/token`.
  - `pnpm -C panel e2e` builds first.
- [ ] **Step 4:** Run `pnpm -C panel e2e`. Expected: 10 PASS. Also run `uv run pytest -q`. Expected: PASS.
- [ ] **Step 5:** Commit `test(panel): e2e harness on a toy workspace with replayed runs`.

---

### Task 3: Contract types, parser and API client

**Tickets:** none (foundation)

**Files:**
- Create: `panel/src/api/contract.ts`, `panel/src/api/parse.ts`, `panel/src/api/client.ts`, `panel/src/api/__fixtures__/toy-run.json`, `panel/src/api/parse.test.ts`, `panel/src/api/client.test.ts`
- Modify: `panel/e2e/fixture.py` (with `--dump DIR`, write `GET /api/ui/run?scenario=toy` for run 1 to `DIR/toy-run.json`)

**Interfaces:**
- Produces:
  - Types `UiRun`, `UiScenario`, `UiState`, `UiEvent`, `UiNode`, `UiRunInfo`, `UiStep`, `UiRule`, `UiCondition`, `Versions`, `MemoryName` and `FrameRange = [number, number, boolean | null]`. One field per row of the contract table; `null` gaps are typed `null`.
  - `parseUiRun(x: unknown): UiRun` throws `ContractError(path)` naming the first missing or mistyped field.
  - `ApiError {status, message}`.
  - `api.uiRun(scenario, run?)`, `api.status()`, `api.step(run, seq): Promise<UiRule[]>`, `api.stateFrames(id)`, `api.incident(id)`, `api.drafts(id)`, `api.draftChanges(id, n, lang)`, `api.goLive(id, body)`, `api.reject(id, n)`, `api.restore(id, n)`, `api.pin(id, v)`, `api.unpin(id)`, `api.targets()`, `api.startRun({scenario, target, mode})`, `api.stop(run)`, `api.hold(run)`, `api.resume(run)`, `api.handoff(body)`, `api.withdrawHandoff(id)`, `api.health()`.
  - `frameUrl(ref) = '/frames/' + ref`.
  - Read each body's field names from the handler in `src/playlikeme/daemon/api.py`.

- [ ] **Step 1: Write the failing tests:**
  - `parses the toy run fixture`: `parseUiRun(toyRun).run!.steps.length > 0`.
  - `names the missing field`: deleting `run.frame_ranges` throws a message containing `run.frame_ranges`.
  - `client maps an error body to ApiError`: a stubbed `fetch` returning 404 `{"error":"no scenario x"}` rejects with `{status:404, message:'no scenario x'}`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. `fetch` uses `credentials: 'same-origin'`, which carries the token cookie set by `/?token=`.
- [ ] **Step 4:** Run. Expected: PASS. Add an e2e step to `shell.spec.ts`: the served `/api/ui/run?scenario=toy` passes `parseUiRun`.
- [ ] **Step 5:** Commit `feat(panel): typed UI data contract and API client`.

---

### Task 4: Backend `GET /api/health`

**Tickets:** plm2-health (backend part)

**Files:**
- Modify: `src/playlikeme/daemon/api.py` (handler + route)
- Modify: `docs/ui-data-contract.md` (a Health section)
- Test: `tests/test_daemon_api.py`

**Interfaces:**
- Produces: `GET /api/health` returns `{"version": str, "disk_version": str | null}`.
  - `version` is the running `playlikeme.__version__`.
  - `disk_version` is the `__version__` string read now from the source file at `playlikeme.__file__` (a regex on `__version__ = "..."`). It is null when unreadable.

- [ ] **Step 1: Write the failing tests:**
  - `test_health_reports_running_and_disk_version`: both are `"0.1.0"`.
  - `test_health_sees_a_newer_disk_version`: monkeypatch the reader's path to a tmp file with `__version__ = "0.2.0"`; `disk_version == "0.2.0"` and `version == "0.1.0"`.
  - `test_health_needs_the_token`: 401 without it.
- [ ] **Step 2:** Run `uv run pytest -q tests/test_daemon_api.py -k health`. Expected: FAIL.
- [ ] **Step 3:** Implement and add the route.
- [ ] **Step 4:** Run `uv run pytest -q` and pyflakes. Expected: PASS.
- [ ] **Step 5:** Commit `feat(daemon): health route with running and on-disk version`.

---

### Task 5: Connection store, socket, health strip, disconnect

**Tickets:** plm2-health

**Files:**
- Create: `panel/src/api/socket.ts`, `panel/src/stores/connection.ts`, `panel/src/components/HealthStrip.vue`, `panel/src/stores/connection.test.ts`, `panel/src/components/HealthStrip.test.ts`, `panel/e2e/health.spec.ts`

**Interfaces:**
- Consumes: `api.health()`, `api.status()`.
- Produces: `useConnection()` with:
  - `state: 'connecting' | 'online' | 'offline'`
  - `lastUpdateAt: number`
  - `lastStepAt: number | null`
  - `versions: {daemon, disk, scenario}`
  - `mismatch: boolean`
  - `on(type, handler)` for `snapshot | step | run | live | pending | ui_changed`
  - The root element gets the class `is-offline` while offline.

**Behaviour:**
- The socket reconnects with backoff of 0.5, 1, 2 and 4 s, capped at 4 s.
- Each reconnect's `snapshot` replaces the status, live and pending state.
- `ui_changed` reloads the page.
- At rest the strip is a dot plus the last-frame age, bottom right.
- On a mismatch, or while offline, the full strip grows leftwards from the dot:
  - Its height is 30 px.
  - The timeline moves up 30 px over `--motion`.
  - The title bar does not move.
- While offline:
  - The whole panel greys out.
  - The strip shows the last update time and "N s ago", ticking every second.
  - Run controls and go-live are disabled, with the tooltip from the ticket.
  - The timeline still scrubs received steps.
  - The agent entry still works.

- [ ] **Step 1: Write the failing tests:**
  - `reconnect replaces state from snapshot`: with a fake WebSocket, close the socket, emit a new snapshot, and check that the store's pending count equals the new snapshot's.
  - `goes offline on close and online on snapshot`.
  - `mismatch when disk differs from daemon`.
  - `HealthStrip at rest renders dot and age only`, and `HealthStrip offline shows last update and ticks` (fake timers, +3 s, the text changes).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Write the e2e `health.spec.ts`:
  1. At rest, the strip's box is under 200 px wide.
  2. Route `/ws` to abort via `page.routeWebSocket` and close it. `html.is-offline` appears within 2 s. The strip text matches `/\d+ ?s/`.
  3. Restore the socket. The class goes away.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): live connection, health strip and offline state`.

---

### Task 6: Shell layout, inspector dock, sashes

**Tickets:** plm2-inspector-open, plm2-inspector-dock, plm2-sashes

**Files:**
- Create: `panel/src/domain/prefs.ts`, `panel/src/domain/dock.ts`, `panel/src/stores/layout.ts`, `panel/src/components/Sash.vue`, `panel/src/components/InspectorPane.vue`, `panel/src/domain/escStack.ts`, unit tests beside each, `panel/e2e/layout.spec.ts`
- Modify: `panel/src/App.vue`

**Interfaces:**
- `prefs.load<T>(key: string, fallback: T, valid: (x: unknown) => x is T): T` and `prefs.save(key, value)`. Keys are prefixed `plm.`.
- `dockSide(width: number, preferred: 'left' | 'right' | 'bottom'): 'left' | 'right' | 'bottom'` returns `'bottom'` when `width < 1000`, else `preferred`.
- `useLayout()`:
  - `inspectorOpen`, `preferredDock`, `dock` (computed), `maximised`
  - `sizes: {inspectorSide: number, inspectorBottom: number, frame: number, log: number}`
  - `open()`, `close()`, `toggle()`, `setDock(side)`
- `Sash.vue`:
  - props `{orientation: 'vertical' | 'horizontal', modelValue: number, min: number, max: number, defaultValue: number}`, emits `update:modelValue`.
  - Double-click sets `defaultValue`.
  - Arrow keys move it 10 px; Shift + arrow moves 50 px.
  - It clamps so no neighbour drops below its min.
- `escStack`:
  - `register(layer: 'marking' | 'popover' | 'review' | 'selection' | 'inspector', isActive: () => boolean, run: () => void): () => void`
  - `handleEscape(): boolean` runs the first active layer in that order. A focused input or textarea is left to handle its own Esc.

**Behaviour:**
- The inspector slides in from its dock side and slides back when closed. It is not a fade.
- When it closes, the canvas takes the space and the content does not jump.
- Dragging the inspector header shows a drop preview on the left, right or bottom. The choice is remembered.
- Sizes persist across a reload.

- [ ] **Step 1: Write the failing tests:**
  - `dockSide is bottom under 1000` and `honours preferred from 1000`.
  - `corrupt prefs fall back to defaults`: `localStorage['plm.layout']='{bad'` loads defaults.
  - `sash double-click restores default`, `sash arrow keys move 10 and 50`, `sash clamps to min and max`.
  - `escape runs only the first active layer`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Write the e2e `layout.spec.ts`:
  1. At 1200 px the inspector is right of the canvas. At 750 px it is below.
  2. Dragging the sash by 80 px changes the size by 80 ± 2 px, and the size survives a reload.
  3. Esc closes the inspector.
  4. Under reduced motion (`page.emulateMedia({reducedMotion:'reduce'})`), the computed `transition-duration` is `0s`.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): dockable inspector, sashes and Esc order`.

---

### Task 7: Run store, timeline, frame ranges

**Tickets:** plm2-timeline, plm2-frame-cleared

**Files:**
- Create: `panel/src/domain/frameRanges.ts`, `panel/src/domain/timelineBands.ts`, `panel/src/stores/run.ts`, `panel/src/components/Timeline.vue`, tests beside each, `panel/e2e/timeline.spec.ts`

**Interfaces:**
- `type FrameState = 'kept' | 'cleared' | 'none'`
- `frameStateAt(ranges: FrameRange[], i: number): FrameState` uses binary search. `true` maps to kept, `false` to cleared and `null` to none.
- `frameRefFor(steps: UiStep[], ranges: FrameRange[], i: number): string | null` returns the step's own frame, else the nearest earlier step's frame. It returns null unless `frameStateAt` is `'kept'`.
- `bands(steps, ranges, incidents): Band[]`, where `Band = {from: number, to: number, state: string | null, frame: FrameState}`, plus `ticks: number[]` (incident seqs as step indexes).
- `useRun()`:
  - `doc: UiRun | null`, `index: number` (the current step), `follow: boolean` (live tail)
  - `load(scenario, run?)`, `select(i)`, `step(delta)`, `home()`, `end()`, `goLive()`
  - `rulesAt(i): Promise<UiRule[] | null>` serves `steps[i].rules` or fetches `api.step` once and caches the result.
  - `stepItem(item)` appends live `step` items from the socket.

**Behaviour** (from the ticket):
- Kept bands are thick (12 px); cleared bands are thin (4 px) and solid in the state's colour; none bands are thin, hollow, with grey dashed edges.
- Incident ticks are red.
- Dragging and clicking scrub. ← → step one at a time, never skipping cleared or none steps. Home and End go to the ends.
- Hovering shows `#seq · time · state`, plus `· 已清除` or `· 沒有畫面` for those steps.
- ⏭ returns to live.
- The playhead is full height everywhere.

- [ ] **Step 1: Write the failing tests:**
  - `frameStateAt maps true false null`, with ranges `[[0,2,null],[3,5,false],[6,9,true]]`: index 1 is `'none'`, 4 is `'cleared'` and 7 is `'kept'`.
  - `frameRefFor never returns a ref in a cleared or none range`.
  - `a run with no saved frame is none throughout`.
  - `step rules fetched once and cached`: a stubbed `api.step` is called once for two `rulesAt(5)` calls.
  - `timeline renders empty for a null run`: no bands and no error.
  - `arrow keys step one at a time across cleared steps`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Write the e2e `timeline.spec.ts` on run 1:
  1. Clicking at 50% selects a step within ±1 of the middle.
  2. `→` raises the index by 1.
  3. The incident tick is visible.
  4. Hovering shows `#`.
  5. No request to `/frames/` is made for a step whose state is `'cleared'` or `'none'`, checked via `page.on('request')`.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): run store and timeline with kept, cleared and no-frame bands`.

---

### Task 8: Status sentence and run controls

**Tickets:** plm2-status

**Files:**
- Create: `panel/src/domain/status.ts`, `panel/src/components/TitleBar.vue`, `panel/src/components/StatusSentence.vue`, `panel/src/components/RunControls.vue`, tests, `panel/e2e/status.spec.ts`

**Interfaces:**
- `statusOf(input: {entry: StatusEntry | null, run: UiRunInfo | null, lastStep: UiStep | null, scenario: UiScenario, now: number, stepAt: number}): Status`
- `Status = {kind: 'idle' | 'starting' | 'running' | 'waiting' | 'paused' | 'held' | 'stopped' | 'failed', reason: string, wait?: {state: string, elapsedMs: number, limitMs: number}}`
  - `waiting` comes from a last step with status `expecting`. Its target and limit come from the `expect` of the fired event.
  - `failed` comes from status `error`, or a wait past its limit.
- `RunControls` shows ⏸ ■ while running (■ on the left, ⏸/▶ on the right) and ▶ alone when there is no run. Clicks call `api.hold`, `api.resume` and `api.stop`.

**Behaviour:**
- Bold status, grey reason. Waiting reads `等待 <state> · 3.2s / 10s`, live to the 0.1 s.
- At 600 px and below: an icon plus 2–3 words (`等待 <state> 3/10s`); the full reason is in a tooltip that also updates live.
- At 400 px the seconds drop as well.
- Never wraps.
- When the kind changes, the old words slide up and out over `--motion`.
- The dot before the scenario name takes the status colour.

- [ ] **Step 1: Write the failing tests:**
  - `expecting step is waiting with target and limit`: an event with `expect: {state:'list', timeout_ms:2000}` and 500 ms elapsed gives `wait: {state:'list', elapsedMs:500, limitMs:2000}`.
  - `past the limit is failed with reason`.
  - `stopped carries the logged reason`: `run.reason` is shown.
  - `no run is idle`.
  - `controls show play alone without a run`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Write the e2e: for widths 400, 600 and 750, the title bar's `scrollHeight` equals one line's height (no wrap), and the status has a non-empty `title` or tooltip.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): status sentence with reason and run controls`.

---

### Task 9: Canvas host and level 1

**Tickets:** plm2-canvas-nav, plm2-node-move, plm2-node-collapse, plm2-state-node, plm2-layout

**Files:**
- Create: `panel/src/domain/edges.ts`, `panel/src/domain/autoLayout.ts`, `panel/src/stores/canvas.ts`, `panel/src/stores/selection.ts`, `panel/src/canvas/GraphCanvas.vue`, `panel/src/canvas/level1.ts`, `panel/src/canvas/nodes/StateNode.ts`, `panel/src/components/CanvasControls.vue`, `panel/src/components/Breadcrumb.vue`, tests, `panel/e2e/canvas.spec.ts`

**Interfaces:**
- `pairEdges(scenario: UiScenario, steps: UiStep[]): PairEdge[]`
  - `PairEdge = {a: string, b: string, count: number, events: {id: string, from: string, to: string, count: number}[]}`
  - One edge per unordered pair, with `a` first in file order.
  - Counts come from `fired[]`, or from `rules[].outcome === 'fired'` when `fired` is empty (observe runs).
- `layoutStates(ids: string[], edges: PairEdge[], size: {w: number, h: number}): Record<string, [number, number]>`
  - Layered layout: BFS layers from the first state, columns by layer, rows inside a column. Gaps: 80 px horizontal, 60 px vertical.
  - Deterministic, no overlap.
- `useCanvas()`:
  - `level: {kind: 'states'} | {kind: 'state', id: string}`
  - `views: Record<string, {offset: [number, number], scale: number}>`, kept per level
  - `positions(scenario)`, `savePosition(scenario, id, pos)`, `resetLayout(scenario)`, `collapsed: Set<string>`
- `useSelection()`: `items: Ref[]`, `select(ref, additive)`, `clear()`.
  - `Ref` is a discriminated union: `{kind: 'state', id}`, `{kind: 'event', state, id}`, `{kind: 'node', state, event, list, index}`, `{kind: 'incident', id}` or `{kind: 'change', n}`.
- `GraphCanvas.vue` owns one `LGraphCanvas`.
  - It maps litegraph's selection, move-end, collapse and hover callbacks into the stores.
  - A drag never counts as a click: the litegraph `onNodeMoved` path never opens the inspector.
  - Dragging the canvas never selects.

**Behaviour (ComfyUI defaults; confirm each against the ticket):**
- The wheel zooms at the pointer.
- Dragging empty space, or Space + drag, pans.
- `.` or double-click on empty space fits, with a short smooth animation.
- `− 100% +` and ⤢ show a live percentage.
- `⋯` holds Reset layout and Minimap.
- A drag snaps to the grid only while Shift is held (owner, 2026-12-14, as ComfyUI), and then only near a line; a plain drag moves freely. Shift pressed or released mid-drag switches at once; both levels.
- Ctrl/Shift + click adds to the selection; Ctrl + drag on empty space box-selects. The selection moves together.
- Positions persist per scenario.
- The collapse dot animates from the node; a collapsed node's links attach to its title bar.
- **State node:**
  - Title: name and dwell (`run.dwell_ms`).
  - Body: the state's latest kept frame from `/api/scenarios/{id}/state-frames`.
  - A state not reached in this run shows that frame faint, with a "recorded" mark.
  - No frame at all shows a placeholder.
  - Footer: dwell share.
  - Badges: incident red, recovered green.
  - Unvisited states are drawn faint, never hidden.
- **Links:** one per pair, labelled with the count. The tooltip lists `event (from→to) ×n`.
- **Current state and trail:** the current state is lit, and the last 3 transitions fade.
- **Any time group:** a group titled `任何時候` holds `global_events` and `on_unknown`.

- [ ] **Step 1: Write the failing tests:**
  - `pairEdges merges both directions into one edge with per-event counts`.
  - `pairEdges counts observe runs from rules`.
  - `layoutStates never overlaps`: a 7-state toy graph gives pairwise-disjoint rectangles, and the result is the same on two runs.
  - `positions for removed states are dropped`.
  - `level 1 draws faint states without a run`, checked through `level1.build()` output flags.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `level1.build(doc, stateFrames, prefs): LGraph` and the canvas host.
- [ ] **Step 4:** Write the e2e `canvas.spec.ts`:
  1. **Zoom at pointer:** after one wheel step at (x, y), the graph point under (x, y) stays within 2 px. Read it through `window.__plm.canvas` (a test hook exposed only when `import.meta.env.MODE !== 'production'` or with `?e2e=1`).
  2. **Fit:** `.` changes the zoom percentage.
  3. **Drag, then reload:** dragging a node title by (100, 0) moves it, the inspector does not open, and after a reload the node is at the same position.
  4. **Collapse:** clicking the collapse dot collapses the node.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): level-1 state graph on litegraph`.

---

### Task 10: Level 2, entering a state, view-only

**Tickets:** plm2-enter-level, plm2-level2, plm2-view-only

**Files:**
- Create: `panel/src/canvas/level2.ts`, `panel/src/canvas/nodes/level2Nodes.ts`, `panel/src/domain/verdict.ts`, tests, `panel/e2e/level2.spec.ts`
- Modify: `GraphCanvas.vue`, `Breadcrumb.vue`, `stores/canvas.ts`

**Interfaces:**
- `verdictOf(rule: UiRule | undefined, event: UiEvent): {kind: 'fired' | 'blocked' | 'not_reached' | 'cooling' | 'disabled' | 'error', at?: number}`. `at` is the blocking condition's index.
- `level2.build(state: UiState, globals: UiEvent[], unknown: UiEvent[], rules: UiRule[] | null, frameUrl: string | null): LGraph`.
  - One group per event, stacked in priority order.
  - Inside each group, left to right: `Frame` → detector/condition nodes (one per `conditions[i]`) → `Decide` → action nodes → `Expect`.
  - The group title is `<n> <event id> · <verdict>`.
- `enterState(id)` and `leave()` on `useCanvas`.

**Behaviour:**
- **Entering a state:**
  - Ways in: ⤵ on the state node's title, Enter on a selected state, or 進入 in the inspector header. Double-click on a node does nothing.
  - The view zooms into the node and cross-fades in over `--motion`. Leaving zooms back to the node.
  - The breadcrumb reads `scenario › state`. Backspace or the breadcrumb goes back up.
  - Each level keeps its own view.
- **Nodes:**
  - Only nodes evaluated at the current step show a large preview: the frame crop at `region` with the box, score and bar.
  - The others show one line (score or verdict) and expand on click.
  - Blocked is grey, not red.
- **Any time group:** folds to its title when none of its events fired this step.
- **View only:**
  - Right-click on a node or on empty space opens a menu whose editing items are disabled, with the tooltip `編輯功能下一階段開放（目前只能檢視）`.
  - Add and delete are disabled alike.
  - Delete, Ctrl+Z and Ctrl+Y do nothing to the scenario.

- [ ] **Step 1: Write the failing tests:**
  - `verdictOf blocked at condition index`: `{outcome:'blocked', blocker:1}` gives `{kind:'blocked', at:1}`.
  - `level2 orders groups by priority`.
  - `any-time group folds when nothing fired`.
  - `view-only menu has no enabled edit item`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Write the e2e:
  1. Clicking ⤵ on `menu` changes the breadcrumb to `toy › menu`, and a group named `start` exists.
  2. Backspace returns to level 1 with the previous zoom percentage.
  3. Double-clicking a node keeps level 1.
  4. Pressing Delete with a node selected leaves `GET /api/scenarios/toy/drafts` unchanged.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): level-2 event wiring, entering states, view-only menus`.

---

### Task 11: Inspector content and frame viewer

**Tickets:** plm2-inspector-step, plm2-frame-viewer

**Files:**
- Create: `panel/src/components/InspectorState.vue`, `InspectorRules.vue`, `InspectorRun.vue`, `InspectorIncident.vue`, `FrameViewer.vue`, `panel/src/domain/viewport.ts`, tests, `panel/e2e/inspector.spec.ts`

**Interfaces:**
- `viewport.zoomAt(v: {scale, x, y}, factor: number, px: number, py: number)` returns a new view in which the image point under (px, py) stays fixed.
- `viewport.fit(img: {w, h}, box: {w, h})`.
- `viewport.toScreen(v, [x, y, w, h])` returns a CSS rect.
- `FrameViewer` props `{frameRef: string | null, frameState: FrameState, boxes: {rect: [x, y, w, h], label: string, ok: boolean}[]}`.
  - The wheel zooms at the pointer, dragging pans, and a double-click fits.
  - Zoom is kept across steps.
  - `cleared` shows the state's recorded frame faint, labelled 已清除 with the tooltip 只保留異常前後.
  - `none` shows an empty icon, labelled 沒有畫面, with the ticket's tooltip, and does no fetch.
  - Neither of these can zoom.
  - The frame area's lower edge is a `Sash` (Task 6).

**Behaviour:**
- The inspector follows the selection, as in the spec's Inspector table. Incident: reason, frames before and after.
- **Rules accordion:**
  - It opens on the fired rule at every step change.
  - Only one rule is open at a time, with open and close motion.
  - Clicking a condition opens its evidence.
  - The evidence boxes come from `conditions[].region`, `score` and `bar`.
- Scrubbing the timeline updates the inspector with no further click.

- [ ] **Step 1: Write the failing tests:**
  - `zoomAt keeps the point under the pointer`.
  - `toScreen aligns boxes at any scale`: at scale 2.5 with offset (13, 7), box `[10, 20, 30, 40]` maps to `{left: 38, top: 57, width: 75, height: 100}`.
  - `viewer shows no-frame label without fetching`.
  - `rules accordion opens the fired rule on step change`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Write the e2e. With the inspector open on run 1:
  1. Scrubbing to the first fired step shows an expanded rule containing `start`.
  2. After zooming the viewer twice, the box's bounding rect stays inside the image's rect.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): inspector per selection and zoomable frame viewer`.

---

### Task 12: Event log, filter, virtual list

**Tickets:** plm2-log, plm2-log-filter, plm2-log-virtual

**Files:**
- Create: `panel/src/domain/logLines.ts`, `panel/src/domain/logFilter.ts`, `panel/src/stores/log.ts`, `panel/src/components/EventLog.vue`, `panel/src/components/LogFilter.vue`, tests, `panel/e2e/log.spec.ts`

**Interfaces:**
- `buildLines(doc: UiRun): LogLine[]`
  - `LogLine = {i: number, seq: number, tMs: number, level: 'info' | 'warn' | 'error', kind: 'enter' | 'fire' | 'refuse' | 'pause' | 'stop' | 'swap' | 'wait', state: string | null, key: string, args: Record<string, string | number>}`
  - The text is rendered through i18n from `key` and `args`.
  - `appendStep(lines, step)` grows the list without recomputing earlier lines.
- `sectionize(lines: LogLine[], visible: (l: LogLine) => boolean): Row[]`
  - `Row = {type: 'head', section: number, line: LogLine, count: number, matched: number, dwellMs: number, warns: number} | {type: 'line', line: LogLine, times: number}`
  - Each `enter` line opens a section and is that section's header.
  - Consecutive lines in a section with the same level and text merge into one row with `times`.
- `parseFilter(q: string): {any: string[], not: string[]}`. Comma separates terms, `!` excludes, matching is case-insensitive. `matches(text, f)`.

**Behaviour:**
- **Closed by default:**
  - A button beside the timeline opens the log above it.
  - The count beside the button lights on warnings and errors.
- **Rows:**
  - Two fixed columns (time, step) with right-aligned numbers. A value equal to the row above is drawn faint.
  - Sticky section headers.
  - Row heights: 22 px for a row, 28 px for a header. Overscan 6.
  - Warn rows have a yellow background with a thick yellow left bar.
- **Follow and scroll:**
  - The log follows the tail when at the bottom.
  - Scrolling up stops following and shows "N 筆新的" to return to the bottom.
  - Clicking a row jumps to that step.
  - Clicking a timeline step scrolls the log to that step's row.
- **Filter:**
  - A filter box with level toggles. It shows `matches / total` only while filtering; with no match it says so and offers 清除篩選.
  - Esc clears the text first, then the levels.
  - F8 / Shift+F8 jump between matching steps, wrapping around.
  - While filtering, timeline steps with no match dim to 16% (32% for thin bands), and matching steps rise (12 → 18 px, thin 4 → 8 px), animated over 0.18 s.
  - Clearing the filter restores the previous scroll position.
- **Keyboard and screen readers:**
  - `role=tree` with `treeitem`, `aria-level` (1 for a header, 2 for a line), `aria-setsize` and `aria-posinset`.
  - One Tab stop.
  - ↑ ↓ Home End PageUp PageDown move; Enter jumps.
- **400 px:** the step column is hidden.

- [ ] **Step 1: Write the failing tests:**
  - `sections open on each state entry`.
  - `consecutive equal lines merge with a count`.
  - `filter comma is any and bang excludes`: `"menu,list"` matches both; `"!list"` drops list lines.
  - `5000 lines render under 60 row elements`: mount with 5000 lines at 600 px height and count the rendered row elements.
  - `follow stops when scrolled up and counts new lines`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement with `useVirtualizer` from `@tanstack/vue-virtual`, using `estimateSize` (22/28), `overscan: 6`, `scrollToIndex` and `getVirtualItemForOffset` for the sticky header.
- [ ] **Step 4:** Write the e2e:
  1. Open the log, type `start`, and check that the count text matches `/\d+ \/ \d+/`.
  2. F8 changes the timeline index.
  3. Esc clears the filter.
  4. Clicking a row moves the timeline to that step.
  5. At 400 px the step column is hidden.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): sectioned, filterable, virtual event log`.

---

### Task 13: Versions, drafts and review

**Tickets:** plm2-versions

**Files:**
- Create: `panel/src/stores/versions.ts`, `panel/src/stores/review.ts`, `panel/src/components/VersionChip.vue`, `VersionsPopover.vue`, `ReviewBar.vue`, `InspectorChange.vue`, `panel/src/components/Toasts.vue`, tests, `panel/e2e/versions.spec.ts`

**Interfaces:**
- `useVersions()`:
  - `live`, `goingLive`, `pinned`, `pending`, `history`, `drafts`
  - `refresh()`
  - `goLive(n)`, `reject(n)`, `restore(n)`, `pin(v)`, `unpin()`
  - It updates from the socket's `live` and `pending` items.
- `useReview()`:
  - `active`, `draft`, `changes: Change[]`, `at: number`, `seen: Set<number>`
  - `enter(n)` saves a snapshot `{level, views, selection, inspectorOpen}`.
  - `next()` and `prev()` wrap around with a toast.
  - `leave()` restores the snapshot exactly.
  - `markFor(ref): 'changed' | 'new' | null` drives the canvas's purple dashed marks.
- `useToasts().show(text, {undo?: () => void})`.

**Behaviour:**
- **The list (the chip opens it):**
  - Drafts come first, each with:
    - its title;
    - "N 處改動：places";
    - verify `認得 a/b 個畫面 · N 個決定改變`, yellow when N > 0;
    - the keys 審閱 (text button), 上線 (accent) and 退回草稿 (trash).
  - Then the versions.
- **Actions:**
  - Go-live and reject never confirm. The toast reads `v<n> 上線中 · 撤回` and its undo works.
  - Going live while pinned moves the pin.
- **Review:**
  - Entering review closes the list.
  - A 36 px review bar slides down under the title bar.
  - Every change is marked on the object it changes. A scenario setting is marked by a badge at the canvas's bottom left.
  - F7 / Shift+F7 or ▴ ▾ move through the changes. Each move:
    - enters or leaves a level as needed;
    - pans to the change;
    - selects it;
    - shows in the inspector: place, sentence, before → after, the raw diff (− red, + green), the hit steps and 全部改動.
  - The progress cells light as changes are seen. 上線 is a text button until all are seen, then accent, and always clickable.
  - ← → stay timeline keys.
  - Esc leaves review and restores the previous view.
- **Offline:** review is still readable, but go-live and reject are disabled with the ticket's tooltip.

- [ ] **Step 1: Write the failing tests:**
  - `leave restores level, views, selection and inspector`.
  - `next wraps with a notice`.
  - `go-live button is accent only when all seen`.
  - `going live while pinned moves the pin`, with a stubbed API that records the calls.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Changes come from `api.draftChanges(id, n, locale)`.
- [ ] **Step 4:** Write the e2e on the fixture's pending draft:
  1. The chip shows 1 pending.
  2. 審閱 shows the review bar and `1/1`.
  3. F7 selects the change, and the inspector shows `0.9`.
  4. Esc restores level 1.
  5. 上線 shows the toast. Then click 撤回. Check through the API that `live` is back where it started.
  6. The fixture is rebuilt per run, so this is safe.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): versions, drafts and change-by-change review`.

---

### Task 14: Run start

**Tickets:** plm2-run-start

**Files:**
- Create: `panel/src/stores/runStart.ts`, `panel/src/components/RunStartPopover.vue`, `panel/src/components/RunPicker.vue`, tests, `panel/e2e/runstart.spec.ts`

**Interfaces:**
- `useRunStart()`:
  - `open()`, `close()`
  - `targets`, `target`, `mode: 'observe' | 'safe' | 'live' | null`, `phase: 'idle' | 'starting' | 'error'`, `error`
  - `start()` POSTs `{scenario, target, mode}` once.
  - `rememberedMode()` returns `observe` or `safe` from prefs. `live` is never stored, and is cleared whenever the popover closes.
- `RunPicker`: the `scenario #run ▾` list. Newest first; a running run is marked. Picking one loads it; ⏭ returns to the live run.

**Behaviour:**
- **Opening:** ▶ (shown only with no run) opens a popover grown from ▶. Focus goes to the selected tab. Tab cycles inside the popover. Esc or a click outside closes it.
- **Tabs:**
  - Listed with their title and URL host. The last-used tab is preselected.
  - When there is none, the popover explains how to open the debug Chrome and offers ⟳.
- **Mode:**
  - A three-way segment: 觀察 / 安全 / 實際操作, each with a tooltip saying whether input is sent.
  - ← → move between segments, stop at the ends and never wrap onto 實際操作.
  - On first use nothing is preselected, and 開始 stays disabled until a mode is picked.
- **Starting:**
  - Only these start a run: a click on 開始, Enter on 開始, or Ctrl+Enter.
  - The key that opened the popover, a key repeat, or Enter on a tab or mode never starts.
  - While 開始中…, Esc cancels. A disconnect sends nothing and says so.
- **Errors:** a closed tab, a run started elsewhere, or a dropped daemon is shown in the popover with focus on it. Nothing starts.
- **After a start:**
  - A mode tag stays visible: observe grey, safe teal, live red.
  - The first log line is `開始 #run · mode · tab · 跑 v<live>`.
  - The run survives a reload.

- [ ] **Step 1: Write the failing tests:**
  - `live mode is never remembered`.
  - `start is disabled until a mode is chosen on first use`.
  - `enter on a mode does not start`.
  - `start during disconnect sends nothing`: the stubbed fetch gets 0 calls.
  - `a second start while starting is ignored`: one POST.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Write the e2e. With no Chrome on 59997, `/api/targets` returns 503. ▶ opens the popover, the no-tab message and ⟳ show, and 開始 is disabled. No run is started.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): explicit run start with target and mode`.

---

### Task 15: Agent composer and "這張其實是…"

**Tickets:** plm2-agent, plm2-judge

**Files:**
- Create: `panel/src/domain/handoff.ts`, `panel/src/stores/agent.ts`, `panel/src/components/AgentComposer.vue`, `panel/src/components/JudgeMenu.vue`, tests, `panel/e2e/agent.spec.ts`

**Interfaces:**
- `buildHandoff(ctx: HandoffContext): {note: string, prompt: string, context: object, scenario: string, incident?: string}`
  - `HandoffContext = {said: string, scenario: {id, version}, run: {id, mode, status} | null, place: {level, selection}, step: {seq, state, fired, frameRef | null, frameState}, judgements: {seq: number, as: string | 'transition'}[], marks: Mark[], review?: ReviewContext}`
  - The prompt has fixed sections in this order: 作者說 / 腳本與版本 / 執行狀態 / 位置 / 這一步 / 可讀的圖片. Section titles go through i18n.
  - A cleared step writes `畫面已清除，沒有圖片可附`. A none step writes `沒有畫面，沒有圖片可附`.
- `useAgent()`:
  - `open`, `text`, `judgements`
  - `send()` calls `api.handoff`; `undo()` calls `api.withdrawHandoff` and reopens with the text.
  - `preview` is computed and updates live.
- `JudgeMenu` sits beside the state name in the inspector header and offers the states plus 過場（正常）. A judgement is recorded only on the agent store. The line `第 #N 步這張是：…` shows only on its own step and is removable with ×.

**Behaviour:**
- The composer grows out of the chat icon and has focus in its text field.
- Its header row holds the grey "where you are" text and a 28 × 28 × placed 4 px from the edge, the same as the inspector's ×.
- ×, Esc or a click outside collapses it back to the icon. Text and marks are kept.
- Tab order: × → text → 預覽 → (📍) → 交給 agent, cycling.
- **Sending:** Ctrl+Enter sends. The toast reads `已交給 Agent · 復原`.
- **Preview:** the exact text the agent will receive. It wraps at spaces and never splits a number.
- Opening the composer closes the versions list.

- [ ] **Step 1: Write the failing tests:**
  - `handoff sections are in fixed order`.
  - `cleared step says no image to attach`.
  - `judgement shows only on its own step`.
  - `undo withdraws and restores text`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Write the e2e:
  1. Open the composer, type, and open 預覽. The preview contains `toy` and `#`.
  2. Send. `GET /api/handoffs` lists one handoff.
  3. Click 復原. Its state becomes `withdrawn`.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): agent composer with live preview and state judgements`.

---

### Task 16: Feedback marks

**Tickets:** plm2-feedback-marks

**Files:**
- Create: `panel/src/domain/markTarget.ts`, `panel/src/stores/marks.ts`, `panel/src/components/MarkLayer.vue`, tests, `panel/e2e/marks.spec.ts`
- Modify: `AgentComposer.vue`, `GraphCanvas.vue`, `FrameViewer.vue`, `Timeline.vue`, `EventLog.vue` (add `data-mark` attributes)

**Interfaces:**
- `MarkTarget = {kind: 'dom', ref: string, name: string} | {kind: 'node', ref: Ref, name: string} | {kind: 'frame', frame: string, box: [x, y, w, h]} | {kind: 'box', rect: DOMRect}`
- `hitTest(x: number, y: number): MarkTarget | null`. The frame viewer is tested first (frame pixels), then the canvas (litegraph `getNodeOnPos` and `getGroupOnPos`), then the closest `[data-mark]` element.
- `useMarks()`:
  - `picking`, `marks: {n, target, text}[]`
  - `start()`, `pick(target)`, `remove(n)` (renumbers), `goTo(n)`
  - `goTo` restores the place: it changes level, pans, reopens the inspector at the step, jumps the timeline, opens the log or switches the run as needed. It flashes the outline once (a 1 s static highlight under reduced motion). It then opens the composer beside the mark with the caret at the end of that mark's `@圖片N` line.
  - Each mark adds the line `@圖片N 說明` to the composer text.
  - On send, the panel screenshot with the badges drawn is attached as `screenshot` (base64 via `html-to-image`).

**Behaviour:**
- **Picking:**
  - 📍 in the composer, or Alt+click anywhere, starts picking.
  - Hovering highlights the target with its name. A click marks it; a drag marks a free box.
  - The composer shrinks into 📍 while picking. 完成 or Esc ends.
- **Badges:**
  - Hovering a badge shows a dashed outline only; the canvas does not move.
  - Clicking a badge, or Enter on a focused badge, runs `goTo`.
  - A mark whose target is gone shows its thumbnail and "原本的位置已不在".

- [ ] **Step 1: Write the failing tests:**
  - `hitTest prefers frame pixels over the canvas`.
  - `remove renumbers marks`.
  - `goTo enters the level and selects the node`.
  - `mark adds an @line to the composer`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Write the e2e:
  1. Pick a state node and the frame viewer, then send.
  2. The handoff's context carries 2 marks, one with a `frame` and a 4-number box.
  3. The handoff has a screenshot, checked with `GET /api/handoffs`.
- [ ] **Step 5:** Run all gates. Expected: PASS.
- [ ] **Step 6:** Commit `feat(panel): pick-to-mark feedback for the agent`.

---

### Task 17: Verification sweep and evidence

**Tickets:** all 25 (evidence for `shipped`)

**Files:**
- Create: `panel/e2e/checklist.spec.ts`, `panel/e2e/evidence.spec.ts`
- Modify: `docs/superpowers/specs/2026-12-08-author-panel-redesign.md` (Status: phase 1 built; checklist items marked built or stated why not). These are stated as not built in phase 1:
  - R16 score-drift trend: no per-detector score history is served.
  - R14 per-target last-frame age: one hosted run is shown.
  - Level-2 preprocess image previews: no per-node outputs are served.

**checklist.spec.ts** walks the spec's Expectations checklist on the fixture at 750 px:
- drag, zoom, sash, collapse;
- enter and leave a level;
- scrub, disconnect.

It fails on any miss, any sideways scroll and any console error.

**evidence.spec.ts:**
- Screenshots each ticket's key view at 400, 600, 750, 1000 and 1200 px, light and dark, into `panel/test-results/evidence/<ticket>/`. This folder is ignored by git.
- Records motion durations: the computed `transition-duration` of the inspector, log, review bar and composer is between 120 and 200 ms.

- [ ] **Step 1:** Write both specs. Run them. Expected: FAIL only where a behaviour is missing. Fix those in the owning component, TDD first, before going on.
- [ ] **Step 2:** Run all gates, Python included. Expected: PASS.
- [ ] **Step 3:** Commit `test(panel): expectations checklist and shipping evidence`.
- [ ] **Step 4 (controller):**
  1. Start the panel for the owner: `uv run playlikeme serve --port 8791 --workspace D:/GitHub/PlayLikeMe/.claude/testws2 --ui-dir D:/GitHub/PlayLikeMe/panel/dist`, from the daemon worktree.
  2. Set each ticket to `shipped` with its evidence folder and a `changes` row.
  3. Hand over the link for the owner's acceptance.
