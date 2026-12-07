# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Loopback-only guard: refuses a foreign Host (DNS rebinding), a foreign
Origin (a page in the user's browser) and a missing or wrong token."""
import hmac
import json
from urllib.parse import parse_qs

_QUERY_TOKEN_PREFIXES = ("/ws", "/frames")


class LocalOnly:
    def __init__(self, app, token: str, port: int):
        self.app = app
        self.token = token
        self.hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        self.origins = {f"http://127.0.0.1:{port}", f"http://localhost:{port}"}

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        refusal = self._refusal(scope)
        if refusal is None:
            await self.app(scope, receive, send)
            return
        status, message = refusal
        if scope["type"] == "websocket":
            # A websocket is refused before it is accepted: close with 1008.
            await receive()
            await send({"type": "websocket.close", "code": 1008})
            return
        body = json.dumps({"error": message}).encode()
        await send({"type": "http.response.start", "status": status,
                    "headers": [(b"content-type", b"application/json"),
                                (b"content-length", str(len(body)).encode())]})
        await send({"type": "http.response.body", "body": body})

    def _refusal(self, scope):
        headers = {k.decode("latin-1").lower(): v.decode("latin-1")
                   for k, v in scope["headers"]}
        if headers.get("host", "").lower() not in self.hosts:
            return 421, "wrong host"
        origin = headers.get("origin")
        if origin is not None and origin.lower() not in self.origins:
            return 403, "wrong origin"
        if not self._token_ok(scope, headers):
            return 401, "token required"
        return None

    def _token_ok(self, scope, headers) -> bool:
        given = None
        auth = headers.get("authorization", "")
        if auth.lower().startswith("bearer "):
            given = auth[7:].strip()
        elif scope["path"].startswith(_QUERY_TOKEN_PREFIXES):
            query = parse_qs(scope.get("query_string", b"").decode("latin-1"))
            values = query.get("token")
            given = values[0] if values else None
        if given is None:
            return False
        return hmac.compare_digest(given.encode(), self.token.encode())
