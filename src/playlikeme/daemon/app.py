# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The ASGI app. Routes are mounted here; every request passes LocalOnly."""
from typing import TYPE_CHECKING

from starlette.applications import Starlette
from starlette.exceptions import HTTPException
from starlette.middleware import Middleware
from starlette.responses import JSONResponse
from starlette.routing import Route

from playlikeme.authoring.core import Authoring
from playlikeme.daemon import api, frames, ws
from playlikeme.daemon.security import LocalOnly

if TYPE_CHECKING:
    from playlikeme.daemon.bus import Bus
    from playlikeme.daemon.host import RunnerHost


async def _ping(request):
    return JSONResponse({"ok": True})


def create_app(auth: Authoring, token: str, port: int,
               host_runner: "RunnerHost | None" = None,
               bus: "Bus | None" = None, ws_ping_s: float = 20.0) -> Starlette:
    app = Starlette(
        routes=[Route("/api/ping", _ping), *api.routes(), *frames.routes(), *ws.routes()],
        middleware=[Middleware(LocalOnly, token=token, port=port)],
        exception_handlers={HTTPException: api.http_error},
    )
    app.state.auth = auth
    app.state.token = token
    app.state.port = port
    app.state.host_runner = host_runner
    app.state.bus = bus
    app.state.ws_ping_s = ws_ping_s
    return app
