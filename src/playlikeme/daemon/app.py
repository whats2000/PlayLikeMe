# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The ASGI app. Routes are mounted here; every request passes LocalOnly."""
import contextlib
from typing import TYPE_CHECKING

from starlette.applications import Starlette
from starlette.exceptions import HTTPException
from starlette.middleware import Middleware
from starlette.responses import JSONResponse, PlainTextResponse
from starlette.routing import Route

from playlikeme.authoring.core import Authoring
from playlikeme.daemon import api, frames, ws
from playlikeme.daemon.security import LocalOnly
from playlikeme.mcp.server import build_mcp

if TYPE_CHECKING:
    from playlikeme.daemon.bus import Bus
    from playlikeme.daemon.host import RunnerHost


async def _ping(request):
    return JSONResponse({"ok": True})


async def _home(request):
    # Until the panel replaces it. The cookie hand-off for /?token= is done by LocalOnly.
    return PlainTextResponse("PlayLikeMe is running. The panel arrives in a later version.")


def create_app(auth: Authoring, token: str, port: int,
               host_runner: "RunnerHost | None" = None,
               bus: "Bus | None" = None, ws_ping_s: float = 20.0) -> Starlette:
    mcp = build_mcp(auth)
    # The SDK's app serves its one route at /mcp; an ASGI endpoint sees the path unchanged.
    mcp_app = mcp.streamable_http_app()

    @contextlib.asynccontextmanager
    async def lifespan(app):
        async with mcp.session_manager.run():
            yield

    app = Starlette(
        routes=[Route("/", _home), Route("/api/ping", _ping), *api.routes(), *frames.routes(), *ws.routes(),
                Route("/mcp", mcp_app)],
        middleware=[Middleware(LocalOnly, token=token, port=port)],
        exception_handlers={HTTPException: api.http_error},
        lifespan=lifespan,
    )
    app.state.auth = auth
    app.state.token = token
    app.state.port = port
    app.state.host_runner = host_runner
    app.state.bus = bus
    app.state.ws_ping_s = ws_ping_s
    return app
