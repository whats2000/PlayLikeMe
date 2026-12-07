"""Probe: does Claude Code show MCP image results, and does a channel push start a turn?

Run:  uv run --with "mcp<2" python spike/mcp_probe/server.py [port]
(mcp 2.x renamed FastMCP to MCPServer; this probe targets the 1.x API.)

- tool `frame()`  -> one PNG image block (toy list frame) + one text block
- POST /notify    -> notifications/claude/channel to the connected session(s)
- capability      -> experimental {"claude/channel": {}}
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "src"))

import cv2  # noqa: E402
from mcp.server.fastmcp import FastMCP, Image  # noqa: E402
from mcp.types import (  # noqa: E402
    JSONRPCMessage,
    JSONRPCNotification,
    ListToolsRequest,
    TextContent,
)
from mcp.shared.message import SessionMessage  # noqa: E402
from starlette.requests import Request  # noqa: E402
from starlette.responses import JSONResponse  # noqa: E402

from tests.fixtures.toy import render  # noqa: E402

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
NAME = "probe"
CHANNEL_TEXT = "incident 1 handed to you"

mcp = FastMCP(NAME, host="127.0.0.1", port=PORT)
_sessions: list = []  # live ServerSessions, captured from any request


def _png() -> bytes:
    ok, buf = cv2.imencode(".png", render("list"))
    assert ok
    return buf.tobytes()


@mcp.tool()
def frame() -> list:
    """Return the current toy frame (640x360 PNG) and a caption."""
    return [Image(data=_png(), format="png"), TextContent(type="text", text="toy list frame, 640x360")]


@mcp.custom_route("/notify", methods=["POST", "GET"])
async def notify(request: Request) -> JSONResponse:
    content = request.query_params.get("content", CHANNEL_TEXT)
    note = JSONRPCNotification(
        jsonrpc="2.0",
        method="notifications/claude/channel",
        params={"content": content, "meta": {"incident": "1"}},
    )
    sent = 0
    for s in list(_sessions):
        try:
            await s.send_message(SessionMessage(message=JSONRPCMessage(note)))
            sent += 1
        except Exception as e:  # closed session; say why instead of dropping silently
            print(f"notify: dropping session, push failed: {type(e).__name__}: {e}", flush=True)
            _sessions.remove(s)
    return JSONResponse({"sent_to": sent, "content": content})


# Capture the session on tools/list (Claude Code sends it right after connecting).
_low = mcp._mcp_server
_orig_list = _low.request_handlers[ListToolsRequest]


async def _list_and_capture(req):
    s = _low.request_context.session
    if s not in _sessions:
        _sessions.append(s)
    return await _orig_list(req)


_low.request_handlers[ListToolsRequest] = _list_and_capture

# Advertise the experimental channel capability.
_orig_opts = _low.create_initialization_options
_low.create_initialization_options = lambda *a, **k: _orig_opts(
    *a, experimental_capabilities={"claude/channel": {}}, **k
)

if __name__ == "__main__":
    print(f"probe on http://127.0.0.1:{PORT}/mcp  (notify: POST /notify)", flush=True)
    mcp.run(transport="streamable-http")
