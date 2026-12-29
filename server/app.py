"""Photo tracing service for the website.

    pip install -r requirements.txt -r server/requirements.txt
    python -m uvicorn server.app:app --port 8600

POST /digitize with an image body (a photo, a scan or a screenshot) returns the four traced rows in microvolts and the flattened page.
Photos are held in memory for the request only.
"""
from __future__ import annotations

import base64
import logging
import threading

import cv2
import numpy as np
from fastapi import FastAPI, HTTPException, Request
from starlette.concurrency import run_in_threadpool

MAX_BYTES = 15_000_000
MAX_SIDE = 3000
MIN_SIDE = 500
log = logging.getLogger("cardiovision")
app = FastAPI(title="CardioVision photo tracing")
_busy = threading.Lock()  # one photo at a time: the models use every core


def page_payload(result: dict, width: int = 2400) -> dict:
    """The flattened page as a JPEG data URL, with the traced lines in its pixel coordinates."""
    from cardiovision import digitize as d
    page = result["page"]
    scale = width / page.shape[1]
    small = cv2.resize(page, (width, round(page.shape[0] * scale)), interpolation=cv2.INTER_AREA)
    ok, jpeg = cv2.imencode(".jpg", cv2.cvtColor(small, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 82])
    if not ok:
        raise RuntimeError("could not encode the page image")
    lines = [((d.ZERO_MV_TRIM[i] - row[::5] * d.MV_TO_PIXEL) * scale).round(1).tolist()
             for i, row in enumerate(result["rows"])]
    return {"url": "data:image/jpeg;base64," + base64.b64encode(jpeg).decode(), "width": width,
            "height": small.shape[0], "x0": d.T0 * scale, "x1": d.T1 * scale, "lines": lines}


def decode_photo(body: bytes) -> np.ndarray:
    image = cv2.imdecode(np.frombuffer(body, np.uint8), cv2.IMREAD_COLOR) if body else None
    if image is None:
        raise HTTPException(415, "This file is not a photo that can be read. Use JPEG or PNG.")
    h, w = image.shape[:2]
    scale = min(1.0, MAX_SIDE / max(w, h))
    size = (int(w * scale + 0.5), int(h * scale + 0.5))
    if min(size) < MIN_SIDE:
        raise HTTPException(422, f"The tracing image would be {size[0]} × {size[1]} px. "
                            f"Use a whole sheet with at least {MIN_SIDE} px on the shorter side after resizing.")
    if scale < 1:
        image = cv2.resize(image, size, interpolation=cv2.INTER_AREA)
    return cv2.cvtColor(image, cv2.COLOR_BGR2RGB)


def trace(image: np.ndarray) -> dict:
    from cardiovision.digitize import digitize
    result = digitize(image)
    quality = result["quality"]
    return {"rows": [np.round(row * 1000).clip(-32000, 32000).astype(int).tolist() for row in result["rows"]],
            "page": page_payload(result),
            "confidence": [q["median_prob"] for q in quality], "coverage": [q["coverage"] for q in quality]}


@app.get("/health")
def health() -> dict:
    return {"ready": True, "busy": _busy.locked()}


@app.post("/digitize")
async def digitize_photo(request: Request) -> dict:
    if int(request.headers.get("content-length") or 0) > MAX_BYTES:
        raise HTTPException(413, "The photo is larger than 15 MB.")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BYTES:
            raise HTTPException(413, "The photo is larger than 15 MB.")
    image = decode_photo(bytes(body))
    if not _busy.acquire(blocking=False):
        raise HTTPException(503, "Another photo is being traced. Try again in a minute.")
    try:
        return await run_in_threadpool(trace, image)
    except Exception as error:
        from cardiovision.digitize import NoSheet
        if isinstance(error, NoSheet):
            raise HTTPException(422, "The four rows of a 12-lead ECG could not be read. The image has to show three rows "
                                     "of four leads and a long lead II below them, with nothing cut off.") from error
        log.exception("tracing failed")
        raise HTTPException(500, "Tracing stopped because of a fault on our side. Try again in a minute.") from error
    finally:
        _busy.release()
