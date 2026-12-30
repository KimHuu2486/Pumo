"""Authenticate internal calls and validate transport metadata before processing input."""

import asyncio
import re
from secrets import compare_digest
from time import time_ns

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from langsmith import tracing_context
from pydantic import ValidationError
from starlette.requests import ClientDisconnect

from pumi.graphs.recognition import Operation
from pumi.providers.gemini import ProviderBusy, ProviderError
from pumi.schemas import InterpretRequest, NarrateRequest, ReceiptRequest, StepRequest, TextRequest
from pumi.settings import Settings

router = APIRouter(prefix="/internal/v1")
TRACE = re.compile(r"00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}")
OPERATION_ID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
MAX_RUNTIME_MS = 5000
JSON_SCHEMAS = {
    Operation.INTERPRET: InterpretRequest,
    Operation.TEXT: TextRequest,
    Operation.NARRATE: NarrateRequest,
    Operation.STEP: StepRequest,
}
MAX_IMAGE_BYTES = 5 * 1024 * 1024
SIGNATURES = {"image/png": b"\x89PNG\r\n\x1a\n", "image/jpeg": b"\xff\xd8\xff"}
ERROR_RESPONSES: dict[str, tuple[str, int]] = {
    "INVALID_REQUEST": ("INVALID_REQUEST", 400),
    "IMAGE_TOO_LARGE": ("IMAGE_TOO_LARGE", 413),
    "INVALID_IMAGE": ("INVALID_IMAGE", 415),
    "MULTIPLE_RECEIPTS": ("MULTIPLE_RECEIPTS", 422),
    "UNREADABLE_RECEIPT": ("UNREADABLE_RECEIPT", 422),
    "DEADLINE_EXCEEDED": ("DEADLINE_EXCEEDED", 504),
    "INVALID_MODEL_OUTPUT": ("INVALID_MODEL_OUTPUT", 502),
    "MODEL_UNAVAILABLE": ("MODEL_UNAVAILABLE", 502),
}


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


async def read_receipt(request: Request, mime: str) -> ReceiptRequest | str:
    """Bound the request stream and match the declared mime to the .NET signature.

    Returns: A verified image or a v1 input error code.
    """
    signature = SIGNATURES.get(mime)
    if not signature:
        return "INVALID_IMAGE"
    if "content-length" in request.headers:
        length = single_header(request, "content-length")
        if not re.fullmatch(r"[0-9]{1,19}", length):
            return "INVALID_REQUEST"
        if int(length) > MAX_IMAGE_BYTES:
            return "IMAGE_TOO_LARGE"
    image = bytearray()
    async for chunk in request.stream():
        if len(image) + len(chunk) > MAX_IMAGE_BYTES:
            return "IMAGE_TOO_LARGE"
        image.extend(chunk)
    if not image.startswith(signature):
        return "INVALID_IMAGE"
    return ReceiptRequest(mime=mime, image=image)


async def run_recognition(request: Request, operation: Operation, deadline: int) -> dict:
    """Validate request for operation and cancel recognition on disconnect or deadline.

    Returns: The result of one invocation or a v1 input error.
    """
    mime = single_header(request, "content-type").split(";")[0].strip().lower()
    if operation == Operation.RECEIPT:
        payload = await read_receipt(request, mime)
        if isinstance(payload, str):
            return {"error": payload}
    else:
        if mime != "application/json":
            return {"error": "INVALID_REQUEST"}
        try:
            payload = JSON_SCHEMAS[operation].model_validate_json(await request.body())
        except ValidationError:
            return {"error": "INVALID_REQUEST"}

    state = {"operation": operation, "deadline_ms": deadline}
    # The body has been consumed. The next ASGI receive waits for client disconnect.
    work = asyncio.create_task(request.app.state.graph.ainvoke(state, context=payload))
    disconnected = asyncio.create_task(request.receive())
    try:
        await asyncio.wait([work, disconnected], return_when=asyncio.FIRST_COMPLETED)
        if not work.done():
            return {"error": "DEADLINE_EXCEEDED"}
        return work.result()
    finally:
        work.cancel()
        disconnected.cancel()
        await asyncio.gather(work, disconnected, return_exceptions=True)


async def dispatch(request: Request, operation: Operation) -> JSONResponse:
    """Authorize request and execute operation within the smaller of both time budgets.

    Returns: The normalized port response or a v1 error envelope.
    """
    settings = request.app.state.settings
    if not authorized(request, settings):
        return JSONResponse({"code": "UNAUTHORIZED"}, 401, headers={"WWW-Authenticate": "Bearer"})
    deadline = read_deadline(request)
    if deadline is None:
        return JSONResponse({"code": "INVALID_REQUEST"}, 400)
    now = time_ns() // 1_000_000
    limit = (
        settings.receipt_timeout_ms
        if operation == Operation.RECEIPT
        else settings.step_timeout_ms
        if operation == Operation.STEP
        else MAX_RUNTIME_MS
    )
    remaining = min(deadline - now, limit)
    if remaining <= 0:
        return JSONResponse({"code": "DEADLINE_EXCEEDED"}, 504)
    if not settings.configured:
        return JSONResponse({"code": "MODEL_UNAVAILABLE"}, 502)

    try:
        with tracing_context(enabled=False):
            async with asyncio.timeout(remaining / 1000):
                result = await run_recognition(request, operation, now + remaining)
    except (TimeoutError, ClientDisconnect):
        return JSONResponse({"code": "DEADLINE_EXCEEDED"}, 504)
    except ProviderBusy as busy:
        retry_after = max(1, int(busy.seconds))
        return JSONResponse(
            {"code": "MODEL_UNAVAILABLE"},
            502,
            headers={"Retry-After": str(retry_after)},
        )
    except ProviderError as error:
        result = {"error": error.code}
    if "result" in result:
        return JSONResponse(result["result"].model_dump(mode="json"))
    safe_code, status = ERROR_RESPONSES.get(
        result["error"], ("MODEL_UNAVAILABLE", 502)
    )
    return JSONResponse({"code": safe_code}, status)


@router.post("/interpret")
async def interpret(request: Request) -> JSONResponse:
    """Dispatch a Vietnamese assistant request.

    Returns: The interpretation branch response.
    """
    return await dispatch(request, Operation.INTERPRET)


@router.post("/narrate")
async def narrate(request: Request) -> JSONResponse:
    """Dispatch a request holding a masked answer to rephrase.

    Returns: The narration branch response.
    """
    return await dispatch(request, Operation.NARRATE)


@router.post("/agent/step")
async def agent_step(request: Request) -> JSONResponse:
    """Dispatch a request for one stateless agent step.

    Returns: The agent step branch response.
    """
    return await dispatch(request, Operation.STEP)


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
