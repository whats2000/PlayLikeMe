# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The ASGI app. Routes are mounted here; every request passes LocalOnly."""
import contextlib
from pathlib import Path
from typing import TYPE_CHECKING

from starlette.applications import Starlette
from starlette.exceptions import HTTPException
from starlette.middleware import Middleware
from starlette.responses import JSONResponse, PlainTextResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles
from starlette.websockets import WebSocketClose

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


# Paths the daemon answers itself; a --ui-dir file never shadows them.
_OWN = ("/api", "/ws", "/frames", "/mcp")


class _Ui:
    """A local UI folder served at /, index.html for /. The daemon's own paths
    are not looked up in it: those answer the JSON 404."""
    def __init__(self, directory: Path):
        self.files = StaticFiles(directory=directory, html=True)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":   # a websocket to a file: refused, not a crash
            await WebSocketClose()(scope, receive, send)
            return
        path = scope["path"].lower()   # Windows finds api/x for /API/x
        if any(path == p or path.startswith(p + "/") for p in _OWN):
            raise HTTPException(404)
        await self.files(scope, receive, send)


def create_app(auth: Authoring, token: str, port: int,
               host_runner: "RunnerHost | None" = None,
               bus: "Bus | None" = None, ws_ping_s: float = 20.0,
               ui_dir: Path | None = None) -> Starlette:
    """`ui_dir` (a dev option) serves that folder at / in place of the placeholder,
    behind the same guard; its routes come last, so the daemon's own win."""
    mcp = build_mcp(auth, bus)
    # The SDK's app serves its one route at /mcp; an ASGI endpoint sees the path unchanged.
    mcp_app = mcp.streamable_http_app()

    @contextlib.asynccontextmanager
    async def lifespan(app):
        async with mcp.session_manager.run():
            yield

    home = [Route("/", _home)] if ui_dir is None else []
    ui = [Mount("/", app=_Ui(Path(ui_dir)))] if ui_dir is not None else []
    app = Starlette(
        routes=[*home, Route("/api/ping", _ping), *api.routes(), *frames.routes(), *ws.routes(),
                Route("/mcp", mcp_app), *ui],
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
