"""HTTP front for MealDetector, reached by the backend Worker through a Cloudflare Tunnel.

FOOD_API_KEY=... python server.py
"""
import os
import secrets
import sys
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from meal_detector import MealDetector, decode_image

HERE = Path(__file__).parent
MAX_BYTES = 8 * 1024 * 1024


def create_app(load_detector, api_key: str) -> FastAPI:
    """load_detector() runs once at startup and returns an object with detect(image) and close()."""
    if not api_key:
        raise ValueError("FOOD_API_KEY must be set: the service is reachable from the internet")
    expected = f"Bearer {api_key}".encode()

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
        try:
            image = await run_in_threadpool(decode_image, bytes(body))
        except ValueError as error:
            raise HTTPException(400, str(error)) from error
        return await run_in_threadpool(request.app.state.detector.detect, image)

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
        create_app(load_models, os.environ.get("FOOD_API_KEY", "")),
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8000")),
    )
