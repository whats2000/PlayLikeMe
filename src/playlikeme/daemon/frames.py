# PlayLikeMe - daemon
# Copyright (C) 2026 whats2000
#
# SPDX-License-Identifier: GPL-3.0-or-later
"""Frames and crops served by reference. `encode` is the one PNG encoder: the
HTTP route and the MCP tools both use it."""
import hashlib

import cv2
import numpy as np
from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

_CACHE = "private, max-age=31536000, immutable"


def encode(img: np.ndarray, box: tuple[int, int, int, int] | None = None,
           max_side: int | None = None, pad: int = 0) -> bytes:
    """PNG bytes of `img`: cropped to `box` (x, y, w, h; grown by `pad`, clipped
    to the frame), then downscaled so the long side is at most `max_side`."""
    if box is not None:
        h, w = img.shape[:2]
        x, y, bw, bh = box
        x0, y0 = max(0, x - pad), max(0, y - pad)
        x1, y1 = min(w, x + bw + pad), min(h, y + bh + pad)
        if x1 <= x0 or y1 <= y0:
            raise ValueError("the box is outside the frame")
        img = img[y0:y1, x0:x1]
    if max_side is not None:
        long_side = max(img.shape[:2])
        if long_side > max_side:
            k = max_side / long_side
            size = (max(1, round(img.shape[1] * k)), max(1, round(img.shape[0] * k)))
            img = cv2.resize(img, size, interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".png", img)
    if not ok:
        raise ValueError("could not encode the frame")
    return buf.tobytes()


def _bad(message: str) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=400)


def _int_query(value: str, what: str) -> int:
    try:
        return int(value)
    except ValueError:
        raise ValueError(f"{what} must be whole numbers") from None


async def _frame(request) -> Response:
    ref = request.path_params["ref"]
    q = request.query_params
    try:
        box = None
        if "box" in q:
            parts = q["box"].split(",")
            if len(parts) != 4:
                raise ValueError("box must be x,y,w,h")
            box = tuple(_int_query(p, "box") for p in parts)
            if box[2] <= 0 or box[3] <= 0 or box[0] < 0 or box[1] < 0:
                raise ValueError("box must be x,y,w,h inside the frame")
        max_side = None
        if "max" in q:
            max_side = _int_query(q["max"], "max")
            if max_side <= 0:
                raise ValueError("max must be a positive number")
        try:
            img = await run_in_threadpool(request.app.state.auth.ws.frame, ref)
        except ValueError:
            raise ValueError("that is not a frame reference") from None
        if img is None:
            return JSONResponse({"error": "that frame is no longer kept"}, status_code=404)
        body = await run_in_threadpool(encode, img, box, max_side)
    except ValueError as e:
        return _bad(str(e))
    etag = '"' + hashlib.sha256(body).hexdigest()[:24] + '"'
    return Response(body, media_type="image/png",
                    headers={"Cache-Control": _CACHE, "ETag": etag})


def routes() -> list[Route]:
    return [Route("/frames/{ref:path}", _frame)]
