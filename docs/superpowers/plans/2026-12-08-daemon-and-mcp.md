# Daemon and MCP Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `playlikeme serve` runs one local process that owns every scenario, runner and file. It exposes three things on 127.0.0.1:
- a JSON API and a WebSocket stream for the panel (plan 5);
- an MCP server for coding agents;
- frames as PNG.

All three go through the `Authoring` facade from plan 2. Recorded frame folders can be replayed into runs that the panel and the agent read.

**Architecture:** A new package, `playlikeme.daemon`, with these parts:
- an ASGI app (Starlette) behind one security middleware;
- a `RunnerHost` that runs each runner on its own worker thread;
- an in-process `Bus` that fans `StepReport` summaries out to WebSocket clients without ever blocking a runner;
- a `wire` module that turns every view into JSON, and is the only place that does;
- an MCP server (official Python SDK, `FastMCP`), mounted at `/mcp`.

Tool logic lives in plain functions (`playlikeme.mcp.tools`) so it is tested without a transport. `playlikeme serve` is a new CLI command.

**Tech Stack:** Python 3.12, uv, pytest, Starlette, uvicorn, `mcp>=1.30,<2` (the 1.x line the spike proved; it already depends on starlette, uvicorn and httpx). There is no frontend in this plan.

**Spec:** [docs/superpowers/specs/2026-12-07-author-panel-mcp.md](../specs/2026-12-07-author-panel-mcp.md), sections "Daemon", "MCP server", "Notifying the agent" (layers 1 and 5 only) and build-order steps 4–5.

**This is plan 3 of 5:**
1. Engine observability
2. Store and authoring core
3. Daemon and MCP server (this plan)
4. Claude Code plugin
5. Panel port

The branch `feat/daemon-mcp` is stacked on `feat/store-authoring`. Task 1 lands plan 2's carried items first.

## Global Constraints

- **Loopback only.** Bind `127.0.0.1`. Every request to `/api`, `/ws`, `/mcp` and `/frames` passes three checks, or is refused:
  - the `Host` check: `127.0.0.1:<port>` or `localhost:<port>`;
  - the `Origin` check: absent, or `http://127.0.0.1:<port>` / `http://localhost:<port>`;
  - the token check: header `Authorization: Bearer <token>`, or query `?token=` for `/ws` and `/frames`. Compare with `hmac.compare_digest`.
- **Token and lock file.** The token is 32 url-safe bytes from `secrets`, kept in `<workspace>/token` (created 0600 with O_EXCL where the OS supports modes) and reused on every start, so the plugin's MCP config keeps working without hand edits; deleting the file rotates it. `<workspace>/daemon.json` repeats it with the port and pid, with file mode 0600 where the OS supports it.
- **Default port** `47615`. Override with `--port`.
- **No git words and no commit ids reach a client.** Responses never contain a sha, a branch, a ref or the word "commit". `Version.commit` is never serialized. A test scans every route's JSON for `[0-9a-f]{40}`. The one exception: a missing git (`GitMissing`) is a setup problem the author must fix, so the API answers 503 `{"error": "PlayLikeMe needs git to keep scenario versions; install git and restart"}`.
- **The agent never makes anything live.** MCP has no `go_live`, `pin`, `unpin`, run control or game input. Only the API does, which is the author's.
- **Errors are one plain sentence.** A `StoreError` and its subclasses become HTTP 4xx `{"error": "<message>"}`. The store's internal failures (`StoreBroken`, raised by the git wrapper) are 500 `{"error": "the scenario store failed"}`, logged with their traceback. Anything else becomes 500 `{"error": "internal error"}` and is logged with its traceback to the daemon log. MCP tools raise `ToolError` with the same sentence.
- **A runner is never blocked by a client.** Bus subscribers get bounded queues that drop the oldest item.
- **Generic only.** No real game in code, tests or docs. Tests use the toy fixtures and `ReplayBackend`. Never drive a real game to test.
- **Behaviour unchanged.** `tests/test_corpus.py` is untouched. `playlikeme check/replay/run` behave as today.
- **Engine clock only** for stamps. Tests use `FakeClock`.
- **Commits:** one per task, with the trailer naming the model that wrote the code.
- **Verification:** `uv run pytest -q` is green after every task, and `uv run --extra dev python -m pyflakes src tests` reports nothing.

## Review Focus

1. **A foreign page or rebinding attack.** A request with `Host: evil.test:47615`, or `Origin: http://evil.test`, or a missing or wrong token is refused on every surface: `/api`, `/ws`, `/frames` and `/mcp`. → Task 2 `test_foreign_host_origin_token_refused_everywhere`, extended in Tasks 5–7 as each surface lands.
2. **A slow or dead WebSocket client.** A subscriber that never reads cannot delay `Runner.step()`. Its queue drops the oldest items, and it receives a `{"type": "gap"}` marker. → Task 3 `test_slow_subscriber_never_blocks_step`.
3. **A runner that raises.** The run ends as `error` with one sentence on the bus and in `/api/status`. The daemon keeps serving and other runners keep stepping. → Task 3 `test_runner_exception_is_isolated`.
4. **Huge frames in an MCP result.** `get_incident` returns at most 3 images, each at most 1280 px on its long side and cropped to the marks' or evidence's region when there is one. The other frames are listed by ref. → Task 7 `test_incident_images_are_capped`.
5. **A second daemon or a stale lock file.**
   - A second `serve` on a live daemon exits 1 with one sentence that names the running URL.
   - A `daemon.json` whose pid is dead, or whose port does not answer, is replaced.
   → Task 8 `test_second_serve_refuses`, `test_stale_lock_is_replaced`.

6. **Demo vs real.** The UI is judged on a real loaded scenario and a real replayed run, never on baked data. Every field the approved demo reads exists in `/api/ui/run` or is an explicit, documented `null`. → Task 9 `test_ui_run_contract_keys_match_doc`.
---

## Package layout (decided here)

```
src/playlikeme/daemon/
  __init__.py
  app.py        create_app(...) -> Starlette; routes mounted here
  security.py   the middleware (host, origin, token)
  bus.py        Bus, Subscription
  host.py       RunnerHost: start/replay/stop/hold/resume runs on threads
  wire.py       to_json for every view type (the only serializer)
  api.py        /api routes
  frames.py     /frames route
  ws.py         /ws route
  serve.py      lock file, uvicorn startup, shutdown
src/playlikeme/mcp/
  __init__.py
  tools.py      plain tool functions over Authoring (no transport)
  server.py     build_mcp(auth) -> FastMCP wrapping tools.py
```

---

### Task 1: Plan 2 carry-overs

**Files:**
- Modify: `src/playlikeme/authoring/core.py`, `src/playlikeme/authoring/verify.py`, `src/playlikeme/store/repo.py`, `src/playlikeme/store/handoffs.py`, `docs/superpowers/specs/2026-12-07-author-panel-mcp.md`
- Test: `tests/test_authoring_live.py`, `tests/test_authoring_verify.py`, `tests/test_store_repo.py`, `tests/test_store_handoffs.py`

**Interfaces:**
- Consumes: plan 2 as on `7c7be86`.
- Produces:
  - `Authoring.go_live(scenario, ref)` while pinned **moves the pin** to the new live version; `Pinned` is no longer raised there (owner decision, 2026-12-08). `live.Pinned` stays defined for `rollback` paths that still need it; delete it if nothing raises it.
  - `Authoring.handoff(incident: str | None, note: str, marks: list[Mark], context: dict | None = None, prompt: str | None = None) -> int`. `incident=None` is a free message (the panel's chat icon). `Handoff` gains `context: dict | None` and `prompt: str | None`. Old queue lines without these fields still read.
  - `verify`: a draft that only adds `core.match` conditions can be proven. The shape comparison ignores `core.match` entries in lists, and removed refs are found by a multiset of `(event path, template, as)`, not by `conditions[i]`.
  - `ScenarioRepo.export` uses a unique temp dir per call (`dest.tmp-<uuid>`) and renames it atomically. A concurrent export of the same commit never leaves a partial `dest`.
  - `Authoring.verify` writes back only the `verify` field into the stored draft meta, never the computed `state`.

- [ ] **Step 1: Write the failing tests**
  - `test_go_live_while_pinned_moves_pin`: pin v1, propose and go live draft/1. Expect `pinned("toy") == live_state("toy").live`, and that no `Pinned` is raised.
  - `test_handoff_free_message_with_context`: call `handoff(None, "", [], context={"view": "graph"}, prompt="p")`. The listed handoff has `incident is None`, `context == {"view": "graph"}` and `prompt == "p"`. A queue file written before this change still reads, with `context is None`.
  - `test_added_condition_can_be_proven`: probe `C:\Users\eddie\AppData\Local\Temp\claude\s\316511477239\scratchpad\probe_addref.py` shape. Add a second `core.match` on the sampled `go` template with should_match and look_alike samples. Expect `proven is True`, and no "removed" text in `why_not` when it is inserted at index 0.
  - `test_concurrent_export_same_commit`: 3 threads × 20 exports of one uncached commit. No exception, and `dest` is complete each time (file set equals the commit's tree).
  - `test_verify_keeps_stored_state`: store a draft as `live`, make it read `superseded`, then verify it. Its stored meta `state` is still `live`.
- [ ] **Step 2: Run them.** Run `uv run pytest tests/test_authoring_live.py tests/test_authoring_verify.py tests/test_store_repo.py tests/test_store_handoffs.py -q`. Expected: the five new tests FAIL on assertions.
- [ ] **Step 3: Implement** the produces list above. In the spec, replace "going live on another version while pinned asks to unpin first" with "going live while pinned moves the pin to the new version".
- [ ] **Step 4: Run the full suite and pyflakes.** Expected: all pass, and pyflakes is clean.
- [ ] **Step 5: Commit**: `git commit -m "Move the pin on go-live, let handoffs carry context, and close plan 2's parked gaps"`.

### Task 2: App skeleton and security

**Files:**
- Modify: `pyproject.toml` (dependencies `starlette>=0.40`, `uvicorn>=0.30`, `mcp>=1.30,<2`), `uv.lock`
- Create: `src/playlikeme/daemon/__init__.py`, `app.py`, `security.py`
- Test: `tests/test_daemon_security.py`

**Interfaces:**
- Consumes: `Authoring`.
- Produces:
  - `create_app(auth: Authoring, token: str, port: int, host_runner: RunnerHost | None = None, bus: Bus | None = None) -> Starlette`. Routes are added by later tasks. It also serves `GET /api/ping`, which returns `{"ok": true}`.
  - `class LocalOnly` (an ASGI middleware): `LocalOnly(app, token: str, port: int)`. It applies to `http` and `websocket` scopes:
    - a bad Host → 421 `{"error": "wrong host"}`;
    - a bad Origin → 403 `{"error": "wrong origin"}`;
    - a bad or missing token → 401 `{"error": "token required"}`;
    - a WebSocket with any of these is closed with code 1008.

- [ ] **Step 1: Write the failing test** `test_foreign_host_origin_token_refused_everywhere` (parametrised over `/api/ping`; later tasks add their routes to the same parameter list):
  - `Host: evil.test:47615` → 421.
  - `Origin: http://evil.test` → 403.
  - No token → 401, and a wrong token → 401.
  - Good Host, no Origin, good bearer → 200.
  - Good Host, `Origin: http://localhost:<port>`, good bearer → 200.

  Use `starlette.testclient.TestClient(app, base_url="http://127.0.0.1:47615")`.
- [ ] **Step 2: Run it.** Run `uv run pytest tests/test_daemon_security.py -q`. Expected: FAIL (module missing, then assertions).
- [ ] **Step 3: Implement** `security.py` and `app.py`. Use `hmac.compare_digest` and no Starlette `TrustedHostMiddleware` (it does not cover Origin or token).
- [ ] **Step 4: Run it**. Expected: PASS. Then run the full suite and pyflakes.
- [ ] **Step 5: Commit**: `"Serve a loopback-only app that refuses foreign hosts, origins and missing tokens"`.

### Task 3: Bus and RunnerHost

**Files:**
- Create: `src/playlikeme/daemon/bus.py`, `src/playlikeme/daemon/host.py`
- Test: `tests/test_daemon_host.py`

**Interfaces:**
- Consumes: `Runner` (`step`, `hold`, `resume`, `stop`, `subscribe`, `status`), `ReplayBackend`, `Workspace.new_run`, `Authoring.attach`/`load_live`.
- Produces:
  - `class Bus`:
    - `publish(item: dict) -> None`, which never blocks.
    - `subscribe(maxsize: int = 256) -> Subscription`.
  - `Subscription`:
    - `get(timeout: float | None) -> dict | None`
    - `close()`
    - When the queue overflows, the oldest item is dropped and the next `get` returns `{"type": "gap", "dropped": n}` first.
  - Published item types:
    - `{"type": "step", "scenario", "run", "seq", "state", "status", "fired": [...], "swapped": bool}`
    - `{"type": "run", "scenario", "run", "status": "running|held|yielded|stopped|error", "reason"}`
    - `{"type": "live", "scenario", "live", "going_live", "pinned"}`
    - `{"type": "pending", "count"}`
  - `class RunnerHost(auth: Authoring, bus: Bus, clock_factory, backend_factory)`:
    - `start(scenario: str, target: str, mode: str = "live") -> str`, which returns a run id. It runs `Runner` on a daemon thread, attaches it through `auth.attach`, logs to `Workspace.new_run`, and polls yielded/held at `_POLL_S` like `cli._run`.
    - `replay(scenario: str, frames_dir: Path, interval_ms: int = 100) -> str` runs the live version over a folder of PNGs with `ReplayBackend` in `Mode.OBSERVE` with a `FakeClock`, writing a normal run (log and frames). This is how an earlier recording becomes visible to the panel and the agent.
    - `hold(run)`, `resume(run)`, `stop(run)`, `runs() -> list[dict]`, `shutdown(timeout_s: float = 5)`.
    - One active run per scenario. Starting a second raises `StoreError("<scenario> is already running")`.
  - `backend_factory(target: str)` is injected, so tests pass a fake and `serve` passes the CDP backend. The daemon module never imports CDP at top level.

- [ ] **Step 1: Write the failing tests**
  - `test_replay_run_writes_a_readable_run`: replay 5 toy frames. Wait until it stops. `auth.status()` lists the run, and `auth.step(run, 0)` is not None.
  - `test_bus_receives_steps_in_order`: the seqs arrive strictly increasing for one run.
  - `test_slow_subscriber_never_blocks_step`: one subscription with `maxsize=4` is never read. Replay 50 frames; the run finishes within 5 s wall time. Then the first `get` is a `gap` with `dropped >= 46`.
  - `test_runner_exception_is_isolated`: a backend whose `capture` raises on frame 3. That run ends `error`, with the exception's one-line message in its `run` event. A second scenario's replay running at the same time completes. `host.runs()` shows both.
  - `test_second_start_same_scenario_refused`.
  - `test_shutdown_stops_all_runs`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Publish from the `Runner.subscribe` listener. That listener runs on the step thread and must only call `bus.publish`. `publish` holds a lock only for `deque.append` per subscriber.
- [ ] **Step 4: Run them, then the full suite and pyflakes.** Expected: PASS.
- [ ] **Step 5: Commit**: `"Run scenarios and replays on worker threads and fan their steps out without blocking"`.

### Task 4: Wire format and the JSON API

**Files:**
- Create: `src/playlikeme/daemon/wire.py`, `src/playlikeme/daemon/api.py`
- Modify: `src/playlikeme/daemon/app.py`
- Test: `tests/test_daemon_api.py`

**Interfaces:**
- Consumes: every `Authoring` method, plus `RunnerHost`.
- Produces: `wire.to_json(obj) -> dict | list`, which covers every view and record type:
  - `ScenarioStatus`, `StepView`, `IncidentView`, `ScenarioView`, `SampleView`, `PendingItem`, `VerifyResult`
  - `Draft`, `Version` (fields `n`, `author`, `reason`, `draft`, `at`; never `commit`), `LiveState`, `Handoff`, `Sample`
- Produces the routes. Every route returns JSON, and every POST takes a JSON body.

| Method and path | Calls |
|---|---|
| GET `/api/status` | `auth.status()` + `host.runs()` |
| GET `/api/scenarios/{id}?ref=live` | `auth.scenario` |
| GET `/api/scenarios/{id}/versions` | `auth.versions` |
| GET `/api/scenarios/{id}/drafts` | `auth.drafts` |
| GET `/api/runs/{run}/steps/{seq}` | `auth.step` (404 if None) |
| GET `/api/incidents/{id}` | `auth.incident` |
| GET `/api/scenarios/{id}/samples/{template}` | `auth.samples` |
| GET `/api/pending` | `auth.pending` |
| GET `/api/handoffs` | `auth.handoffs(mark_seen=False)` |
| POST `/api/scenarios/{id}/drafts` `{patch, reason, incident?}` | `auth.propose(..., Author("author", "panel"))` |
| POST `/api/scenarios/{id}/drafts/{n}/verify` | `auth.verify` |
| POST `/api/scenarios/{id}/go-live` `{ref}` | `auth.go_live` |
| POST `/api/scenarios/{id}/drafts/{n}/reject` `{note, marks}` | `auth.reject` |
| POST `/api/scenarios/{id}/pin` `{version}` and `/unpin` | `auth.pin` and `auth.unpin` |
| POST `/api/marks` `{scenario, frame, box, label, template}` | `auth.mark` |
| POST `/api/handoffs` `{incident?, note, marks, context?, prompt?}` | `auth.handoff` |
| POST `/api/runs` `{scenario, target, mode}` | `host.start` |
| GET `/api/targets` | the debug Chrome's page tabs `[{id, title, url}]` (`[]` when none); 503 `{error}` when its port is unreachable |
| POST `/api/runs/replay` `{scenario, frames_dir}` | `host.replay` |
| POST `/api/runs/{run}/hold` and `/resume` and `/stop` | `host` |

- Patch bytes travel as `{"path": {"text": "..."}}` or `{"path": {"base64": "..."}}`, and `null` deletes.
- After each POST that changes live, pending or runs, the route publishes the matching bus item.

- [ ] **Step 1: Write the failing tests**
  - `test_status_lists_toy_scenario`.
  - `test_propose_verify_go_live_round_trip`: propose a threshold change through the API, verify it, then go live. `GET /api/scenarios/toy/versions` then shows v2 from draft 1.
  - `test_store_error_is_a_sentence`: go live with an unknown draft gives 4xx `{"error": "..."}` without a traceback or git words.
  - `test_no_commit_ids_in_api`: call every GET route above after a propose and a go-live. No response body matches `[0-9a-f]{40}`, and none contains `"commit"`.
  - `test_replay_route_starts_a_run`.
  - `test_unknown_scenario_404`, and `test_path_escape_refused` (`/api/scenarios/..%2Fx`).
  - Add `/api/status` to the Task 2 security parametrisation.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Run blocking `Authoring` calls with `starlette.concurrency.run_in_threadpool`, because verify can take seconds.
- [ ] **Step 4: Run them, then the full suite and pyflakes.** Expected: PASS.
- [ ] **Step 5: Commit**: `"Expose the authoring core and run control as a JSON API"`.

### Task 5: Frames

**Files:**
- Create: `src/playlikeme/daemon/frames.py`
- Modify: `app.py`
- Test: `tests/test_daemon_frames.py`

**Interfaces:**
- Consumes: `Workspace.frame(ref)` and its frame-ref grammar.
- Produces: `GET /frames/{ref:path}?box=x,y,w,h&max=1280`:
  - It returns `image/png`.
  - `box` crops in frame pixels and is clipped to the frame.
  - `max` downscales the long side.
  - Headers are `Cache-Control: private, max-age=31536000, immutable` and an ETag set to the content id.
  - A malformed ref gives 400, and a gone frame gives 404 `{"error": "that frame is no longer kept"}`.

- [ ] **Step 1: Write the failing tests**: `test_run_frame_png`, `test_incident_frame_png`, `test_box_crop_size`, `test_max_downscale`, `test_gone_frame_404`, `test_malformed_ref_400`, and `test_traversal_refused` (`run/../../x`). Add `/frames/...` with a `?token=` query to the security parametrisation.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** with `cv2.imencode`.
- [ ] **Step 4: Run them, then the full suite and pyflakes.**
- [ ] **Step 5: Commit**: `"Serve frames and crops by reference"`.

### Task 6: WebSocket stream

**Files:**
- Create: `src/playlikeme/daemon/ws.py`
- Modify: `app.py`
- Test: `tests/test_daemon_ws.py`

**Interfaces:**
- Consumes: `Bus`, `auth.status()`, `auth.pending()`, `auth.live_state`.
- Produces: `WS /ws?token=…`:
  - On connect it sends `{"type": "snapshot", "status": [...], "pending": n, "live": {scenario: LiveState}}`.
  - It then forwards bus items as they come, including `gap` markers, and pings every 20 s.
  - The panel never polls.
  - A disconnect closes the subscription.

- [ ] **Step 1: Write the failing tests**:
  - `test_ws_snapshot_then_steps`: connect, replay 5 frames, and receive a snapshot and then 5 step items.
  - `test_ws_refused_without_token` (code 1008), and the same added to the security parametrisation.
  - `test_ws_disconnect_releases_subscription`: the bus subscriber count returns to 0.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The receive loop pulls from the subscription in a thread (`anyio.to_thread`), so the event loop never blocks.
- [ ] **Step 4: Run them, then the full suite and pyflakes.**
- [ ] **Step 5: Commit**: `"Stream status and steps to the panel over a WebSocket"`.

### Task 7: MCP server

**Files:**
- Create: `src/playlikeme/mcp/__init__.py`, `tools.py`, `server.py`
- Modify: `app.py` (mount `/mcp`; run the session manager in the app lifespan)
- Test: `tests/test_mcp_tools.py`, `tests/test_mcp_http.py`

**Interfaces:**
- Consumes: `Authoring`, `wire.to_json`, and frame encoding from Task 5.
- Produces, in `playlikeme.mcp.tools`. These are plain functions that take `auth` first and return a list of content items: `{"type": "text", "text"}` or `{"type": "image", "png": bytes}`.

| Tool | Returns |
|---|---|
| `list_scenarios(auth)` | text: id, live version, running state, pending count |
| `get_status(auth)` | text summary of `status()` |
| `get_scenario(auth, id)` | text: structured graph, then the YAML |
| `get_step(auth, run, seq)` | text: the decision table (rules in order, conditions with value and bar, the first blocker, the fired rule, memory) |
| `get_incident(auth, id)` | text (reason, expected, scores against bars, versions, author feedback with marks as boxes), then images; see Review Focus 4 |
| `get_frame(auth, ref, box=None)` | one image, capped as above |
| `get_samples(auth, scenario, template, limit=8)` | text labels plus up to `limit` crop thumbnails |
| `get_handoffs(auth)` | text, newest first, with each handoff's `prompt` first and its `context` refs; marks them seen |
| `propose_change(auth, scenario, patch, reason, incident=None, agent_name="agent")` | text: the draft ref and the verify summary (it runs verify right after propose) |
| `verify(auth, scenario, draft)` | text summary |
| `reply_handoff(auth, id, text)` | text "ok" |

  - `build_mcp(auth) -> FastMCP("playlikeme")` registers each tool.
    - Images use `mcp.server.fastmcp.Image(data=png, format="png")`.
    - The agent's name comes from the initialize `clientInfo.name` via `Context` and is passed as `agent_name`.
    - Errors raise `ToolError(sentence)`.
  - The server registers no other tools. In particular there is no `go_live`, `pin`, `unpin`, run control or input tool.

- [ ] **Step 1: Write the failing tests**
  - `test_incident_images_are_capped`: an incident bundle with 6 frames at 3840×2160 and one mark. The result has ≤ 3 images, each with a long side ≤ 1280. The first is cropped around the mark (padding 32 px). The text lists every frame ref.
  - `test_get_handoffs_marks_seen_and_shows_prompt`.
  - `test_propose_change_runs_verify_and_names_agent`: the draft's `author.kind == "agent"`, and the name is passed through.
  - `test_mcp_has_no_live_tools`: the tool names of `build_mcp(auth)` are exactly the table, with no `go_live` or `pin`.
  - `test_mcp_over_http`: start the full app with uvicorn on an ephemeral port in a thread. Connect with `mcp.client.streamable_http.streamablehttp_client` using the bearer header, then `list_tools` and call `list_scenarios`. Expect a 401 without the token.
  - Add `/mcp` to the security parametrisation.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Mount `build_mcp(auth).streamable_http_app()` at `/mcp`, and enter `mcp.session_manager.run()` in the Starlette lifespan. Use only the public SDK API: no `_mcp_server` and no request-handler patching. The spike doc warns against both.
- [ ] **Step 4: Run them, then the full suite and pyflakes.**
- [ ] **Step 5: Commit**: `"Give coding agents an MCP server over the same authoring core"`.

### Task 8: `playlikeme serve`

**Files:**
- Create: `src/playlikeme/daemon/serve.py`
- Modify: `src/playlikeme/cli.py` (subcommand `serve`), `README.md` (one short section)
- Test: `tests/test_daemon_serve.py`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `playlikeme serve [--workspace DIR] [--port 47615] [--chrome-port 9222]`. `--workspace` defaults to the user data dir that `cli` already uses for scenarios.
  - `serve.lock(workspace, port) -> Lock` writes `daemon.json` `{port, pid, token, started}`.
    - It raises `AlreadyRunning(url)` when the recorded pid is alive and `GET http://127.0.0.1:<port>/api/ping` with the recorded token answers.
    - Otherwise it replaces the file.
  - On start it prints exactly two lines:
    - `PlayLikeMe at http://127.0.0.1:<port>/?token=<token>`
    - `MCP at http://127.0.0.1:<port>/mcp (bearer token in <workspace>/daemon.json)`
  - On Ctrl+C it calls `host.shutdown()`, removes `daemon.json` and exits 0.
  - The daemon log goes to `<workspace>/daemon.log`, rotating at 5 MB × 3.
  - `GET /` returns 200 with a one-line page "PlayLikeMe is running. The panel arrives in a later version." until plan 5 replaces it.

- [ ] **Step 1: Write the failing tests**
  - `test_second_serve_refuses`: lock once, keep it held with a stub ping server, and lock again. Expect `AlreadyRunning` naming the URL. The CLI prints one sentence and returns 1.
  - `test_stale_lock_is_replaced`: write a `daemon.json` with a dead pid. `lock()` succeeds and writes a new `daemon.json` with the workspace's token (the token file's, not the stale file's; a new one only when no token file exists).
  - `test_serve_starts_and_stops`: run the `serve` main in a thread on an ephemeral port with a toy workspace. Expect `/api/ping` to return 200 with the token. Then trigger shutdown; `daemon.json` is gone.
  - `test_token_file_mode` (skipped on Windows).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The CDP backend factory is imported only inside `serve`.
- [ ] **Step 4: Run them, then the full suite and pyflakes.**
- [ ] **Step 5: Commit**: `"Add playlikeme serve: one local daemon for the panel and the agent"`.

### Task 9: Real data for the UI (close the demo-vs-real gap)

The approved demos were judged on data baked into the page. A real scenario can differ in ways the baked data never shows: other node shapes, global events, missing values, long names, many runs. So before any UI is accepted, the approved demo must render a real loaded scenario and a real replayed run from this daemon.

**Files:**
- Create: `src/playlikeme/daemon/uidata.py`, `docs/ui-data-contract.md`
- Modify: `api.py`, `serve.py` (a `--ui-dir` dev option), `cli.py`
- Test: `tests/test_daemon_uidata.py`

**Interfaces:**
- Consumes: `auth.scenario`, `auth.status`, `RunLog.read`, `auth.incident`, `auth.versions`, `auth.pending`.
- Produces:
  - `GET /api/ui/run?scenario=<id>&run=<run|latest>` returns one JSON document with everything one panel screen needs. Its shape is written in `docs/ui-data-contract.md`:
    - `scenario`: states (id, title, sketch ref if any), events per state and global (id, conditions with node type, params and template, actions, expect), counters, flags, collections;
    - `run`: id, start, end, status, stop reason; `steps[]` with seq, t_ms, state, fired, status and frame ref; dwell per state; incidents (id, seq, kind, recovered);
    - `versions`: live, going_live, pinned, pending count;
    - `memory_names`: the counters, flags and collections, with display names.
  - Each field is either present or explicitly `null`. Nothing is invented: when the engine does not record a value (for example per-row reads), the field is `null` and the contract says so.
  - `playlikeme serve --ui-dir DIR` (dev option) serves `DIR` as static files at `/` instead of the placeholder page. It still sits behind the same middleware, and the token is passed on to the page through the URL. This lets a local, uncommitted copy of the approved demo fetch `/api/ui/run` and `/ws` from the real daemon. The demo files never enter the repo.
  - The contract doc lists every field the approved demo reads, with the source of each one, so plan 5 ports against the contract and not against the baked data.

- [ ] **Step 1: Write the failing tests**
  - `test_ui_run_for_toy_replay`: replay toy frames, then fetch `/api/ui/run?scenario=toy&run=latest`. The steps count equals the frames, the states equal the toy scenario's states, the dwell sums to the run length, and every key in the contract doc is present (present or `null`).
  - `test_ui_run_contract_keys_match_doc`: parse the field list from `docs/ui-data-contract.md` and compare it with the response keys both ways.
  - `test_ui_dir_served_behind_token`: `--ui-dir` with an `index.html` gives 200 with the token, 401 without it, and 421 with a foreign Host.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Build the document from views only. If a field needs data the engine does not record, add it to the contract as `null` and list it under "Gaps" in the contract doc.
- [ ] **Step 4: Run them, then the full suite and pyflakes.**
- [ ] **Step 5: Commit**: `"Serve one real run in the shape the panel needs, and let a local UI read it"`.
- [ ] **Step 6 (outside the repo, after the commit; the controller does it):**
  1. Point the local demo copy (`.claude/demo/`) at the real daemon through a small adapter that is never committed:
     - read `/api/ui/run`;
     - subscribe to `/ws`, so the graph glow, the current step, the timeline and the status update live while a run steps;
     - wire ▶/⏸ and stop to `POST /api/runs`, `/hold`, `/resume` and `/stop`, so the author can start a real run on their game tab from the page and pause or stop it;
     - pick a recording folder to replay.

     Controls that still only exist in the demo (propose, go live, marks, the agent entry) show a "demo only" state, so nothing looks real that isn't.
  2. Start `playlikeme serve --ui-dir .claude/demo`.
  3. Load the author's real scenario and replay one of the author's recordings.
  4. Hand the result to the author to check. Their check on real data is the acceptance gate for plan 5. Record every demo-vs-real difference found as a plan 5 item.

---

## Order after this plan
Plan 5 (panel port) goes before plan 4 (plugin). The UI can only be accepted on a real loaded scenario, so the port starts against the Task 9 contract as soon as this plan lands. Plan 4 follows.

## Not in this plan
- **Channel push (spec layer 4).** It waits for the author's spike checklist in `docs/spikes/2026-12-mcp-images-and-channels.md`, which is still unrun.
- **The `vscode://` prefill and the hook (layers 2–3).** These belong to plan 4.
- **Any panel UI.** Plan 5 does that. A temporary read-only viewer over this API needs its own demo round first.
