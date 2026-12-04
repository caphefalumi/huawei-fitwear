"""HTTP front for MealDetector, reached by the backend Worker through a Cloudflare Tunnel.

FOOD_API_KEY=... python server.py
"""
import hashlib
import os
import secrets
import sys
import time
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from cachetools import TTLCache
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from meal_detector import MealDetector, decode_image

HERE = Path(__file__).parent
MAX_BYTES = 8 * 1024 * 1024
CACHE_SIZE = 256
CACHE_TTL = 3600  # seconds


def create_app(
    load_detector,
    api_key: str,
    cache_size: int = CACHE_SIZE,
    cache_ttl: float = CACHE_TTL,
    timer=time.monotonic,
) -> FastAPI:
    """load_detector() runs once at startup and returns an object with detect(image) and close().

    Results are cached by the SHA-256 of the request body for cache_ttl seconds, least recently
    used first when full. cache_size 0 turns the cache off. Only touched on the event loop.
    """
    if not api_key:
        raise ValueError("FOOD_API_KEY must be set: the service is reachable from the internet")
    expected = f"Bearer {api_key}".encode()
    cache = TTLCache(maxsize=cache_size, ttl=cache_ttl, timer=timer) if cache_size > 0 else None

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.detector = load_detector()
        yield
        app.state.detector.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/health")
    def health():
        return {"ok": True}

    @app.post("/detect")
    async def detect(request: Request):
        # The key is checked before any of the body is read.
        given = request.headers.get("authorization", "").encode()
        if not secrets.compare_digest(given, expected):
            raise HTTPException(401, "Unauthorized")
        body = bytearray()
        async for chunk in request.stream():
            body += chunk
            if len(body) > MAX_BYTES:
                raise HTTPException(413, "Image too large")
        digest = hashlib.sha256(body).digest()
        if cache is not None and (hit := cache.get(digest)) is not None:
            return hit
        try:
            image = await run_in_threadpool(decode_image, bytes(body))
        except ValueError as error:
            raise HTTPException(400, str(error)) from error
        result = await run_in_threadpool(request.app.state.detector.detect, image)
        if cache is not None:
            cache[digest] = result
        return result

    return app


def load_models() -> MealDetector:
    food = Path(os.environ.get("FOOD_MODEL", HERE / "food_model.onnx"))
    drink = Path(os.environ.get("DRINK_MODEL", HERE / "drink_model.onnx"))
    for path in (food, drink):
        if not path.is_file():
            raise FileNotFoundError(f"model not found: {path}")
    detector = MealDetector(food, drink)
    print(f"models loaded: {detector.model_versions}", file=sys.stderr)
    return detector


if __name__ == "__main__":
    # Loopback by default, as cloudflared runs on the same machine. The container sets HOST.
    uvicorn.run(
        create_app(
            load_models,
            os.environ.get("FOOD_API_KEY", ""),
            int(os.environ.get("CACHE_SIZE", CACHE_SIZE)),
            float(os.environ.get("CACHE_TTL", CACHE_TTL)),
        ),
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8000")),
    )
