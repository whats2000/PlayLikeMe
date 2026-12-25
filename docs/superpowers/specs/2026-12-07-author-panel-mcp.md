# Author panel, MCP server and Claude Code plugin — implementation design

Status: a working paper, kept as the record. What was built of it lives in design.md: Architecture, What the
engine stores, Live status, One write path and The agent's roles; design.md wins where the two differ.

## Goal

An author watches and fixes scenarios in a web panel opened in VS Code's built-in browser, beside their
coding agent's chat. The panel and the agent work on the same state through one edit API. The agent
proposes changes as drafts; only the author makes a draft live, and it goes live at a safe point.

Claude Code is the recommended agent, not a required one. Developers may use any vendor's agent and
nothing in PlayLikeMe stops them:
- Everything an agent can do is in the MCP server, an open standard. No feature exists only in the
  plugin; the plugin only makes setup and notification smoother for Claude Code.
- The authoring rules live in one source, rendered both as the Claude Code skill and as `AGENTS.md`
  (read by many agents). The two never drift apart.
- Other vendors get the same thin treatment when they ask for it. An integration is a config file plus
  their rule format (for example a rules file or an extension). It lives under `integrations/<vendor>/`,
  and is generated from the same rule source.
- The panel never names a vendor in its UI ("交給 VS Code 的代理" names the place, not the product). The
  agent's own name, reported over MCP, is shown as the author of its drafts.

## Shape

```
 author ── panel (browser) ──HTTP/WebSocket──┐
                                              ├── daemon: the only owner of state
 Claude Code ── plugin ── MCP (HTTP) ─────────┘     ├─ runners (one per running scenario) ── game tab (CDP)
                       └─ hooks / commands          ├─ authoring core (edit API, verify, samples)
                                                    └─ store: scenario repos, incidents, runs, queues
```

- One process, `playlikeme serve`, on `127.0.0.1` only. It owns runners, scenario files, incidents,
  drafts and queues. Nothing else writes them.
- The panel and the MCP server are two thin clients of the same in-process `authoring` module.
  There is no panel-only or agent-only operation.

## Components

### 1. Daemon (`playlikeme serve`)
- ASGI app (Starlette + uvicorn; new dependencies).
- Runners run in worker threads (the engine is synchronous). Each `StepReport` is published on an
  in-process event bus.
- `/ws` streams state to the panel (status, step reports, pending count, version state). The panel
  never polls.
- `/api/...` JSON routes call the authoring core. They are used by the panel only.
- `/mcp` mounts the MCP server (streamable HTTP).
- `/frames/<id>.png` serves frames and crops by content hash.
- Security: bind 127.0.0.1, and check `Host` and `Origin` on every request. A random token is written
  to the user data directory; the panel URL and the plugin's MCP config carry it.

### 2. Authoring core (`playlikeme.authoring`)
Pure Python, unit-tested without a browser or a game. The engine already provides what it builds on:
replay backend, `Runner`, incidents, trace, templates, glyph cutting.
- `status()`: per scenario: state, current node, last decisions, today's summary (time, stops,
  dwell per state).
- `step(run, seq)`: one step's decision table: rules in priority order, each rule's checked
  conditions with the value seen, the first blocking condition, the fired rule, memory values. Needs
  the trace to record per-condition results (see "Engine changes").
- `incident(id)`: frames before and after, scores per detector, trace, versions, author feedback.
- `scenario(id)`: structured graph (states, events, conditions, params) plus the YAML.
- `samples(template)`: labelled frames (`should_match` / `look_alike`), with scores and source
  (`auto`, `author`, `agent`).
- `mark(frame, box, label, template)`: the author's 漏認 / 誤認 mark. Stores the crop and box, adds a
  labelled sample and records feedback.
- `handoff(incident, note, marks)`: puts the item on the agent queue (see "Notifying the agent").
- `propose(scenario, patch, reason, author)`: validates the patch and writes a draft version.
- `verify(draft)`: replays recordings and samples (including author-marked ones) through the draft,
  and stores the results on the draft: pass counts, margins, look-alike hits, cumulative threshold
  change since a pinned or earlier version.
- `pending()`: drafts and trial results waiting for a decision.
- `go_live(draft)`: author only. Queues the switch; the runner applies it at the next safe point.
- `pin(version)` / `unpin()`, `reject(draft, note, marks)`.

### 3. Store
- Each scenario directory is a git repository. Versions are commits; drafts are branches
  (`draft/<n>`), with author and reason in the commit trailers (`Author-Kind: agent`,
  `Reason: incident 12`). The panel never shows git words.
- `incidents/<id>/`: as written today (frames, trace, versions), plus `feedback.json` (note, marks as
  boxes on frame ids, not burned into images).
- `samples/<template>/`: PNG frames plus `labels.json` (`label`, `box`, `source`, `added`).
- `runs/<run>/`: the trace (JSONL) and step frames (ring buffer on disk, size-capped); the timeline and
  replay read these.
- `queue/handoffs.jsonl`: items handed to the agent, with state (`new`, `seen`, `answered`).

### 4. MCP server (`playlikeme.mcp`)
Built with the official Python MCP SDK (FastMCP) and mounted on the daemon. The tools are thin wrappers
over the authoring core:

| Tool | Returns |
|---|---|
| `list_scenarios` / `get_status` | text summaries |
| `get_scenario(id)` | structured graph + YAML |
| `get_step(run, seq)` | decision table for one step |
| `get_incident(id)` | text + frames as image content (PNG), with the author's marks drawn as a separate overlay image |
| `get_samples(template)` | labels + thumbnails (image content, capped count) |
| `get_handoffs()` | the queue, newest first; marks them `seen`; text only, listing each handoff's images |
| `get_handoff_image(id, which)` | one image a handoff lists: the screenshot, or a mark's crop |
| `propose_change(scenario, patch, reason, incident?)` | draft id |
| `verify(draft)` | results summary |
| `reply_handoff(id, text)` | records the agent's answer; the panel shows it |
| `identify_frame(scenario, frame)` | every state's identify conditions on a frame, scored as a run scores them |
| `test_node(scenario, frame, where, params?)` | one condition run on a frame (after the ones it reads), params overridden for that call |
| `cut_template(scenario, frame, box, template)` | the exact crop as the template's next file, its search region and a patch for `propose_change`; writes nothing |

- Deliberately absent: `go_live`, `pin`, direct input to the game. The agent never makes anything
  live and never drives the game to debug. Running a finished scenario as a tool
  (`run_scenario`, `get_run_output`) arrives with milestone 2b, within the permissions its author
  sets per scenario (design.md, Agent runs).
- Images: Claude Code shows PNG tool results inline, but large outputs are capped (MCP output token
  limit). So tools return a few frames, cropped to the region that matters, with full frames available
  by id.

### 5. Claude Code plugin (`playlikeme-author`)
Shipped in the repo under `integrations/claude-code/`. Installed with the authoring workspace.
- **MCP config**: points at `http://127.0.0.1:<port>/mcp` with the token. The author edits no
  config by hand.
- **Skill `playlikeme-authoring`**: the authoring rules.
  - Evidence before thresholds.
  - Never pass by lowering a threshold alone; verify on correct frames and look-alikes.
  - Use the author's marks as samples.
  - Never drive the game.
  - Propose drafts, never claim something is live.
- **Commands**: `/plm-handoff <id>` (work on a handed incident), `/plm-review` (summarise everything
  pending).
- **Hooks**: `UserPromptSubmit` runs a small script that asks the daemon for `new` handoffs and adds
  a short context line ("2 items handed to you: incident 12 …; call get_incident"). The hook carries
  text only; images come from the tool.
- **Channel (optional, see below)**.

### 6. Panel
- A web app served by the daemon. Its requirements are design.md's "The editor" and "Live status":
  a ComfyUI-style canvas (pan, zoom, draggable nodes) at two levels, the state graph and inside each
  state its events as node wiring with typed connections, widgets and a preview on every node, plus
  the live view, timeline, version chip and anchored feedback with marks.
- Approved board demos give the look of the parts they show (state graph with dwell bars, memory,
  timeline, version chip, marks). They never narrow the requirements above; a part no demo covers
  is designed to the SRS on the board first. The stack is decided when porting (see "Open decisions").
- Responsive (RWD). The demo is fixed-size; the shipped panel must reflow from 400 px to full width.

## Notifying the agent ("交給代理")

MCP is pull-based. Pressing the button cannot by itself make the chat act. The plan is layered,
because each layer has different guarantees (checked against Claude Code's docs, 2026-12):

1. **Always:** the button records the handoff, with note, marks and frame, in the queue and shows
   "已交給 VS Code 的代理".
2. **VS Code (default for authors):** the button also opens
   `vscode://anthropic.claude-code/open?prompt=/plm-handoff%20<id>`, which pre-fills the chat. The
   author presses Enter. It does not submit by itself. That is a documented limit.
3. **Any prompt:** the `UserPromptSubmit` hook tells Claude about new handoffs on the author's next
   message, whatever they type.
4. **Terminal, optional:** Claude Code *channels* can push a message that starts a turn without
   typing. They are a research preview, documented for the CLI only (started with a development flag),
   and need claude.ai or Console auth. The MCP server can declare the channel capability and emit a
   short notice ("incident 12 handed to you"); Claude then calls `get_incident`. Whether channels work
   in the VS Code extension is unverified. **Spike it before building on it.**
5. **Other agents:** `AGENTS.md` tells them to call `get_handoffs` at the start of each turn. Where a
   vendor offers its own push or hook mechanism, a matching integration can be added under
   `integrations/<vendor>/` without touching the daemon.

Every handoff carries complete context as structured, fetchable references, not only a screenshot,
so the agent knows exactly what the author is looking at: frame refs with step seq, time, size and
role (current, before, after); boxes in frame pixels (marks with label and target template, search
region, best match); the rule path (`states.<s>.events.<e>.conditions[i]`) with the params and bar
in force; template and exact variant file; scenario id with running, pending and pinned versions;
mode (live, or replay with run and seq); the opened sample; recorded viewport size and density;
local time; incident and handoff ids with earlier drafts and their rejection notes; and the panel
selection. Each attached item is shown as a chip the author can inspect and remove.

A one-click prompt exists only while the author views an error ("Agent 修正問題 ➤"): the panel
composes the repair prompt itself (what failed, expected vs seen, frames and marks, versions, the
ask and its limits) and sends it with no typing; additions go in the agent's chat afterwards.
Everywhere else the intent is unknown, so the author types: the chat icon opens an empty composer.

A handoff made by pointing at things in the panel works like a chat mention.
Each thing the author clicks (or boxes, by dragging) becomes a numbered mark, and
the panel writes a line for it in the author's text, `@圖片1 <what the author says
about it>`; the mention is atomic and can be dragged, and Backspace on it removes
the mark too, as does clicking the marked thing again. The text is sent with
`[[mark N]]` in place of each mention. The context carries the `run` and `seq` the
author was on, the `view` (level, selection, dock, zoom) and the numbered `pins`
(each a target with its exact ref, or a frame ref and frame-pixel box or point; a
mark on a panel element also carries `screen_box`, its place in the screenshot),
plus the panel screenshot with the marks drawn (PNG, at most 8 MB).

`get_handoffs` writes it in one fixed format, in this order: what the author said,
with each `[[mark N]]` replaced in place by what it points at and how to see it
(`@image1 (box on frame run/..., frame px [x, y, w, h]; get_handoff_image(12,
"mark 1"))`; a mark the words do not mention is listed after them, and a handoff
whose words mention none lists its marks as before); where the author was; the step
(status, with what it was expecting, elapsed against the limit; current, before and
after frames; identify templates; the rules checked with their paths, scores and
bars); the images it may read (the screenshot, and one crop per mark: from the frame
for a box on a frame, from the screenshot for a panel element); calls to check it
with (`identify_frame`, `get_frame`); and the rules the agent works under. No image
is sent unasked: the text lists every one, with no cap, and the agent reads only the
ones it needs with `get_handoff_image(id, "screenshot" | "mark <n>")`. The panel's
預覽 shows the same text, and the images as small pictures for the author only.

The panel never promises timing ("通常 1 分鐘內" is not shown). It shows the queue state that the
agent's `reply_handoff` and `propose_change` move forward.

## Going live at a safe point
- A draft is only live after the author's `go_live`. The runner keeps the loaded scenario until a safe
  point, then reloads.
- A safe point is: after the current step's actions and any `expect` have settled, never inside an
  irreversible step or a running `expect`.
- If the scenario is not running, the switch is immediate.
- Pinning blocks automatic switches; going live while pinned moves the pin to the new version.
- The panel shows "上線 v8 中…（等安全點）" and then "已上線 v8 ✓".

## Engine changes needed
- **Trace per condition:** for each evaluated event, each condition's verdict, value and score. Today
  the trace records only fired and refused events. This drives the rule table, "沒選這條" and replay.
- **Step frames:** keep a size-capped ring of recent step frames per run on disk, with an id per frame.
- **Hot reload at safe points:** a `Runner.swap(loaded)` that applies between steps.
- **Event bus:** the runner publishes `StepReport`s and status changes. The daemon fans them out to
  the WebSocket and the MCP status.

## Build order
Each step lands as its own PR with tests. The game is never driven to test.

1. **Spike:** MCP image results and a channel push, in VS Code and in the terminal. Record what works.
2. **Engine:** per-condition trace, step frames, `Runner.swap`. Unit tests on replay frames.
3. **Store and authoring core:** git-backed versions and drafts, samples and marks, incidents with
   feedback, verify on replay. Tested with toy fixtures.
4. **Daemon:** ASGI app, WebSocket stream, token and Origin checks. Tests with a test client.
5. **MCP server:** tools over the core. Tests through the SDK's in-process client.
6. **Plugin:** MCP config, skill, commands and hook. Checked by installing it locally and running
   `/plm-review` against a fake daemon.
7. **Panel:** port the approved demo item by item (only board items marked approved), then a live
   check at the author's widths.

## Plans
1. Engine observability, which also covers build-order steps 1–2: [plans/2026-12-07-engine-observability.md](../plans/2026-12-07-engine-observability.md).
2. Store and authoring core: [plans/2026-12-07-store-and-authoring-core.md](../plans/2026-12-07-store-and-authoring-core.md).
3. Daemon and MCP server.
4. Claude Code plugin.
5. Panel port, carrying the UI acceptance list from the demo review.

Each plan is written once the one before it has landed.

## Open decisions
- **Panel stack:** decided. Vue 3 + TypeScript + Vite + Pinia + PrimeVue, litegraph canvas (the
  ComfyUI frontend stack); see the redesign spec and plans/2026-12-14-ship-author-panel.md.
- **Run storage size:** how many step frames to keep per run, and for how long.
- **Channel support:** whether it is offered at all, depending on the spike.
