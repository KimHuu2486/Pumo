"""Exercise U501 at the binary HTTP boundary with offline Gemini responses."""

import asyncio
import base64
import json
from pathlib import Path

import pytest
from conftest import CASES, SPEC, candidate, headers
from starlette.requests import Request

from pumi.api.internal import dispatch
from pumi.graphs.recognition import Operation

PATH = "/internal/v1/recognize/receipt"
LIMIT = SPEC["paths"][PATH]["post"]["requestBody"]["content"]["image/png"]["schema"]["x-max-bytes"]
FIXTURES = Path(__file__).with_name("fixtures")
PNG = (FIXTURES / "one.png").read_bytes()
EMPTY = dict.fromkeys(("amountVnd", "isExpense", "date", "merchant"))
ERRORS = {case["response"]["code"]: case["status"] for case in CASES["errors"]}


@pytest.mark.parametrize(
    "case", [c for c in CASES["success"] if c["operation"] == "recognizeReceipt"]
)
def test_receipt_contract(client, gemini, case):
    """Replay each case through client and inspect the exact image sent to gemini.

    Returns: None.
    """
    sample = case["request"]
    gemini.return_value = candidate(case["response"])
    response = client.post(
        PATH,
        headers=headers() | {"Content-Type": sample["mimeType"]},
        content=base64.b64decode(sample["bytesBase64"]),
    )
    assert response.status_code == 200
    assert response.json() == case["response"]
    gemini.assert_awaited_once()
    req = gemini.await_args.args[0]
    assert "authorization" not in req.headers
    body = json.loads(req.content)
    assert body["contents"] == [
        {
            "parts": [
                {"inline_data": {"mime_type": sample["mimeType"], "data": sample["bytesBase64"]}}
            ]
        }
    ]
    assert body["generationConfig"]["responseSchema"]["required"] == list(EMPTY)


@pytest.mark.parametrize(
    ("file", "mime", "raw", "status", "expected"),
    [
        (
            "one.png",
            "image/png",
            {
                "amountVnd": 42000,
                "isExpense": True,
                "date": "21/11/2026",
                "merchant": "PUMI TEST SHOP",
            },
            200,
            {
                "amountVnd": 42000,
                "isExpense": True,
                "date": "2026-11-21",
                "merchant": "PUMI TEST SHOP",
            },
        ),
        (
            "multiple.png",
            "image/png",
            {"multipleReceipts": True},
            422,
            {"code": "MULTIPLE_RECEIPTS"},
        ),
        ("blurred.jpg", "image/jpeg", {"unreadable": True}, 422, {"code": "UNREADABLE_RECEIPT"}),
    ],
)
def test_synthetic_images(client, gemini, file, mime, raw, status, expected):
    """Verify client forwards file and mime to gemini and maps raw to expected status and body.

    Returns: None.
    """
    image = (FIXTURES / file).read_bytes()
    gemini.return_value = candidate(raw)
    response = client.post(PATH, headers=headers() | {"Content-Type": mime}, content=image)
    gemini.assert_awaited_once()
    part = json.loads(gemini.await_args.args[0].content)["contents"][0]["parts"][0]["inline_data"]
    assert part["mime_type"] == mime
    assert base64.b64decode(part["data"], validate=True) == image
    assert response.status_code == status
    assert response.json() == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ({"multipleReceipts": True, "unreadable": True}, "MULTIPLE_RECEIPTS"),
        ({"unreadable": True, "amountVnd": 42}, "UNREADABLE_RECEIPT"),
        ({"merchant": "  ", "date": "2025-02-29", "isExpense": False}, "UNREADABLE_RECEIPT"),
        ({}, "UNREADABLE_RECEIPT"),
        ({"amountVnd": "400"}, "INVALID_MODEL_OUTPUT"),
        ({"unreadable": 1}, "INVALID_MODEL_OUTPUT"),
        ({"amountVnd": 0}, {}),
        ({"amountVnd": -1}, {}),
        ({"amountVnd": 10**15 + 1}, {}),
        ({"amountVnd": 10**15, "isExpense": False}, {"amountVnd": 10**15, "isExpense": False}),
        ({"DATE": "29/02/2024", "merchant": " a "}, {"date": "2024-02-29", "merchant": "a"}),
        ({"merchant": "b" * 201, "date": "unknown"}, {"merchant": "b" * 200}),
        ({"date": "2026-12-01T14:00:00Z"}, {"date": "2026-12-01"}),
    ],
)
def test_receipt_rules(client, gemini, raw, expected):
    """Compare raw gemini fields with the expected client result or refusal.

    Returns: None.
    """
    gemini.return_value = candidate(raw)
    response = client.post(PATH, headers=headers() | {"Content-Type": "image/png"}, content=PNG)
    gemini.assert_awaited_once()
    if isinstance(expected, str):
        assert response.status_code == ERRORS[expected]
        assert response.json() == {"code": expected}
    else:
        assert response.status_code == 200
        assert response.json() == EMPTY | expected


@pytest.mark.parametrize(
    ("mime", "image"),
    [
        ("image/png", b""),
        ("image/png", PNG[:7]),
        ("image/jpeg", PNG),
        ("image/png", b"\xff\xd8\xff"),
        ("image/jpeg", b"\xff\xd8"),
        ("image/webp", PNG),
        ("application/json", base64.b64encode(PNG)),
    ],
)
def test_invalid_image(client, gemini, mime, image):
    """Reject a mismatched mime or image before client reaches gemini.

    Returns: None.
    """
    result = client.post(PATH, headers=headers() | {"Content-Type": mime}, content=image)
    assert result.status_code == ERRORS["INVALID_IMAGE"]
    assert result.json() == {"code": "INVALID_IMAGE"}
    gemini.assert_not_awaited()


@pytest.mark.parametrize("length", [None, "1", str(LIMIT + 1)])
def test_stream_limit(client, gemini, length):
    """Stop client reads at the first overflow regardless of length and never call gemini.

    Returns: None.
    """
    metadata = headers() | {"Content-Type": "image/png"}
    if length:
        metadata["Content-Length"] = length
    chunks = [PNG[:3], PNG[3:].ljust(LIMIT - 3, b"x"), b"x"]
    reads = 0

    async def receive():
        """Fail if the handler requests another chunk after overflow.

        Returns: The next ASGI body fragment.
        """
        nonlocal reads
        reads += 1
        return {"type": "http.request", "body": chunks.pop(0), "more_body": True}

    request = Request(
        {
            "type": "http",
            "app": client.app,
            "headers": [(k.lower().encode(), v.encode()) for k, v in metadata.items()],
        },
        receive,
    )
    response = asyncio.run(dispatch(request, Operation.RECEIPT))
    assert response.status_code == ERRORS["IMAGE_TOO_LARGE"]
    assert json.loads(response.body) == {"code": "IMAGE_TOO_LARGE"}
    assert reads == (0 if length == str(LIMIT + 1) else 3)
    gemini.assert_not_awaited()


def test_exact_limit(client, gemini):
    """Allow client to send the inclusive v1 byte limit to gemini.

    Returns: None.
    """
    gemini.return_value = candidate({"amountVnd": 1})
    result = client.post(
        PATH, headers=headers() | {"Content-Type": "image/png"}, content=PNG.ljust(LIMIT, b"x")
    )
    assert result.status_code == 200
    assert result.json() == EMPTY | {"amountVnd": 1}
    gemini.assert_awaited_once()
    req = gemini.await_args.args[0]
    assert int(req.headers["content-length"]) == len(req.content)
    assert req.headers["content-type"] == "application/json"
    assert "transfer-encoding" not in req.headers
    encoded = json.loads(req.content)["contents"][0]["parts"][0]["inline_data"]["data"]
    assert base64.b64decode(encoded, validate=True) == PNG.ljust(LIMIT, b"x")


@pytest.mark.parametrize("extra", [-1, 0, 1, 2])
def test_stream_boundaries(extra):
    """Verify the byte count and padding for extra bytes around a full chunk.

    Returns: None.
    """
    from pumi.prompts import receipt_stream
    from pumi.schemas import ReceiptRequest

    image = bytearray(PNG.ljust(3 * 32768 + extra, b"x"))
    length, stream = receipt_stream(ReceiptRequest("image/png", image))

    async def consume():
        """Record the outgoing request chunks.

        Returns: The list of encoded fragments.
        """
        return [chunk async for chunk in stream]

    chunks = asyncio.run(consume())
    assert max(map(len, chunks)) <= 128 * 1024
    assert sum(map(len, chunks)) == length
    body = json.loads(b"".join(chunks))
    encoded = body["contents"][0]["parts"][0]["inline_data"]["data"]
    assert base64.b64decode(encoded, validate=True) == image
