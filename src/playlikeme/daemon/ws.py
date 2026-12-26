# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""``WS /ws``: a snapshot, then every bus item as it happens, so the panel
never polls. The event loop never waits on the bus: items are pulled in a
worker thread, and the subscription is closed when the client goes."""
import json
import logging

import anyio
from starlette.concurrency import run_in_threadpool
from starlette.routing import WebSocketRoute
from starlette.websockets import WebSocket, WebSocketDisconnect, WebSocketState

from playlikeme.daemon import api
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.wire import to_json

log = logging.getLogger(__name__)


async def _snapshot(ws: WebSocket) -> dict:
    """The panel's first item. `api.LISTED` is its read's number (see `api.Lists`): kept here."""
    auth = ws.app.state.auth
    n = api.lists(ws.app).begin()
    waiting, unread = await run_in_threadpool(auth.inbox_counts)
    inbox = {"waiting": waiting, "unread": unread, "listening": ws.app.state.listeners.listening}
    entries = await api.status(ws)
    pending = len(await run_in_threadpool(auth.pending))
    # a scenario added or deleted meanwhile: without it, the panel that shows it would leave it
    n, entries = api.lists(ws.app).latest(n, entries)
    return {"type": "snapshot", "status": entries, "pending": pending,
            "live": {e["id"]: e["live"] for e in entries}, "inbox": inbox, api.LISTED: n}


async def _after_swap(ws: WebSocket, scenario: str) -> bool:
    """A go-live that waited for a safe point was applied on the step thread,
    which only published the step. Tell this client what it became."""
    auth = ws.app.state.auth
    try:
        state = await run_in_threadpool(auth.live_state, scenario)
        count = len(await run_in_threadpool(auth.pending))
    except Exception:
        log.exception("could not read the live state of %s after a swap", scenario)
        return True
    return (await _send(ws, {"type": "live", "scenario": scenario, **to_json(state)})
            and await _send(ws, {"type": "pending", "count": count}))


async def _send(ws: WebSocket, item: dict) -> bool:
    """False once the client is gone. Only a send that fails is read as 'gone':
    a bug elsewhere must not look like a closed tab."""
    try:
        await ws.send_text(json.dumps(item))
    except (WebSocketDisconnect, OSError):
        return False
    except RuntimeError:  # starlette: a send after the socket closed
        if ws.application_state is WebSocketState.CONNECTED:
            raise
        return False
    return True


async def _pump(ws: WebSocket, sub, ping_s: float, listed: int = 0) -> None:
    """Returns when the client is gone. Its worker threads use a limiter of
    their own, so readers never queue behind (or in front of) API calls.
    `listed`: the snapshot's read number; a list read before it is older than it."""
    limiter = anyio.CapacityLimiter(1)
    while True:
        item = await anyio.to_thread.run_sync(sub.get, ping_s, abandon_on_cancel=True, limiter=limiter)
        if item is None:
            if not await _send(ws, {"type": "ping"}):
                return
            continue
        if api.LISTED in item:
            if item[api.LISTED] < listed:
                continue
            item = {k: v for k, v in item.items() if k != api.LISTED}   # shared with other panels
        if not await _send(ws, item):
            return
        scenario = item.get("scenario")
        if item.get("type") == "step" and item.get("swapped") and scenario is not None:
            if not await _after_swap(ws, scenario):
                return


async def _watch(ws: WebSocket, scope: anyio.CancelScope) -> None:
    """Notice the client leaving; nothing it sends is read."""
    while (await ws.receive())["type"] != "websocket.disconnect":
        pass
    scope.cancel()


async def stream(ws: WebSocket) -> None:
    await ws.accept()
    bus = ws.app.state.bus or Bus()
    sub = bus.subscribe()  # before the snapshot, so nothing between them is lost
    try:
        snap = await _snapshot(ws)
        listed = snap.pop(api.LISTED)
        if not await _send(ws, snap):
            return
        async with anyio.create_task_group() as tg:
            tg.start_soon(_watch, ws, tg.cancel_scope)
            await _pump(ws, sub, ws.app.state.ws_ping_s, listed)
            tg.cancel_scope.cancel()
    finally:
        sub.close()


def routes() -> list[WebSocketRoute]:
    return [WebSocketRoute("/ws", stream)]
