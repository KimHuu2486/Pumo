"""Shared v1 fixtures and a closed outbound HTTP transport for the agent test suite."""

import json
from pathlib import Path
from time import time_ns
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from pumi.main import create_app

CONTRACT = Path(__file__).resolve().parents[3] / "contracts/pumi-agent/v1"
SPEC = json.loads((CONTRACT / "openapi.json").read_text(encoding="utf-8"))
CASES = json.loads((CONTRACT / "fixtures.json").read_text(encoding="utf-8"))
PATHS = list(SPEC["paths"])
TOKEN = "local-test-token"


@pytest.fixture(autouse=True)
def gemini(monkeypatch):
    """Use monkeypatch to configure a local model double even for error-path tests.

    Returns: A transport spy defaulting to service unavailability.
    """
    monkeypatch.setenv("PUMI_SERVICE_TOKEN", TOKEN)
    monkeypatch.setenv("PUMI_GEMINI_KEY", "local-test-key")
    monkeypatch.setenv("PUMI_GEMINI_MODEL", "local-test-model")
    send = AsyncMock(return_value=httpx.Response(503))

    async def transport(self, request):
        """Consume request streams like the HTTP transport before inspecting their contents.

        Returns: The configured test response.
        """
        await request.aread()
        return await send(request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", transport)
    return send


@pytest.fixture
def client():
    """Open the API with startup and shutdown enabled.

    Returns: A test client bound to one application.
    """
    with TestClient(create_app()) as http:
        yield http


def headers():
    """Build valid service headers without a user ID or session.

    Returns: New headers with a fresh operation ID and deadline.
    """
    return {
        "Authorization": f"Bearer {TOKEN}",
        "traceparent": f"00-{uuid4().hex}-{uuid4().hex[:16]}-01",
        "X-Pumi-Operation-Id": str(uuid4()),
        "X-Pumi-Deadline-Ms": str(time_ns() // 1_000_000 + 5000),
    }


def candidate(raw):
    """Wrap raw model data in a Gemini response with a trailing thought.

    Returns: A synthetic HTTP response.
    """
    parts = [{"text": "ignored"}, {"text": json.dumps(raw)}, {"thought": True, "text": "hidden"}]
    return httpx.Response(200, json={"candidates": [{"content": {"parts": parts}}]})
