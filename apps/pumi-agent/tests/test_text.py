"""Compare v1 text endpoints with the .NET fixtures through a fake Gemini HTTP boundary."""

import asyncio
import json
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from conftest import CASES, SPEC, TOKEN, headers
from starlette.requests import Request

from pumi.api.internal import dispatch
from pumi.graphs.recognition import Operation

CHAT = "/internal/v1/interpret"
TEXT = "/internal/v1/recognize/text"
SAMPLE = CASES["success"][0]["request"]


def test_minimal_context(client, gemini):
    """Ensure client sends gemini only names mentioned in the message.

    Returns: None.
    """
    gemini.return_value = candidate({"intent": " BALANCE "})
    payload = SAMPLE | {
        "text": "Ví tiền   MẶT còn bao nhiêu?",
        "sourceWalletNames": ["Tiền mặt", "Riêng tư", "Tiền mặt"],
        "goalNames": ["Đà Lạt"],
        "purposeWalletNames": ["Ăn uống"],
    }
    result = client.post(CHAT, json=payload, headers=headers())
    assert result.json()["intent"] == "balance"
    request = gemini.await_args.args[0]
    context = json.loads(json.loads(request.content)["contents"][0]["parts"][0]["text"])
    assert context == {
        "today": payload["today"],
        "userText": payload["text"],
        "sourceWallets": ["Tiền mặt"],
    }


def test_disconnect_stops_provider(client, gemini):
    """Disconnect the client after gemini starts and check cancellation reaches the transport.

    Returns: None.
    """
    started = asyncio.Event()
    stopped = asyncio.Event()

    async def pending(request):
        """Hold the outgoing request until cancelled.

        Returns: No model response.
        """
        started.set()
        try:
            await asyncio.sleep(3)
        finally:
            stopped.set()

    sent = False

    async def receive():
        """Simulate an ASGI disconnect after sending the user message.

        Returns: The next ASGI event.
        """
        nonlocal sent
        if not sent:
            sent = True
            return {"type": "http.request", "body": json.dumps(SAMPLE).encode()}
        await started.wait()
        return {"type": "http.disconnect"}

    gemini.side_effect = pending
    metadata = headers() | {"Content-Type": "application/json"}
    request = Request(
        {
            "type": "http",
            "app": client.app,
            "headers": [(k.lower().encode(), v.encode()) for k, v in metadata.items()],
        },
        receive,
    )
    result = asyncio.run(dispatch(request, Operation.INTERPRET))
    assert result.status_code == 504
    assert stopped.is_set()
    gemini.assert_awaited_once()


def test_parallel_requests_keep_separate_context(client, gemini):
    """Overlap two client requests and return gemini replies in reverse order.

    Returns: None.
    """
    both_started = asyncio.Event()

    async def reply(request):
        """Echo only the amount associated with this request.

        Returns: A synthetic model response after both operations arrive.
        """
        text = json.loads(request.content)["contents"][0]["parts"][0]["text"]
        if text == "Chi 10k":
            await asyncio.wait_for(both_started.wait(), timeout=2)
            return candidate({"amountVnd": 10000, "isExpense": True})
        both_started.set()
        return candidate({"amountVnd": 20000, "isExpense": False})

    gemini.side_effect = reply
    with ThreadPoolExecutor(max_workers=2) as pool:
        expense, income = [
            pool.submit(client.post, TEXT, json={"text": text}, headers=headers())
            for text in ("Chi 10k", "Thu 20k")
        ]
    assert expense.result().json() == {"amountVnd": 10000, "isExpense": True}
    assert income.result().json() == {"amountVnd": 20000, "isExpense": False}
    assert gemini.await_count == 2


def candidate(raw):
    """Wrap raw model data in a Gemini response with a trailing thought.

    Returns: A synthetic HTTP response.
    """
    parts = [{"text": "ignored"}, {"text": json.dumps(raw)}, {"thought": True, "text": "hidden"}]
    return httpx.Response(200, json={"candidates": [{"content": {"parts": parts}}]})


@pytest.mark.parametrize(
    "case", [c for c in CASES["success"] if c["operation"] != "recognizeReceipt"]
)
def test_parity(client, gemini, case):
    """Use client and gemini transport to compare each case to its v1 DTO.

    Returns: None.
    """
    path = CHAT if case["operation"] == "interpret" else TEXT
    payload = case["request"]
    raw = case["response"].copy()
    if path == TEXT:
        raw.update(date="2026-12-21", merchant="Mẫu")
    gemini.return_value = candidate(raw)
    response = client.post(path, json=payload, headers=headers())
    assert response.status_code == 200
    assert response.json() == case["response"]
    gemini.assert_awaited_once()
    request = gemini.await_args.args[0]
    assert request.method == "POST"
    assert (
        str(request.url)
        == "https://generativelanguage.googleapis.com/v1beta/models/local-test-model:generateContent"
    )
    assert request.headers["x-goog-api-key"] == "local-test-key"
    assert "authorization" not in request.headers
    assert TOKEN not in request.content.decode()
    body = json.loads(request.content)
    config = body["generationConfig"]
    assert config["responseMimeType"] == "application/json"
    assert config["temperature"] == 0 and config["maxOutputTokens"] == 1024
    part = body["contents"][0]["parts"][0]["text"]
    if path == TEXT:
        assert part == payload["text"]
        assert config["responseSchema"]["required"] == [
            "amountVnd",
            "isExpense",
            "date",
            "merchant",
        ]
    else:
        expected = {"today": payload["today"], "userText": payload["text"]}
        for source, key in [
            ("sourceWalletNames", "sourceWallets"),
            ("purposeWalletNames", "purposeWallets"),
            ("goalNames", "goals"),
        ]:
            if payload[source]:
                expected[key] = payload[source]
        assert json.loads(part) == expected
        assert set(config["responseSchema"]["properties"]) == set(case["response"])
        assert config["responseSchema"]["required"] == ["intent"]


@pytest.mark.parametrize(
    "bad",
    [
        {"text": " "},
        {"text": "x\0x"},
        {"text": "😀" * 251},
        {"text": 1},
        {"text": "x" * 501},
        {"userId": "owner"},
        {"today": "2025-02-29"},
        {"today": "20251201"},
        {"sourceWalletNames": [""]},
        {"goalNames": None},
        {"amountVnd": 999},
    ],
)
def test_reject_invalid(client, gemini, bad):
    """Check client rejects bad input without using gemini.

    Returns: None.
    """
    response = client.post(CHAT, json=SAMPLE | bad, headers=headers())
    assert response.status_code == 400
    assert response.json() == {"code": "INVALID_REQUEST"}
    gemini.assert_not_awaited()


@pytest.mark.parametrize("path", [CHAT, TEXT])
def test_wrong_format(client, gemini, path):
    """Validate path and media type through client before invoking gemini.

    Returns: None.
    """
    for media, data in [("text/plain", b'{"text":"a"}'), ("application/json", b"{")]:
        response = client.post(path, headers=headers() | {"Content-Type": media}, content=data)
        assert response.status_code == 400
    gemini.assert_not_awaited()


@pytest.mark.parametrize(
    "raw",
    [
        {},
        {"intent": "  "},
        {"intent": "transaction", "amountVnd": "50000"},
        {"intent": "balance", "isExpense": 1},
        {"intent": "transaction", "amountVnd": True},
        {"intent": "transaction", "amountVnd": 1.5},
        {"intent": "balance", "note": {}},
    ],
)
def test_bad_model_fields(client, gemini, raw):
    """Check client maps malformed raw gemini fields to technical errors.

    Returns: None.
    """
    gemini.return_value = candidate(raw)
    response = client.post(CHAT, json=SAMPLE, headers=headers())
    assert response.status_code == 502
    assert response.json() == {"code": "INVALID_MODEL_OUTPUT"}
    gemini.assert_awaited_once()


@pytest.mark.parametrize(
    "failure,code",
    [
        (httpx.Response(429), "MODEL_UNAVAILABLE"),
        (httpx.Response(503), "MODEL_UNAVAILABLE"),
        (httpx.ConnectError("offline"), "MODEL_UNAVAILABLE"),
        (httpx.ReadTimeout("late"), "DEADLINE_EXCEEDED"),
        (httpx.Response(200, content=b"{"), "INVALID_MODEL_OUTPUT"),
        (httpx.Response(200, json={"candidates": []}), "INVALID_MODEL_OUTPUT"),
        (
            httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"thought": True, "text": "{}"}]}}]},
            ),
            "INVALID_MODEL_OUTPUT",
        ),
        (
            httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "{"}]}}]}),
            "INVALID_MODEL_OUTPUT",
        ),
    ],
)
def test_one_attempt(client, gemini, failure, code):
    """Check client maps each gemini failure to code with no retry.

    Returns: None.
    """
    gemini.side_effect = [failure]
    response = client.post(TEXT, json={"text": "Chi 50k"}, headers=headers())
    assert response.status_code == (504 if code == "DEADLINE_EXCEEDED" else 502)
    assert response.json() == {"code": code}
    gemini.assert_awaited_once()


def test_normalize(client, gemini):
    """Check date formats, caps and unknown intent handling with client and gemini.

    Returns: None.
    """
    gemini.return_value = candidate(
        {
            "intent": " not-supported ",
            "amountVnd": 10**15 + 1,
            "isExpense": False,
            "occurredDate": " 21/12/2026 ",
            "firstFrom": "01-12-2026",
            "firstTo": "2026-12-20T13:00:00",
            "secondFrom": "2026-02-29",
            "secondTo": "2026-12-31",
            "note": " 😀" * 80,
            "sourceWalletHint": "x" * 130,
            "purposeOrGoalHint": " ",
            "clarifyReason": "a" * 350,
            "message": "untrusted",
        }
    )
    response = client.post(CHAT, json=SAMPLE, headers=headers())
    assert response.status_code == 200
    result = response.json()
    assert result["intent"] == "clarify"
    assert result["amountVnd"] is None and result["isExpense"] is False
    assert result["occurredDate"] == "2026-12-21"
    assert result["firstFrom"] == "2026-12-01" and result["firstTo"] == "2026-12-20"
    assert result["secondFrom"] is None and result["secondTo"] == "2026-12-31"
    assert len(result["note"].encode("utf-16-le")) <= 400
    assert result["sourceWalletHint"] == "x" * 120 and result["purposeOrGoalHint"] is None
    assert result["clarifyReason"] == "a" * 300
    assert "message" not in result
    assert set(result) == set(SPEC["components"]["schemas"]["InterpretResult"]["properties"])


@pytest.mark.parametrize(
    "amount,expected", [(0, None), (-5, None), (1, 1), (10**15, 10**15), (10**15 + 1, None)]
)
def test_boundaries(client, gemini, amount, expected):
    """Assert client maps gemini amount to expected integer or null.

    Returns: None.
    """
    gemini.return_value = candidate({"amountVnd": amount})
    response = client.post(TEXT, json={"text": "😀" * 250}, headers=headers())
    assert response.json() == {"amountVnd": expected, "isExpense": None}
