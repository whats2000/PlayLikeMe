# PlayLikeMe - a local HTTP server for test pages
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Serve a folder on 127.0.0.1 for the length of a test."""
import functools
import http.server
import threading
from collections.abc import Callable
from pathlib import Path


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve(dir: Path) -> tuple[str, Callable[[], None]]:
    handler = functools.partial(_Quiet, directory=str(dir))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    def stop():
        httpd.shutdown()
        httpd.server_close()
    return f"http://127.0.0.1:{httpd.server_address[1]}", stop
