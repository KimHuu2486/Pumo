"""Run the real FastAPI graph with a closed, deterministic Gemini HTTP transport."""

import asyncio
import json
import os
import secrets
import time

import httpx
import uvicorn
from fastapi import Request
from pumi.main import create_app

last_slot = asyncio.Barrier(2)


async def gemini(_transport, request: httpx.Request) -> httpx.Response:
    """Reply to the outgoing Gemini request without opening a network connection via _transport.

    Returns: A synthetic generateContent response.
    """
    assert request.url.host == "generativelanguage.googleapis.com"
    assert request.headers["x-goog-api-key"] == "fixture"
    assert "authorization" not in request.headers
    part = json.loads(await request.aread())["contents"][0]["parts"][0]
    if "inline_data" in part:
        result = {
            "amountVnd": 42000,
            "isExpense": True,
            "date": "2026-11-21",
            "merchant": "PUMI TEST SHOP",
        }
    elif part["text"].startswith("{"):
        context = json.loads(part["text"])
        text = context["userText"]
        if text.startswith("Gợi ý"):
            result = {"intent": "budget"}
        elif text.startswith("Tổng chi"):
            result = {"intent": "cashflow", "firstFrom": "2099-01-01"}
        elif text.startswith("So sánh"):
            result = {
                "intent": "compare",
                "firstFrom": "2025-01-01",
                "firstTo": "2025-01-31",
                "secondFrom": "2025-02-01",
                "secondTo": "2025-02-28",
            }
        else:
            assert context["sourceWallets"] == ["Tiền mặt"]
            result = {"intent": "balance", "sourceWalletHint": "Tiền mặt"}
    else:
        if part["text"] == "Chi 50k lượt cuối":
            await asyncio.wait_for(last_slot.wait(), timeout=3)
        if part["text"] == "Chi 50k chờ":
            print("MODEL_WAITING", flush=True)
            await asyncio.sleep(15)
        result = {"amountVnd": 50000, "isExpense": True}
    parts = [{"text": json.dumps(result)}]
    return httpx.Response(200, json={"candidates": [{"content": {"parts": parts}}]})


httpx.AsyncHTTPTransport.handle_async_request = gemini
os.environ.update(
    PUMI_SERVICE_TOKEN=os.environ["LIVE_TOKEN"],
    PUMI_GEMINI_KEY="fixture",
    PUMI_GEMINI_MODEL="fixture-model",
)
app = create_app()


@app.middleware("http")
async def record(request: Request, call_next):
    """Measure the server span for request around call_next without persisting user content.

    Returns: The unchanged Agent response.
    """
    start = time.perf_counter()
    response = await call_next(request)
    if request.url.path.startswith("/internal/v1/"):
        _, trace, parent, _ = request.headers["traceparent"].split("-")
        print(
            "SPAN "
            + json.dumps(
                {
                    "server": "agent",
                    "path": request.url.path,
                    "trace": trace,
                    "parent": parent,
                    "id": secrets.token_hex(8),
                    "durationMs": (time.perf_counter() - start) * 1000,
                }
            ),
            flush=True,
        )
    return response


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8198, access_log=False)
