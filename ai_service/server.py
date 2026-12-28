"""FastAPI service that wraps the fine-tuned model. The Node backend calls it over HTTP.

    GET  /health   -> is the model loaded?
    POST /map      -> one Shopify product in, one checked Amazon SP-API listing out

Run locally with the stand-in model:  AI_FAKE_MODEL=1 uvicorn server:app --port 8000
On Colab:                            see colab_launch.py
"""
from __future__ import annotations

import hmac
import logging
import os
import time
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel

import postprocess
import prompt
from model_runner import create_runner

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("ai_service")


@asynccontextmanager
async def lifespan(app: FastAPI):
    runner = create_runner()
    runner.load()  # blocks until the model is in GPU memory, so /health only answers when ready
    app.state.runner = runner
    if os.getenv("AI_FAKE_MODEL") == "1" or runner.name == "fake-model":
        log.warning(
            "AI_FAKE_MODEL=1 is active - running FakeRunner (stand-in responses, NOT the fine-tuned Qwen model)."
        )
    if not os.getenv("AI_SERVICE_TOKEN"):
        log.warning("AI_SERVICE_TOKEN is not set - the API is open to anyone with the URL.")
    yield


app = FastAPI(title="AmazonMap AI service", lifespan=lifespan)


def require_token(x_api_key: str | None = Header(default=None)) -> None:
    expected = os.getenv("AI_SERVICE_TOKEN")
    if not expected:
        return
    if not x_api_key or not hmac.compare_digest(x_api_key, expected):
        raise HTTPException(status_code=401, detail="Invalid API key")


class MapRequest(BaseModel):
    product: dict
    max_new_tokens: int | None = None


@app.get("/health")
def health(_: None = Depends(require_token)):
    runner = app.state.runner
    return {
        "status": "ok" if runner.loaded else "loading",
        "model": runner.name,
        "checkpoint": runner.checkpoint_path,
    }


@app.post("/map")
def map_product(body: MapRequest, _: None = Depends(require_token)):
    runner = app.state.runner
    if not body.product.get("title"):
        raise HTTPException(status_code=422, detail="product.title is required")

    ctx = prompt.build_context(body.product)
    messages = prompt.build_messages(ctx["model_input"])

    started = time.time()
    try:
        raw = runner.generate(messages, body.max_new_tokens or prompt.max_new_tokens_default())
    except Exception as exc:  # GPU out-of-memory, CUDA errors, etc.
        log.exception("Generation failed")
        raise HTTPException(status_code=500, detail=f"Generation failed: {exc}") from exc

    result = postprocess.process(raw, ctx)
    result["model"] = runner.name
    result["duration_ms"] = int((time.time() - started) * 1000)
    return result