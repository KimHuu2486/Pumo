"""Exercise Pumi's startup, probes and internal HTTP boundary without external services."""

import asyncio
import base64
import json
import socket
from pathlib import Path
from time import time_ns
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from pumi.main import create_app

CONTRACT = Path(__file__).resolve().parents[3] / "contracts/pumi-agent/v1"
SPEC = json.loads((CONTRACT / "openapi.json").read_text(encoding="utf-8"))
CASES = json.loads((CONTRACT / "fixtures.json").read_text(encoding="utf-8"))
PATHS = list(SPEC["paths"])
TOKEN = "local-test-token"


@pytest.fixture(autouse=True)
def environment(monkeypatch):
    """Supply synthetic configuration via monkeypatch and disallow network calls.

    Returns: None.
    """
    monkeypatch.setenv("PUMI_SERVICE_TOKEN", TOKEN)
    monkeypatch.setenv("PUMI_GEMINI_KEY", "local-test-key")
    monkeypatch.setenv("PUMI_GEMINI_MODEL", "local-test-model")
    monkeypatch.setattr(socket, "create_connection", deny_network)


def deny_network(*args, **kwargs):
    """Reject external connections with any args or kwargs.

    Returns: Never.
    """
    pytest.fail("Unexpected network connection")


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


@pytest.mark.parametrize("variable", ["PUMI_SERVICE_TOKEN", "PUMI_GEMINI_KEY", "PUMI_GEMINI_MODEL"])
@pytest.mark.parametrize("value", [None, "  "])
def test_unconfigured(monkeypatch, variable, value):
    """Use monkeypatch to set variable to value or remove it before startup.

    Returns: None.
    """
    if value is None:
        monkeypatch.delenv(variable)
    else:
        monkeypatch.setenv(variable, value)
    with TestClient(create_app()) as http:
        assert http.get("/health/live").status_code == 200
        ready = http.get("/health/ready")
        assert ready.status_code == 503
        assert ready.json() == {"status": "not_ready"}
        response = http.post(PATHS[0], headers=headers())
        assert response.status_code == (401 if variable == "PUMI_SERVICE_TOKEN" else 502)


def test_probes(client, monkeypatch):
    """Use monkeypatch to ensure client probes never invoke the recognition graph.

    Returns: None.
    """
    invoke = AsyncMock()
    monkeypatch.setattr(client.app.state.graph, "ainvoke", invoke)
    for path in ("/health/live", "/health/ready"):
        response = client.get(path)
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404
    invoke.assert_not_awaited()


@pytest.mark.parametrize("path", PATHS)
@pytest.mark.parametrize("auth", [None, "Bearer", "Basic local-test-token", "Bearer invalid"])
def test_authentication_first(client, path, auth):
    """Post malformed data with auth through client to path before header validation.

    Returns: None.
    """
    response = client.post(path, content=b"{", headers={"Authorization": auth} if auth else {})
    assert response.status_code == 401
    assert response.json() == {"code": "UNAUTHORIZED"}
    assert response.headers["www-authenticate"] == "Bearer"


@pytest.mark.parametrize(
    "name,value",
    [
        ("traceparent", "not-a-trace"),
        ("traceparent", "00-" + "0" * 32 + "-1111111111111111-01"),
        ("X-Pumi-Operation-Id", "abc"),
        ("X-Pumi-Deadline-Ms", "tomorrow"),
        ("X-Pumi-Deadline-Ms", "0"),
        ("X-Pumi-Deadline-Ms", str(2**63)),
    ],
)
def test_bad_metadata(client, name, value):
    """Check client rejects value and missing metadata for the given header name.

    Returns: None.
    """
    metadata = headers()
    metadata[name] = value
    for _ in range(2):
        response = client.post(PATHS[0], headers=metadata)
        assert response.status_code == 400
        assert response.json() == {"code": "INVALID_REQUEST"}
        metadata.pop(name, None)


@pytest.mark.parametrize("path", PATHS)
def test_expired_request(client, path):
    """Check client receives a deadline error for an expired operation on path.

    Returns: None.
    """
    metadata = headers() | {"X-Pumi-Deadline-Ms": "1"}
    response = client.post(path, headers=metadata)
    assert response.status_code == 504
    assert response.json() == {"code": "DEADLINE_EXCEEDED"}


@pytest.mark.parametrize("path", PATHS)
def test_no_synthetic_recognition(client, path, monkeypatch):
    """Use monkeypatch to inspect graph routing when client replays the sample on path.

    Returns: None.
    """
    graph = client.app.state.graph
    invoke = AsyncMock(wraps=graph.ainvoke)
    monkeypatch.setattr(graph, "ainvoke", invoke)
    operation = SPEC["paths"][path]["post"]["operationId"]
    sample = next(case["request"] for case in CASES["success"] if case["operation"] == operation)
    metadata = headers()
    if "bytesBase64" in sample:
        metadata["Content-Type"] = sample["mimeType"]
        response = client.post(
            path, headers=metadata, content=base64.b64decode(sample["bytesBase64"])
        )
    else:
        response = client.post(path, headers=metadata, json=sample)
    assert response.status_code == 502
    assert response.json() == {"code": "MODEL_UNAVAILABLE"}
    invoke.assert_awaited_once()
    state = invoke.await_args.args[0]
    assert state["operation"] == operation
    assert state["deadline_ms"] <= int(metadata["X-Pumi-Deadline-Ms"])
    assert set(state) == {"operation", "deadline_ms"}


def test_duplicate_credentials(client):
    """Verify client cannot present two different bearer tokens.

    Returns: None.
    """
    duplicate = [*headers().items(), ("Authorization", "Bearer another")]
    assert client.post(PATHS[0], headers=duplicate).status_code == 401


def test_timeout_cancels_work(client, monkeypatch):
    """Use monkeypatch to simulate a slow operation even if client sends a distant deadline.

    Returns: None.
    """
    cancelled = False

    async def wait_for_timeout(_state):
        """Wait until the graph call with _state is cancelled.

        Returns: Never when the timeout works.
        """
        nonlocal cancelled
        try:
            await asyncio.sleep(2)
        except asyncio.CancelledError:
            cancelled = True
            raise

    monkeypatch.setattr("pumi.api.internal.MAX_RUNTIME_MS", 50)
    monkeypatch.setattr(client.app.state.graph, "ainvoke", wait_for_timeout)
    response = client.post(PATHS[0], headers=headers())
    assert response.status_code == 504
    assert response.json() == {"code": "DEADLINE_EXCEEDED"}
    assert cancelled
