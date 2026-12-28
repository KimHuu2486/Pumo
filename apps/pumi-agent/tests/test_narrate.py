"""Check that narration keeps every placeholder and never receives or adds a figure."""

import json

import httpx
import pytest
from conftest import CASES, candidate, headers

PATH = "/internal/v1/narrate"
CASE = next(c for c in CASES["success"] if c["operation"] == "narrate")
SAMPLE = CASE["request"]
GOOD = CASE["response"]["text"]


def test_success(client, gemini):
    """Replay the shared example through client and inspect the request sent to gemini.

    Returns: None.
    """
    gemini.return_value = candidate({"text": f" {GOOD} "})
    response = client.post(PATH, json=SAMPLE, headers=headers())
    assert response.status_code == 200
    assert response.json() == CASE["response"]
    gemini.assert_awaited_once()
    body = json.loads(gemini.await_args.args[0].content)
    assert json.loads(body["contents"][0]["parts"][0]["text"]) == SAMPLE
    assert body["generationConfig"]["responseSchema"] == {
        "type": "OBJECT",
        "properties": {"text": {"type": "STRING", "nullable": False}},
        "required": ["text"],
    }


@pytest.mark.parametrize(
    "text",
    [
        "",
        GOOD.replace("[[3]]", "nhiều"),
        GOOD.replace("[[3]]", "[[4]]"),
        GOOD.replace("[[1]]", "[[x]]").replace("[[2]]", "[[1]]").replace("[[x]]", "[[2]]"),
        GOOD + " [[5]]",
        GOOD + " Còn 4 ngày.",
        GOOD + " Còn ４ ngày.",
        GOOD + " [[",
        GOOD.replace("Ăn uống", "ví này"),
        GOOD + "a" * 1200,
        None,
        5,
    ],
)
def test_reject_changed_answer(client, gemini, text):
    """Ensure client never receives a gemini text that lost, moved or added something.

    Returns: None.
    """
    gemini.return_value = candidate({"text": text})
    response = client.post(PATH, json=SAMPLE, headers=headers())
    assert response.status_code == 502
    assert response.json() == {"code": "INVALID_MODEL_OUTPUT"}
    gemini.assert_awaited_once()


@pytest.mark.parametrize(
    "bad",
    [
        {"text": " "},
        {"text": "Còn 200.000 đồng"},
        {"text": "x\0"},
        {"text": "a" * 2001},
        {"names": ["Quỹ 2027"]},
        {"names": [""]},
        {"kind": "clarify"},
        {"question": "Còn bao nhiêu?"},
    ],
)
def test_reject_unmasked_input(client, gemini, bad):
    """Check client cannot send bad input, such as a visible figure or an extra field, to gemini.

    Returns: None.
    """
    response = client.post(PATH, json=SAMPLE | bad, headers=headers())
    assert response.status_code == 400
    assert response.json() == {"code": "INVALID_REQUEST"}
    gemini.assert_not_awaited()


@pytest.mark.parametrize(
    "failure,status,code",
    [
        (httpx.Response(429), 502, "MODEL_UNAVAILABLE"),
        (httpx.ReadTimeout("late"), 504, "DEADLINE_EXCEEDED"),
    ],
)
def test_provider_failure(client, gemini, failure, status, code):
    """Map a gemini failure to status and code for client without a retry.

    Returns: None.
    """
    gemini.side_effect = [failure]
    response = client.post(PATH, json=SAMPLE, headers=headers())
    assert response.status_code == status
    assert response.json() == {"code": code}
    gemini.assert_awaited_once()
