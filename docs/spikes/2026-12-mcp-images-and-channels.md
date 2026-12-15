# Spike: MCP image results and channel push

Question: can a local daemon's MCP server hand a coding agent a screenshot
(image content block), and wake the agent with a pushed event (Claude Code
"channels")? Probe: `spike/mcp_probe/` (outside the package, not shipped).

## SDK note

`mcp` 2.x renamed `FastMCP` to `MCPServer` and changed other APIs. The probe
targets 1.x (`mcp<2`, tested with 1.30.0). Decide which line the daemon uses
before writing it. `mcp` is NOT a project dependency; use `uv run --with`.

**Not a pattern to copy.** The probe's session capture (wrapping
`request_handlers[ListToolsRequest]`) and its `claude/channel` capability patch
(replacing `create_initialization_options`) use private SDK internals
(`_mcp_server`, `request_handlers`). The daemon must NOT do this; it must use
the public APIs of whichever `mcp` line it picks.

## What the self-test proved (server side, via the SDK client)

Run: `uv run --with "mcp<2" python spike/mcp_probe/selftest.py`

- The server advertises `experimental: {"claude/channel": {}}` at initialize.
- Tool `frame()` returns two content blocks, `['image', 'text']`; the image is
  `image/png`, valid PNG signature (about 435 KB for the 640x360 noisy toy frame).
- `POST /notify` pushes `notifications/claude/channel` (content
  `"incident 1 handed to you"`) to the session's stream; it reports `sent_to: 1`.
  The stock SDK client logs a harmless "Error parsing SSE message" because it
  does not know that method and closes right after; the server side is fine.

This does NOT prove anything about how Claude Code renders or reacts. Those are
the checklist items below.

## Run commands

```bash
uv run --with "mcp<2" python spike/mcp_probe/server.py        # http://127.0.0.1:8765/mcp
curl -X POST http://127.0.0.1:8765/notify                      # push the channel event
curl -X POST "http://127.0.0.1:8765/notify?content=hello"      # custom text
```

`.mcp.json` (scratch, do not commit):

```json
{
  "mcpServers": {
    "probe": { "type": "http", "url": "http://127.0.0.1:8765/mcp" }
  }
}
```

The server only captures the session after the client's first `tools/list`, so
connect Claude Code first, then POST `/notify`.

## Checklist (needs the author to run; not done by the agent)

- [ ] **Terminal, frame tool.** Start the server, add `.mcp.json`, start
  `claude`, ask it to call `probe`'s `frame` tool. Record: does the image show
  inline in the terminal (or only as a path/placeholder)? Does the model
  describe the image correctly (the list rows with digits 12, 73, 40)? Any
  size/truncation limit or saved-file path shown?
- [ ] **Terminal, channel push.** Start with
  `claude --dangerously-load-development-channels server:probe`, then
  `curl -X POST http://127.0.0.1:8765/notify`. Record: does a turn start with
  no user input? How is the content shown? Is the `meta` (`incident: 1`)
  visible? Any warning/consent prompt? Does it work when the session is idle
  vs mid-turn?
- [ ] **VS Code extension, frame tool.** Same as the first item. Record whether
  the image renders in the panel.
- [ ] **VS Code extension, channel push.** Same as the second item, in the
  extension (check whether the flag can even be passed there). Record whether a
  turn starts.

Write the observations under a "Findings" heading here, then fold the decision
into the daemon plan.
