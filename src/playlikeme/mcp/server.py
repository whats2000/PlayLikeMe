# PlayLikeMe - MCP server
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The FastMCP server over `tools`. Registers exactly the tools in `tools`; there
is no tool that makes a version live, pins, runs or sends input. Public SDK API only."""
from functools import partial

import anyio
from mcp.server.fastmcp import Context, FastMCP, Image
from mcp.server.transport_security import TransportSecuritySettings

from playlikeme.authoring.core import Authoring
from playlikeme.mcp import tools

# LocalOnly guards every request by port and token first; the SDK's own check is kept
# on as a second line, for loopback hosts on any port.
_LOOPBACK = TransportSecuritySettings(
    enable_dns_rebinding_protection=True,
    allowed_hosts=["127.0.0.1:*", "localhost:*"],
    allowed_origins=["http://127.0.0.1:*", "http://localhost:*"],
)


def _content(items: list[dict]) -> list:
    return [Image(data=i["png"], format="png") if i["type"] == "image" else i["text"] for i in items]


def _agent_name(ctx: Context) -> str:
    params = ctx.session.client_params
    name = params.clientInfo.name if params is not None else ""
    return name or "agent"


def build_mcp(auth: Authoring) -> FastMCP:
    mcp = FastMCP("playlikeme", transport_security=_LOOPBACK)

    async def call(fn, *args) -> list:
        # The authoring core blocks (git, disk, replay): off the event loop.
        return _content(await anyio.to_thread.run_sync(partial(fn, auth, *args)))

    tool = mcp.tool(structured_output=False)

    @tool
    async def list_scenarios():
        """Each scenario: its live version, whether it is running, and how many drafts wait."""
        return await call(tools.list_scenarios)

    @tool
    async def get_status():
        """Each scenario's live state, current run, last decisions and run summary."""
        return await call(tools.get_status)

    @tool
    async def get_scenario(id: str):
        """A scenario's live version: its structured graph, then its YAML."""
        return await call(tools.get_scenario, id)

    @tool
    async def get_step(run: str, seq: int):
        """One step of a run: each rule in order, its conditions with value and bar, the
        first blocker, the rule that fired, and memory."""
        return await call(tools.get_step, run, seq)

    @tool
    async def get_incident(id: str):
        """Why a run paused: reason, expected state, scores against bars, versions, the
        author's feedback with marks as boxes, then up to 3 images cropped to the marks."""
        return await call(tools.get_incident, id)

    @tool
    async def get_frame(ref: str, box: list[int] | None = None):
        """One frame by ref (run/<run>/<frame> or incident/<id>/<seq>), optionally cropped to
        box [x, y, w, h], at most 1280 px on its long side."""
        return await call(tools.get_frame, ref, box)

    @tool
    async def get_samples(scenario: str, template: str, limit: int = 8):
        """A template's labelled samples with their scores, and up to `limit` crops."""
        return await call(tools.get_samples, scenario, template, limit)

    @tool
    async def get_handoffs():
        """What the author handed over, newest first: each prompt, note, marks and context.
        Marks them seen."""
        return await call(tools.get_handoffs)

    @tool
    async def propose_change(scenario: str, patch: dict[str, str | dict[str, str] | None], reason: str,
                             ctx: Context, incident: str | None = None):
        """Propose a draft: patch maps a scenario file path to its new text, {"base64": ...}
        for binary content, or null to delete it. Verify runs right after. The author decides
        whether a draft goes live."""
        return await call(tools.propose_change, scenario, patch, reason, incident, _agent_name(ctx))

    @tool
    async def verify(scenario: str, draft: str):
        """Replay the author's samples and recorded frames through a draft (draft/<n>)."""
        return await call(tools.verify, scenario, draft)

    @tool
    async def reply_handoff(id: int, text: str):
        """Answer a handoff in words."""
        return await call(tools.reply_handoff, id, text)

    return mcp
