"""Start server.py, call `frame` and `/notify` through the SDK client, assert the shapes.

Run: uv run --with "mcp<2" python spike/mcp_probe/selftest.py
"""
from __future__ import annotations

import asyncio
import base64
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

PORT = 8791
HERE = Path(__file__).parent


async def main() -> None:
    url = f"http://127.0.0.1:{PORT}/mcp"
    async with streamablehttp_client(url) as (r, w, _):
        async with ClientSession(r, w) as s:
            init = await s.initialize()
            exp = init.capabilities.experimental
            assert exp and "claude/channel" in exp, f"capability missing: {exp}"
            print("capability experimental:", exp)
            await s.list_tools()
            res = await s.call_tool("frame", {})
            kinds = [c.type for c in res.content]
            print("content blocks:", kinds)
            img = next(c for c in res.content if c.type == "image")
            raw = base64.b64decode(img.data)
            assert img.mimeType == "image/png" and raw[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
            assert any(c.type == "text" for c in res.content)
            print(f"PNG ok: {len(raw)} bytes, {img.mimeType}")
            out = urllib.request.urlopen(
                urllib.request.Request(f"http://127.0.0.1:{PORT}/notify", method="POST")
            ).read()
            print("notify:", out.decode())
            assert b'"sent_to":1' in out.replace(b" ", b"")
    print("SELFTEST OK")


if __name__ == "__main__":
    p = subprocess.Popen([sys.executable, str(HERE / "server.py"), str(PORT)],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.time() + 30
        while True:
            try:
                socket.create_connection(("127.0.0.1", PORT), timeout=1).close()
                break
            except OSError:
                if time.time() > deadline or p.poll() is not None:
                    raise SystemExit("server did not start")
                time.sleep(0.2)
        asyncio.run(main())
    finally:
        p.terminate()
        p.wait()
