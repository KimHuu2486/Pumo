"""Authenticate internal calls and validate transport metadata before processing input."""

import asyncio
import re
from secrets import compare_digest
from time import time_ns

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from pumi.graphs.recognition import Operation
from pumi.settings import Settings

router = APIRouter(prefix="/internal/v1")
TRACE = re.compile(r"00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}")
OPERATION_ID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
MAX_RUNTIME_MS = 5000


def single_header(request: Request, name: str) -> str:
    """Read header name from request without accepting ambiguous duplicates.

    Returns: The single value, or an empty string if missing or repeated.
    """
    values = request.headers.getlist(name)
    return values[0] if len(values) == 1 else ""


def authorized(request: Request, settings: Settings) -> bool:
    """Compare the request bearer credential with the service token in settings.

    Returns: True only when one nonempty credential matches the configured value.
    """
    scheme, _, token = single_header(request, "authorization").partition(" ")
    expected = settings.service_token.get_secret_value()
    return bool(
        scheme.lower() == "bearer"
        and token
        and token.isascii()
        and expected.isascii()
        and compare_digest(token, expected)
    )


def read_deadline(request: Request) -> int | None:
    """Validate the trace, operation ID and absolute deadline from request.

    Returns: Positive Unix milliseconds or None for invalid v1 headers.
    """
    trace = TRACE.fullmatch(single_header(request, "traceparent"))
    operation_id = single_header(request, "x-pumi-operation-id")
    deadline = single_header(request, "x-pumi-deadline-ms")
    if (
        not trace
        or not int(trace[1], 16)
        or not int(trace[2], 16)
        or not OPERATION_ID.fullmatch(operation_id)
        or not re.fullmatch(r"[1-9][0-9]{0,18}", deadline)
        or int(deadline) >= 2**63
    ):
        return None
    return int(deadline)


async def dispatch(request: Request, operation: Operation) -> JSONResponse:
    """Authorize request and execute operation within the smaller of both time budgets.

    Returns: A v1 error envelope until recognition providers are installed.
    """
    settings = request.app.state.settings
    if not authorized(request, settings):
        return JSONResponse({"code": "UNAUTHORIZED"}, 401, headers={"WWW-Authenticate": "Bearer"})
    deadline = read_deadline(request)
    if deadline is None:
        return JSONResponse({"code": "INVALID_REQUEST"}, 400)
    now = time_ns() // 1_000_000
    remaining = min(deadline - now, MAX_RUNTIME_MS)
    if remaining <= 0:
        return JSONResponse({"code": "DEADLINE_EXCEEDED"}, 504)
    if not settings.configured:
        return JSONResponse({"code": "MODEL_UNAVAILABLE"}, 502)

    try:
        async with asyncio.timeout(remaining / 1000):
            result = await request.app.state.graph.ainvoke(
                {"operation": operation, "deadline_ms": now + remaining}
            )
    except TimeoutError:
        return JSONResponse({"code": "DEADLINE_EXCEEDED"}, 504)
    code = result["error"]
    return JSONResponse({"code": code}, 504 if code == "DEADLINE_EXCEEDED" else 502)


@router.post("/interpret")
async def interpret(request: Request) -> JSONResponse:
    """Dispatch a Vietnamese assistant request.

    Returns: The interpretation branch response.
    """
    return await dispatch(request, Operation.INTERPRET)


@router.post("/recognize/text")
async def recognize_text(request: Request) -> JSONResponse:
    """Dispatch a text draft request.

    Returns: The text branch response.
    """
    return await dispatch(request, Operation.TEXT)


@router.post("/recognize/receipt")
async def recognize_receipt(request: Request) -> JSONResponse:
    """Dispatch a receipt request.

    Returns: The receipt branch response.
    """
    return await dispatch(request, Operation.RECEIPT)
