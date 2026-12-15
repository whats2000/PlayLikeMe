# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Loopback-only guard: refuses a foreign Host (DNS rebinding), a foreign
Origin (a page in the user's browser) and a missing or wrong token."""
import hmac
import json
from http.cookies import CookieError, SimpleCookie
from urllib.parse import parse_qs, parse_qsl, urlencode


def _query_token_path(path: str) -> bool:
    return path == "/ws" or path.startswith("/frames/")


class LocalOnly:
    def __init__(self, app, token: str, port: int):
        self.app = app
        self.token = token
        self.hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        self.origins = {f"http://127.0.0.1:{port}", f"http://localhost:{port}"}
        self.cookie_name = f"plm_token_{port}"

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        refusal = self._refusal(scope)
        if refusal is None:
            await self.app(scope, receive, send)
            return
        if refusal == "handoff":
            await self._handoff(scope, send)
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
        raw = scope["headers"]
        headers = {k.decode("latin-1").lower(): v.decode("latin-1")
                   for k, v in raw}
        hosts = [v for k, v in raw if k.lower() == b"host"]
        if len(hosts) != 1 or hosts[0].decode("latin-1").lower() not in self.hosts:
            return 421, "wrong host"
        origin = headers.get("origin")
        if origin is not None and origin.lower() not in self.origins:
            return 403, "wrong origin"
        query = self._query_token(scope)
        if (scope["type"] == "http" and scope["path"] == "/"
                and scope["method"] in ("GET", "HEAD") and query is not None):
            return "handoff" if self._same(query) else (401, "token required")
        if not self._token_ok(scope, headers, query):
            return 401, "token required"
        return None

    def _same(self, given: str) -> bool:
        return hmac.compare_digest(given.encode(), self.token.encode())

    @staticmethod
    def _query_token(scope):
        query = parse_qs(scope.get("query_string", b"").decode("latin-1"))
        values = query.get("token")
        return values[0] if values else None

    def _cookie_token(self, headers):
        try:
            jar = SimpleCookie(headers.get("cookie", ""))
        except CookieError:
            return None
        morsel = jar.get(self.cookie_name)
        return morsel.value if morsel else None

    def _token_ok(self, scope, headers, query) -> bool:
        candidates = []
        auth = headers.get("authorization", "")
        if auth.lower().startswith("bearer "):
            candidates.append(auth[7:].strip())
        candidates.append(self._cookie_token(headers))
        if (_query_token_path(scope["path"])
                and scope.get("method", "GET") == "GET"):
            candidates.append(query)
        return any(c is not None and self._same(c) for c in candidates)

    async def _handoff(self, scope, send):
        """Trade ?token= for the cookie; the page's other parameters (which run to
        show, say) stay in the URL, the token does not."""
        cookie = (f"{self.cookie_name}={self.token}; HttpOnly; "
                  "SameSite=Strict; Path=/")
        kept = [(k, v) for k, v in parse_qsl(scope.get("query_string", b"").decode("latin-1"),
                                             keep_blank_values=True) if k != "token"]
        location = "/" + ("?" + urlencode(kept) if kept else "")
        await send({"type": "http.response.start", "status": 303,
                    "headers": [(b"location", location.encode("latin-1")),
                                (b"set-cookie", cookie.encode()),
                                (b"content-length", b"0")]})
        await send({"type": "http.response.body", "body": b""})
