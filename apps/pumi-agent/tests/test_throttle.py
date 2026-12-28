"""Exercise provider rate limits across HTTP and concurrent OCR callers."""

import asyncio

import httpx
import pytest
from conftest import candidate, headers

from pumi.providers import gemini as adapter
from pumi.schemas import ReceiptRequest
from pumi.settings import Settings

TEXT = "/internal/v1/recognize/text"
RECEIPT = "/internal/v1/recognize/receipt"


@pytest.mark.parametrize(
    "hint,seconds",
    [("17", 17), ("0", 1), ("999", 60), ("42.1", 5), ("not-a-number", 5)],
)
def test_throttling_is_bounded_and_sanitized(client, gemini, hint, seconds):
    """Check client sees bounded seconds for a hint from gemini without provider details.

    Returns: None.
    """
    gemini.return_value = httpx.Response(429, headers={"Retry-After": hint}, text="private")
    response = client.post(TEXT, json={"text": "Chi 50k"}, headers=headers())
    assert response.status_code == 502
    assert response.json() == {"code": "MODEL_UNAVAILABLE"}
    assert response.headers["retry-after"] == str(seconds)
    gemini.assert_awaited_once()


def test_deadlines_and_recovery_during_cooldown(client, gemini, monkeypatch):
    """Use monkeypatch to advance time for client calls sharing one gemini cooldown.

    Returns: None.
    """
    now = 100.0
    monkeypatch.setattr(adapter, "monotonic", lambda: now)
    info = {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "8.2s"}
    gemini.side_effect = [
        httpx.Response(429, json={"error": {"details": [info]}}),
        candidate({"amountVnd": 42000, "isExpense": True}),
    ]
    first = client.post(TEXT, json={"text": "Chi 50k"}, headers=headers())
    assert first.headers["retry-after"] == "9"
    now += 3
    meta = headers() | {"Content-Type": "image/jpeg"}
    assert client.post(RECEIPT, headers=meta, content=b"invalid").status_code == 415
    image = bytes([255, 216, 255, 1])
    expired = meta | {"X-Pumi-Deadline-Ms": "1"}
    assert client.post(RECEIPT, headers=expired, content=image).status_code == 504
    blocked = client.post(RECEIPT, headers=meta, content=image)
    assert blocked.status_code == 502 and blocked.headers["retry-after"] == "6"
    gemini.assert_awaited_once()
    now += 6
    assert client.post(RECEIPT, headers=meta, content=image).status_code == 200
    assert gemini.await_count == 2


def test_queued_receipts_stop_after_throttle(monkeypatch, gemini):
    """Use monkeypatch to limit gemini concurrency and verify blocked OCR calls.

    Returns: None.
    """
    monkeypatch.setenv("PUMI_RECEIPT_CONCURRENCY", "1")

    async def exercise():
        """Block the first call while other requests queue.

        Returns: None.
        """
        entered = asyncio.Event()
        release = asyncio.Event()

        async def limit(request):
            """Wait for release before responding to the first request.

            Returns: A simulated provider limit.
            """
            entered.set()
            await release.wait()
            return httpx.Response(429)

        gemini.side_effect = limit
        async with httpx.AsyncClient() as client:
            provider = adapter.Gemini(client, Settings.from_environment())
            image = ReceiptRequest("image/jpeg", bytearray([255, 216, 255]))
            calls = [asyncio.create_task(provider.recognize_receipt(image)) for _ in range(10)]
            await asyncio.wait_for(entered.wait(), 2)
            release.set()
            results = await asyncio.gather(*calls, return_exceptions=True)
            assert all(isinstance(result, adapter.ProviderBusy) for result in results)
            gemini.assert_awaited_once()

    asyncio.run(exercise())
