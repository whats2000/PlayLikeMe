# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The ASGI app. Routes are mounted here; every request passes LocalOnly."""
from typing import Any

from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.responses import JSONResponse
from starlette.routing import Route

from playlikeme.authoring.core import Authoring
from playlikeme.daemon.security import LocalOnly


async def _ping(request):
    return JSONResponse({"ok": True})


def create_app(auth: Authoring, token: str, port: int,
               host_runner: Any = None,  # a RunnerHost (Task 3)
               bus: Any = None) -> Starlette:  # a Bus (Task 3)
    app = Starlette(
        routes=[Route("/api/ping", _ping)],
        middleware=[Middleware(LocalOnly, token=token, port=port)],
    )
    app.state.auth = auth
    app.state.token = token
    app.state.port = port
    app.state.host_runner = host_runner
    app.state.bus = bus
    return app
