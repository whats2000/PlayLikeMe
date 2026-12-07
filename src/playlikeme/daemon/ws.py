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
from starlette.websockets import WebSocket, WebSocketDisconnect

from playlikeme.daemon import api
from playlikeme.daemon.bus import Bus
from playlikeme.daemon.wire import to_json

log = logging.getLogger(__name__)


async def _snapshot(ws: WebSocket) -> dict:
    auth = ws.app.state.auth
    live = {sid: to_json(await run_in_threadpool(auth.live_state, sid))
            for sid in await run_in_threadpool(auth.scenario_ids)}
    return {"type": "snapshot", "status": await api.status(ws),
            "pending": len(await run_in_threadpool(auth.pending)), "live": live}


async def _after_swap(ws: WebSocket, scenario: str) -> None:
    """A go-live that waited for a safe point was applied on the step thread,
    which only published the step. Tell this client what it became."""
    auth = ws.app.state.auth
    try:
        state = await run_in_threadpool(auth.live_state, scenario)
        count = len(await run_in_threadpool(auth.pending))
    except Exception:
        log.exception("could not read the live state of %s after a swap", scenario)
        return
    await _send(ws, {"type": "live", "scenario": scenario, **to_json(state)})
    await _send(ws, {"type": "pending", "count": count})


async def _send(ws: WebSocket, item: dict) -> None:
    await ws.send_text(json.dumps(item))


async def _pump(ws: WebSocket, sub, ping_s: float) -> None:
    while True:
        item = await anyio.to_thread.run_sync(sub.get, ping_s, abandon_on_cancel=True)
        if item is None:
            await _send(ws, {"type": "ping"})
            continue
        await _send(ws, item)
        if item.get("type") == "step" and item.get("swapped"):
            await _after_swap(ws, item["scenario"])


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
        await _send(ws, await _snapshot(ws))
        async with anyio.create_task_group() as tg:
            tg.start_soon(_watch, ws, tg.cancel_scope)
            await _pump(ws, sub, ws.app.state.ws_ping_s)
    except (WebSocketDisconnect, RuntimeError):
        pass  # the client went away mid-send
    finally:
        sub.close()


def routes() -> list[WebSocketRoute]:
    return [WebSocketRoute("/ws", stream)]
