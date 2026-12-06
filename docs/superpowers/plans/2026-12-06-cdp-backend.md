# CDP Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run a scenario against a page in a real Chrome over the DevTools
Protocol (CDP): Chrome renders the frames and receives the input, so the
window can sit behind others and the user keeps the mouse.

**Architecture:** `src/playlikeme/backends/cdp/` holds three layers: a small
JSON-RPC transport over a websocket, a Chrome launcher and target finder,
and `CdpBackend`, which implements the backend interface from the engine
core. A spike runs first, against a generic test page, to measure what the
design leaves open. A toy page that serves the engine tests' toy world then
proves the whole stack end to end in a real browser.

**Tech Stack:** Python 3.12, uv, `websocket-client` (new dependency), Chrome
136+, the engine core (`Backend`, `Frame`, `Runner`).

**Spec:** [docs/design.md](../../design.md) (Phases, Backend interface,
Running many scenarios: capabilities; Spikes: 4), [CLAUDE.md](../../../CLAUDE.md),
and the engine-core plan's ledger rulings carried below.

## Global Constraints

- Every new `.py` file starts with the project header (see CLAUDE.md); no
  Klick'r code is adapted here.
- Examples, fixtures and docs are generic. No real game, site, URL or
  account appears anywhere; tests use pages written for the purpose.
- `uv` only. `websocket-client` is the one new runtime dependency (a
  reviewed platform change, per design.md, ComfyUI: per-node dependencies).
- The debug Chrome uses its own profile under the user data directory
  (`<user data>/PlayLikeMe/chrome-profile`), never the user's default
  profile. Chrome 136+ refuses a debug port on the default profile.
- Default debug port **9333**, not 9222. Chrome's own "remote debugging"
  toggle opens 9222 on the everyday browser.
- Frames are device pixels of the page viewport. CDP input takes CSS pixels,
  so every input coordinate is divided by `devicePixelRatio`.
- Every successful capture gets a new `seq`, even when the image is
  unchanged (engine-core ruling: the stall check relies on it).
- A gesture always releases what it pressed, even when a call fails midway.
- No test or spike opens a real game. Tests that need Chrome are marked
  `chrome` and skipped when Chrome is not installed.
- Verification per task: `uv run pytest -q` and
  `uv run python -m pyflakes src tests spike` both clean.

## Known from earlier measurement

These were measured before this plan, so the spike confirms them rather than
rediscovering them:

| Fact | Consequence |
|---|---|
| `Page.captureScreenshot` with `fromSurface: true` and no `clip` costs about 0.5 s for a full-HD page | Steps run at about 2 per second; `frame_stall_ms` and timeouts must allow for that |
| A `clip` makes Chrome re-lay out the page at the clip width | Never pass `clip`; crop in Python |
| A minimised window is `hidden`: Chrome paints nothing and a capture never returns | Check `document.visibilityState` before capturing; every call has a timeout |
| A covered window keeps painting only with `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding`, `--disable-background-timer-throttling` | The launcher always passes them |
| `Input.dispatchMouseEvent` reaches canvas games, and so does `mouseWheel` | Input needs no OS cursor; `deltaY` is positive downwards |
| `Browser.setWindowBounds` lands about 2 DIP off and ignores sizes while maximised | Resizing reads back and corrects once; it un-maximises first |

## Review Focus

1. **Chrome closes or crashes mid-run.** Expected: the next capture raises
   `BackendError` within the call timeout, and the runner pauses with
   `CAPTURE_STALLED`. Never a hang. Test in Task 3.
2. **The window is minimised.** Expected: capture raises `BackendError`
   ("minimised") at once instead of waiting for a frame that never comes.
   Test in Task 3.
3. **A display scaled to 125 %.** Expected: a click at frame pixel (x, y)
   is dispatched at (x / 1.25, y / 1.25) CSS px. Test in Task 3.
4. **An error between press and release.** Expected: `mouseReleased` is
   still sent. Test in Task 3.
5. **Two tabs match the target pattern.** Expected: `attach` refuses and
   names both, never picks the first. Test in Task 2.

---

## File Structure

```
pyproject.toml                               + websocket-client; pytest marker "chrome"
src/playlikeme/backends/cdp/__init__.py      exports CdpBackend, launch_chrome
src/playlikeme/backends/cdp/transport.py     Transport, CdpError
src/playlikeme/backends/cdp/chrome.py        find_chrome, chrome_args, launch_chrome, list_targets, pick_target
src/playlikeme/backends/cdp/backend.py       CdpBackend
src/playlikeme/cli.py                        + chrome, run
spike/cdp_measure.py                         the measurement spike (generic test page)
spike/pages/measure.html                     canvas page for the spike
docs/spikes/cdp.md                           measured results
tests/pages/toy.html                         the toy world as a page (screens as images)
tests/fixtures/page_server.py                local HTTP server for test pages
tests/test_cdp_transport.py, test_cdp_chrome.py, test_cdp_backend.py, test_cdp_e2e.py
```

---

### Task 1: Spike: measure CDP on a generic page

Measures what the table above does not settle, on a page we wrote. Nothing
here is production code; the deliverable is `docs/spikes/cdp.md`.

**Files:**
- Create: `spike/pages/measure.html`, `spike/cdp_measure.py`, `docs/spikes/cdp.md`
- Modify: `pyproject.toml` (add `websocket-client>=1.8`), `uv.lock`

**The page:** a full-window canvas that redraws a frame counter every
animation frame, logs every `pointerdown`/`pointerup`/`wheel` with its CSS
coordinates into `window.events`, and draws a marker where it was clicked.

**The script** (`uv run python spike/cdp_measure.py`): starts Chrome with the
launch flags and its own temporary profile, opens the page from a local
HTTP server, then measures and prints:
1. Capture latency over 30 shots, PNG against JPEG quality 90, at 1280x720
   and 1920x1080 window sizes (median and 95th percentile).
2. Whether every capture shows a new counter value: does Chrome paint
   between shots?
3. Covered: open a second window on top with `Target.createTarget`
   (`newWindow: true`) and check that the counter still advances.
4. Minimised: `Browser.setWindowBounds` with `windowState: minimized`.
   Record `visibilityState` and whether a capture with a 3 s timeout returns.
5. Input: 20 clicks at random frame pixels. Compare `window.events` CSS
   coordinates with frame / `devicePixelRatio` (maximum error in px). Check
   that pointer and wheel events arrive with the expected `buttons` and the
   `deltaY` sign.
6. `devicePixelRatio` as Chrome reports it on this machine.

- [ ] **Step 1:** Write the page and the script.
- [ ] **Step 2:** Run it. Chrome opens a window of its own for about a
  minute; it does not touch any other browser or game.
- [ ] **Step 3:** Write `docs/spikes/cdp.md` with the measured numbers and
  what each changes in Tasks 2-5. Where a measurement contradicts the
  table above, the measurement wins: record it, and amend the constraint
  in this plan with a `Ruling:` line in the ledger.
- [ ] **Step 4: Commit** `spike(cdp): measure capture, occlusion and input over CDP`

---

### Task 2: Transport and Chrome launcher

**Files:**
- Create: `backends/cdp/__init__.py`, `backends/cdp/transport.py`, `backends/cdp/chrome.py`
- Test: `tests/test_cdp_transport.py`, `tests/test_cdp_chrome.py`

**Interfaces:**
- Produces:
  - `CdpError(BackendError)`.
  - `Transport(ws, timeout_s: float = 10.0)` around any object with
    `send(str)`, `recv() -> str`, `settimeout(float)`, `close()`.
    `call(method: str, **params) -> dict` sends `{"id", "method", "params"}`
    and reads until the reply with that id, skipping events. An `"error"`
    reply → `CdpError("<method>: <message>")`. A timeout, closed socket or
    any `OSError` → `CdpError("<method>: no reply (<reason>)")`. Calls are
    serialised by a lock. `Transport.connect(ws_url, timeout_s)` opens a
    `websocket-client` connection with `suppress_origin=True`.
  - `find_chrome() -> Path`: Windows (`PROGRAMFILES`, `PROGRAMFILES(X86)`,
    `LOCALAPPDATA` + `Google/Chrome/Application/chrome.exe`), macOS
    (`/Applications/Google Chrome.app/...`), Linux (`google-chrome`,
    `chromium` on `PATH`); `CdpError` naming the places tried.
  - `chrome_args(port: int, profile: Path, url: str | None, headless: bool = False) -> list[str]`:
    the port, `--user-data-dir`, the three background flags,
    `--no-first-run`, `--no-default-browser-check`, `--headless=new` when
    asked, and the url last.
  - `default_profile() -> Path`: `<user data>/PlayLikeMe/chrome-profile`
    (`%APPDATA%` on Windows, `~/Library/Application Support` on macOS,
    `$XDG_DATA_HOME` or `~/.local/share` on Linux).
  - `launch_chrome(url: str | None = None, port: int = 9333, profile: Path | None = None, headless: bool = False, wait_s: float = 15) -> subprocess.Popen`:
    starts Chrome and waits until `list_targets(port)` answers.
  - `list_targets(port: int = 9333) -> list[dict]`: `GET /json/list` on
    127.0.0.1. No listener → `CdpError("no Chrome on debug port <port>; start one with: playlikeme chrome")`.
    An HTTP error status → `CdpError("port <port> is held by something that is not a debug Chrome (HTTP <code>)")`.
  - `pick_target(targets: list[dict], pattern: str) -> dict`: page targets
    whose URL or title contains `pattern` (case-insensitive). None →
    `CdpError` listing the open tab titles. More than one →
    `CdpError("<n> tabs match '<pattern>': <title1>, <title2>")`.

- [ ] **Step 1: Write the failing tests** (a `FakeWs` in the test file
  replays scripted messages; an `http.server` on a free port stands in for
  `/json/list`)

```python
def test_call_skips_events_and_matches_id():         # event, other id, our id -> our result
def test_error_reply_raises_with_method():           # {"error": {"message": "nope"}} -> CdpError("Page.x: nope")
def test_timeout_raises_not_hangs():                 # recv raises timeout -> CdpError within timeout
def test_closed_socket_raises():                     # recv raises ConnectionResetError -> CdpError
def test_chrome_args_have_background_flags(tmp_path):
def test_chrome_args_never_use_default_profile(tmp_path):  # --user-data-dir always present
def test_list_targets_no_listener():                 # closed port -> "no Chrome on debug port"
def test_list_targets_wrong_listener():              # server answers 404 -> "held by something"
def test_pick_target_one_match():
def test_pick_target_none_lists_tabs():
def test_pick_target_two_matches_refused():          # names both titles
def test_pick_target_ignores_non_pages():            # service_worker with the pattern is skipped
```

- [ ] **Step 2-4:** fail, implement, pass.
- [ ] **Step 5: Commit** `feat(cdp): transport and Chrome launcher`

---

### Task 3: `CdpBackend`

**Files:**
- Create: `backends/cdp/backend.py`
- Test: `tests/test_cdp_backend.py`

**Interfaces:**
- Consumes: `Transport`, `list_targets`, `pick_target`, `Backend`, `Frame`, `Clock`.
- Produces: `CdpBackend(clock: Clock, port: int = 9333, transport_factory=Transport.connect, timeout_s: float = 10.0)`.
  - `name = "cdp"`; `capabilities = Capabilities(background_input=True, needs_focus=False, survives_minimise=False, parallel_safe=True)`.
  - `attach(target: str)`: `pick_target(list_targets(port), target)`,
    connect, read `devicePixelRatio`. `detach()` closes.
  - `capture() -> Frame`: first `Runtime.evaluate` of
    `[document.visibilityState, innerWidth, innerHeight, devicePixelRatio]`.
    `hidden` → `BackendError("the game window is minimised; Chrome does not draw it")`.
    Then `Page.captureScreenshot(format="png", fromSurface=True, captureBeyondViewport=False)`
    with no `clip`, decoded to BGR. `seq` increases by one on every success.
    `t_ms = clock.now_ms()`. The dpr is refreshed from the same evaluate,
    so moving the window to another display takes effect at once.
  - `click(p, button)`: `mouseMoved` to p, `mousePressed`, `mouseReleased`,
    each at `(p.x / dpr, p.y / dpr)` with `button` and `clickCount=1`. The
    release is in a `finally`. `drag(a, b)`: press at a, 8 evenly spaced
    `mouseMoved` with `buttons=1`, release at b, the release in a
    `finally`. `wheel(p, dy)`: `mouseWheel` at p with `deltaY = dy`
    (positive scrolls down). `key(k)`: `keyDown` then `keyUp` with `key=k`.
  - `health() -> Health`: `alive` = the transport answers;
    `visible` = not hidden; `rendering` = alive and visible.
  - Any `CdpError` from the transport surfaces as `BackendError`, which the
    runner already turns into `CAPTURE_STALLED`.

- [ ] **Step 1: Write the failing tests** (a `FakeTransport` records calls
  and returns canned replies: a PNG made with `cv2.imencode`, a
  visibility tuple)

```python
def test_capture_returns_frame_and_new_seq_each_time():   # same image twice -> seq 0, 1
def test_capture_minimised_raises_at_once():              # "hidden" -> BackendError, no captureScreenshot call
def test_capture_never_sends_clip():
def test_click_divides_by_dpr():                          # dpr 1.25, click (500, 250) -> x 400, y 200
def test_click_releases_after_failed_press():             # mousePressed raises -> mouseReleased still sent, error re-raised
def test_drag_releases_after_failed_move():
def test_wheel_sign():                                    # wheel(p, 120) -> deltaY 120
def test_transport_error_becomes_backend_error():         # CdpError on capture -> BackendError
def test_runner_pauses_when_chrome_goes_away(toy_scenario):  # FakeTransport starts failing -> CAPTURE_STALLED with the reason
def test_health_reports_hidden():
```

- [ ] **Step 2-4:** fail, implement, pass.
- [ ] **Step 5: Commit** `feat(cdp): a backend that drives a Chrome tab`

---

### Task 4: End to end in a real Chrome

The engine-core toy world, served as a page, run by the real runner through
the real backend in a headless Chrome.

**Files:**
- Create: `tests/pages/toy.html`, `tests/fixtures/page_server.py`, `tests/test_cdp_e2e.py`
- Modify: `pyproject.toml` (marker `chrome: needs a local Chrome`), `tests/conftest.py`

**The page:** shows `screens/<name>.png` in an `<img>` at 1:1 and switches
screen on `pointerdown` inside the same button rectangles as `ToyBackend`
(passed in as JSON next to the images). It exposes `window.toy = {screen,
chosen_row}` for assertions. The test writes the PNGs with `render()` from
`tests/fixtures/toy.py`, so the templates cut by `write_toy_scenario`
match them.

**Interfaces:**
- Produces: `serve(dir: Path) -> tuple[str, Callable[[], None]]` (base URL,
  stop) in `page_server.py`; a session fixture `chrome` that launches
  headless Chrome with a temporary profile on a free port, and skips with
  a reason when `find_chrome()` fails.
- The test sets `Emulation.setDeviceMetricsOverride(width=640, height=360,
  deviceScaleFactor=1, mobile=False)`, so frames are exactly 640x360 on
  any display.

- [ ] **Step 1: Write the failing tests**

```python
@pytest.mark.chrome
def test_toy_happy_path_in_chrome(chrome, toy_page):   # LIVE run -> states menu, list, result; window.toy.chosen_row == 1
@pytest.mark.chrome
def test_observe_sends_nothing_in_chrome(chrome, toy_page):  # OBSERVE -> window.toy.screen stays "menu"
@pytest.mark.chrome
def test_frames_match_templates_in_chrome(chrome, toy_page): # core.match on the menu marker scores > 0.98
@pytest.mark.chrome
def test_closing_the_tab_pauses(chrome, toy_page):     # Target.closeTarget mid-run -> CAPTURE_STALLED, no hang (< timeout + 1 s)
```

- [ ] **Step 2-4:** fail, implement, pass. A run here takes seconds, not
  minutes; if captures are slower than the spike measured, record it.
- [ ] **Step 5: Commit** `test(cdp): run the toy world end to end in Chrome`

---

### Task 5: CLI: `playlikeme chrome` and `playlikeme run`

**Files:**
- Modify: `cli.py`
- Test: `tests/test_cli.py`

**Interfaces:**
- `playlikeme chrome [url] [--port 9333] [--profile DIR]`: launches the
  debug Chrome and prints the port and the profile folder. If the port is
  already answering, it says so and exits 0.
- `playlikeme run <scenario> --target <pattern> [--mode observe|safe|live] [--port 9333] [--incidents DIR] [--max-steps N]`:
  default mode `observe`. Attaches `CdpBackend`, prints the same per-step
  lines as `replay`, and stops on pause (exit 2) or Ctrl+C (exit 130,
  having released any input). `live` prints one warning line first:
  `live mode sends input to <tab title>`.

- [ ] **Step 1: Write the failing tests**

```python
def test_run_requires_target(toy_dir, capsys):        # missing --target -> exit 2 with usage
def test_run_default_mode_is_observe():               # parser default
def test_run_reports_missing_chrome(toy_dir, capsys): # nothing on the port -> exit 1, "playlikeme chrome"
@pytest.mark.chrome
def test_run_against_toy_page(chrome, toy_page, capsys):  # observe run prints menu lines
```

- [ ] **Step 2-4:** fail, implement, pass.
- [ ] **Step 5: Commit** `feat(cli): launch the debug Chrome and run a scenario on a tab`

---

## After this plan

- A check against a real game tab, in Observe mode, run only when the user
  asks; scenarios used for it are user data and stay out of the repo.
- Next plans: pattern nodes with anchor-relative regions, Find all, and a
  Suggest-threshold tool (moving panels and thin margins seen on recorded
  frames); then MCP and the author panel.
