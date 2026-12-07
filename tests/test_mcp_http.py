# PlayLikeMe - MCP server
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The MCP server mounted at /mcp, over a real socket."""
import socket
import threading

import anyio
import httpx
import uvicorn
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from mcp.types import Implementation

from fixtures.workspace import toy_workspace
from playlikeme.authoring.core import Authoring
from playlikeme.clock import FakeClock
from playlikeme.daemon.app import create_app

from test_authoring_drafts import yaml_with
from test_mcp_tools import TABLE

TOKEN = "t0ken-for-tests"
WAIT_S = 10


def test_mcp_over_http(tmp_path):
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen()
    port = sock.getsockname()[1]
    auth = Authoring(toy_workspace(tmp_path), FakeClock())
    server = uvicorn.Server(uvicorn.Config(create_app(auth, TOKEN, port), log_level="warning",
                                           timeout_graceful_shutdown=2))
    t = threading.Thread(target=server.run, kwargs={"sockets": [sock]})
    t.start()
    url = f"http://127.0.0.1:{port}/mcp"

    async def main():
        with anyio.fail_after(WAIT_S * 3):
            return await talk()

    async def talk():
        # streamablehttp_client, the plan's name, is deprecated in this SDK line for this one.
        bearer = httpx.AsyncClient(headers={"Authorization": f"Bearer {TOKEN}"}, timeout=WAIT_S)
        async with bearer, streamable_http_client(url, http_client=bearer) as (read, write, _):
            async with ClientSession(read, write,
                                     client_info=Implementation(name="test-agent", version="1")) as session:
                await session.initialize()
                names = {tool.name for tool in (await session.list_tools()).tools}
                listed = await session.call_tool("list_scenarios", {})
                proposed = await session.call_tool("propose_change", {
                    "scenario": "toy", "patch": {"toy.yaml": yaml_with(go_threshold=0.85)}, "reason": "tune"})
                missing = await session.call_tool("get_incident", {"id": "nope"})
                return names, listed, proposed, missing

    try:
        names, listed, proposed, missing = anyio.run(main)
        refused = httpx.post(url, json={}, timeout=WAIT_S)
    finally:
        server.should_exit = True
        t.join(WAIT_S)
        sock.close()
    assert not t.is_alive()
    assert names == TABLE
    assert not listed.isError and "toy" in listed.content[0].text
    assert not proposed.isError and "draft/1" in proposed.content[0].text
    assert auth.draft("toy", "draft/1").author.name == "test-agent"
    assert missing.isError and "no incident nope" in missing.content[0].text
    assert refused.status_code == 401
