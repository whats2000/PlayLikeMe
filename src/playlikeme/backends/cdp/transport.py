# PlayLikeMe - JSON-RPC over the DevTools websocket
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""A minimal CDP client: one request at a time, events skipped.

Every call has a timeout. A call that fails leaves the socket in an unknown
state (a late reply could arrive for the wrong id), so the transport closes
itself and the caller reconnects."""
import itertools
import json
import threading
import time

from playlikeme.backends.base import BackendError


class CdpError(BackendError):
    """Chrome is not reachable, did not answer, or refused a command."""


class Transport:
    def __init__(self, ws, timeout_s: float = 10.0):
        self._ws = ws
        self._timeout = timeout_s
        self._ids = itertools.count(1)
        self._lock = threading.Lock()
        self.closed = False

    @classmethod
    def connect(cls, ws_url: str, timeout_s: float = 10.0) -> "Transport":
        import websocket
        try:
            ws = websocket.create_connection(ws_url, timeout=timeout_s, suppress_origin=True)
        except (OSError, websocket.WebSocketException) as e:
            raise CdpError(f"cannot connect to {ws_url}: {e}") from None
        return cls(ws, timeout_s)

    def call(self, method: str, timeout_s: float | None = None, **params) -> dict:
        """One command. timeout_s bounds the whole call, events included."""
        limit = self._timeout if timeout_s is None else timeout_s
        with self._lock:
            if self.closed:
                raise CdpError(f"{method}: the connection is closed")
            mid = next(self._ids)
            deadline = time.monotonic() + limit
            try:
                self._ws.settimeout(limit)
                self._ws.send(json.dumps({"id": mid, "method": method, "params": params}))
                while True:
                    left = deadline - time.monotonic()
                    if left <= 0:
                        raise TimeoutError(f"no reply within {limit:g} s")
                    self._ws.settimeout(left)
                    msg = json.loads(self._ws.recv())
                    if msg.get("id") == mid:
                        break
            except Exception as e:  # noqa: BLE001 - any socket failure ends this connection
                self._close()
                raise CdpError(f"{method}: no reply ({type(e).__name__}: {e})") from None
        if "error" in msg:
            raise CdpError(f"{method}: {msg['error'].get('message', msg['error'])}")
        return msg.get("result", {})

    def _close(self) -> None:
        self.closed = True
        try:
            self._ws.close()
        except Exception:  # noqa: BLE001
            pass

    def close(self) -> None:
        with self._lock:
            self._close()
