# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""The ASGI app. Routes are mounted here; every request passes LocalOnly."""
import contextlib
from pathlib import Path
from typing import TYPE_CHECKING

import anyio
from starlette.applications import Starlette
from starlette.exceptions import HTTPException
from starlette.middleware import Middleware
from starlette.responses import JSONResponse, PlainTextResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles
from starlette.websockets import WebSocketClose

from playlikeme.authoring.core import Authoring
from playlikeme.backends.cdp.chrome import DEFAULT_PORT as CHROME_PORT
from playlikeme.daemon.chrome_port import ChromePort
from playlikeme.daemon.inbox_wait import Listeners
from playlikeme.daemon.launcher import Launcher
from playlikeme.daemon import api, frames, ws
from playlikeme.daemon.restart import Restart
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

        async def fresh(message):
            # A folder being edited: a plain reload must get today's files.
            if message["type"] == "http.response.start":
                message["headers"] = [(k, v) for k, v in message.get("headers", [])
                                      if k.lower() != b"cache-control"] + [(b"cache-control", b"no-cache")]
            await send(message)
        await self.files(scope, receive, fresh)


def _fingerprint(directory: Path) -> tuple:
    """What changes when any file in the folder is added, removed or rewritten."""
    out = []
    for p in sorted(directory.rglob("*")):
        if p.is_file() and "__pycache__" not in p.parts:
            try:
                st = p.stat()
            except OSError:   # removed while listing
                continue
            out.append((str(p.relative_to(directory)), st.st_size, st.st_mtime_ns))
    return tuple(out)


async def _announce_ui_changes(directory: Path, bus, poll_s: float, settle_s: float) -> None:
    """Publish one {"type": "ui_changed"} once the folder has stopped changing for
    `settle_s`, so the open panel reloads after a whole edit, not halfway."""
    last = await anyio.to_thread.run_sync(_fingerprint, directory)
    changed_at = None
    while True:
        await anyio.sleep(poll_s)
        now = await anyio.to_thread.run_sync(_fingerprint, directory)
        if now != last:
            last, changed_at = now, anyio.current_time()
        elif changed_at is not None and anyio.current_time() - changed_at >= settle_s:
            changed_at = None
            bus.publish({"type": "ui_changed"})


def create_app(auth: Authoring, token: str, port: int,
               host_runner: "RunnerHost | None" = None,
               bus: "Bus | None" = None, ws_ping_s: float = 20.0,
               ui_dir: Path | None = None, ui_poll_s: float = 0.5, ui_settle_s: float = 1.0,
               chrome_port: "int | ChromePort" = CHROME_PORT,
               restart: Restart | None = None) -> Starlette:
    """`ui_dir` (a dev option) serves that folder at / in place of the placeholder,
    behind the same guard; its routes come last, so the daemon's own win. Its
    files are never cached, and a change to them is announced on the bus as
    {"type": "ui_changed"} once the folder settles, so the open panel reloads.
    `chrome_port` is the debug Chrome whose tabs /api/targets lists: a port, or the ChromePort
    that the run backend reads too, so a change from the panel reaches the next run.
    `restart` lets POST /api/restart restart the process (`serve.run` gives one); without it
    the route answers 503."""
    def publish_inbox(item: dict) -> None:
        # the inbox changed, or whether a mailbox listens: every panel is told (the core's
        # hook logs a failure; a listening change logs its own)
        if bus is not None:
            bus.publish({**item, "listening": listeners.listening})

    def listening_changed() -> None:
        waiting, unread = auth.inbox_counts()
        publish_inbox({"type": "inbox", "waiting": waiting, "unread": unread, "new": None})

    listeners = Listeners(listening_changed)
    auth.on_inbox = publish_inbox
    mcp = build_mcp(auth, bus)
    # The SDK's app serves its one route at /mcp; an ASGI endpoint sees the path unchanged.
    mcp_app = mcp.streamable_http_app()

    @contextlib.asynccontextmanager
    async def lifespan(app):
        async with mcp.session_manager.run(), anyio.create_task_group() as tg:
            if ui_dir is not None and bus is not None:
                tg.start_soon(_announce_ui_changes, Path(ui_dir), bus, ui_poll_s, ui_settle_s)
            yield
            tg.cancel_scope.cancel()
        listeners.close()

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
    app.state.restart = restart
    app.state.listeners = listeners
    app.state.launcher = Launcher()
    app.state.installs = anyio.CapacityLimiter(api.INSTALLS)
    app.state.chrome = chrome_port if isinstance(chrome_port, ChromePort) else ChromePort(chrome_port)
    return app
