"""Check optional receipt resizing and the preservation of existing provider behavior."""

import asyncio
from io import BytesIO
from time import time_ns

import httpx
import pytest
from conftest import candidate, headers
from fastapi.testclient import TestClient
from PIL import Image

from pumi.main import create_app
from pumi.providers.gemini import Gemini, ProviderError
from pumi.receipts import optimize_receipt
from pumi.schemas import ReceiptRequest
from pumi.settings import Settings


def test_png_preserves_pixels_and_input():
    """Check lossless PNG reduction, input ownership and MIME.

    Returns: None.
    """
    data = BytesIO()
    with Image.new("RGB", (800, 720), "white") as image:
        image.save(data, "PNG", compress_level=0)
        original = ReceiptRequest("image/png", bytearray(data.getvalue()))
        result = asyncio.run(optimize_receipt(original))
        assert original.image == data.getvalue()
        assert result.mime == original.mime
        assert len(result.image) < len(original.image)
        with Image.open(BytesIO(result.image)) as converted:
            assert converted.tobytes() == image.tobytes()


def test_camera_receipt_uses_jpeg_subsampling():
    """Decode a camera-sized image with bounded resolution and unchanged aspect ratio.

    Returns: None.
    """
    data = BytesIO()
    with Image.new("RGB", (4000, 3000), "white") as image:
        image.save(data, "JPEG", quality=96)
    original = ReceiptRequest("image/jpeg", bytearray(data.getvalue() + bytes(300000)))
    result = asyncio.run(optimize_receipt(original))
    assert len(result.image) < len(original.image)
    with Image.open(BytesIO(result.image)) as converted:
        assert converted.format == "JPEG"
        assert converted.size == (2000, 1500)


@pytest.mark.parametrize("size,orientation", [((600, 3000), 1), ((3000, 2000), 6)])
def test_preserve_sensitive_receipt_geometry(size, orientation):
    """Preserve a narrow size or nontrivial orientation without touching the input.

    Returns: None.
    """
    data = BytesIO()
    exif = Image.Exif()
    exif[274] = orientation
    with Image.new("RGB", size) as image:
        image.save(data, "JPEG", exif=exif)
    original = ReceiptRequest("image/jpeg", bytearray(data.getvalue() + bytes(300000)))
    assert asyncio.run(optimize_receipt(original)) is original


def test_invalid_and_small_images_pass_through():
    """Keep existing provider validation for malformed or tiny images.

    Returns: None.
    """
    for length in [12, 300000]:
        payload = ReceiptRequest("image/png", bytearray(length))
        assert asyncio.run(optimize_receipt(payload)) is payload


def test_receipt_options_are_opt_in(monkeypatch):
    """Use monkeypatch to verify defaults and an invalid server budget.

    Returns: None.
    """
    monkeypatch.delenv("PUMI_RECEIPT_TIMEOUT_MS", raising=False)
    monkeypatch.delenv("PUMI_OPTIMIZE_RECEIPTS", raising=False)
    settings = Settings.from_environment()
    assert not settings.optimize_receipts and settings.receipt_timeout_ms == 5000
    monkeypatch.setenv("PUMI_RECEIPT_TIMEOUT_MS", "10001")
    with pytest.raises(ValueError):
        Settings.from_environment()


def test_optimized_agent_keeps_earlier_deadline(monkeypatch, gemini):
    """Use monkeypatch to enable OCR and verify gemini never sees expired uploads.

    Returns: None.
    """
    monkeypatch.setenv("PUMI_OPTIMIZE_RECEIPTS", "true")
    monkeypatch.setenv("PUMI_RECEIPT_TIMEOUT_MS", "10000")
    gemini.return_value = candidate({"amountVnd": 42000, "isExpense": True})
    body = BytesIO()
    with Image.new("RGB", (640, 480), "white") as image:
        image.save(body, "PNG", compress_level=0)
    path = "/internal/v1/recognize/receipt"
    with TestClient(create_app()) as client:
        meta = headers() | {
            "Content-Type": "image/png",
            "X-Pumi-Deadline-Ms": str(time_ns() // 1_000_000 - 1),
        }
        assert client.post(path, headers=meta, content=body.getvalue()).status_code == 504
        gemini.assert_not_awaited()
        meta = headers() | {
            "Content-Type": "image/png",
            "X-Pumi-Deadline-Ms": str(time_ns() // 1_000_000 + 10000),
        }
        response = client.post(path, headers=meta, content=body.getvalue())
        assert response.status_code == 200 and response.json()["amountVnd"] == 42000
        gemini.assert_awaited_once()
        request = gemini.await_args.args[0]
        assert request.extensions["timeout"]["read"] == 10
        assert len(request.content) < len(body.getvalue())


def test_receipt_slots_cancel_waiters_and_release_on_failure(monkeypatch, gemini):
    """Use monkeypatch to limit gemini to one OCR and cancel a queued caller.

    Returns: None.
    """
    monkeypatch.setenv("PUMI_RECEIPT_CONCURRENCY", "1")
    gemini.return_value = candidate({"amountVnd": 42000, "isExpense": True})

    async def exercise():
        """Check cancellation and slot reuse with a single shared client.

        Returns: None.
        """
        async with httpx.AsyncClient() as client:
            provider = Gemini(client, Settings.from_environment())
            payload = ReceiptRequest("image/png", bytearray(b"abc"))
            assert provider.receipt_slots is not None
            async with provider.receipt_slots:
                with pytest.raises(TimeoutError):
                    async with asyncio.timeout(0.02):
                        await provider.recognize_receipt(payload)
                gemini.assert_not_awaited()
            gemini.side_effect = httpx.ReadTimeout("test")
            with pytest.raises(ProviderError):
                await provider.recognize_receipt(payload)
            gemini.side_effect = None
            async with asyncio.timeout(1):
                result = await provider.recognize_receipt(payload)
            assert result.amountVnd == 42000
            assert gemini.await_count == 2

    asyncio.run(exercise())
