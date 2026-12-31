"""Single-attempt Gemini adapter. Never forward service tokens or provider error bodies."""

import asyncio
import json
import math
import re
from time import monotonic
from urllib.parse import quote

import httpx
from pydantic import BaseModel

from pumi.prompts import (
    interpretation_body,
    narration_body,
    receipt_stream,
    step_body,
    transaction_body,
)
from pumi.receipts import optimize_receipt
from pumi.schemas import (
    InterpretRequest,
    InterpretResult,
    NarrateRequest,
    NarrateResult,
    RawTransaction,
    ReceiptRequest,
    ReceiptResult,
    StepRequest,
    StepResult,
    TextRequest,
    TextResult,
    ToolCall,
    cap,
    normalize_date,
)
from pumi.settings import Settings

MAX_CALLS = 16
MAX_ANSWER = 4000


class ProviderError(Exception):
    """A sanitized v1 recognition error suitable for transport."""

    def __init__(self, code: str):
        """Store the fixed v1 error code separately from exception formatting.

        Returns: None.
        """
        super().__init__(code)
        self.code = code


class ProviderBusy(ProviderError):
    """Tell the caller when to retry without exposing the provider response."""

    def __init__(self, seconds: int):
        """Keep the existing v1 code and a separate retry hint in seconds.

        Returns: None.
        """
        super().__init__("MODEL_UNAVAILABLE")
        self.seconds = seconds


def retry_seconds(response: httpx.Response) -> int:
    """Read only numeric Retry-After or Google RetryInfo from a 429 response.

    Returns: A bounded delay, defaulting to five seconds for missing or bad hints.
    """
    header = response.headers.get("retry-after", "")
    if re.fullmatch(r"[0-9]{1,9}", header):
        return min(60, max(1, int(header)))
    try:
        details = response.json()["error"]["details"]
    except (ValueError, KeyError, TypeError, RecursionError):
        return 5
    if isinstance(details, list):
        for item in details:
            if not isinstance(item, dict) or item.get("@type") != (
                "type.googleapis.com/google.rpc.RetryInfo"
            ):
                continue
            delay = item.get("retryDelay")
            if isinstance(delay, str) and re.fullmatch(r"[0-9]{1,9}(?:[.][0-9]{1,9})?s", delay):
                return min(60, max(1, math.ceil(float(delay[:-1]))))
    return 5


def visible_parts(response: httpx.Response) -> list[dict]:
    """Read the parts of the first candidate of response, leaving out thoughts.

    Returns: Text and function call parts in order.
    """
    parts = json.loads(response.content)["candidates"][0]["content"]["parts"]
    if not isinstance(parts, list):
        raise ValueError("Missing parts")
    return [p for p in parts if isinstance(p, dict) and p.get("thought") is not True]


def candidate(response: httpx.Response) -> dict:
    """Read the final visible text part from the first candidate of response.

    Returns: The model's parsed JSON object.
    """
    for part in reversed(visible_parts(response)):
        if "text" in part:
            raw = json.loads(part["text"])
            if not isinstance(raw, dict):
                raise ValueError("Invalid model object")
            return raw
    raise ValueError("Missing visible result")


class Gemini:
    """Reuse one transport across calls without storing per-request content."""

    def __init__(self, client: httpx.AsyncClient, settings: Settings):
        """Bind client to the fixed Google host and settings for this process.

        Returns: None.
        """
        self.client = client
        self._blocked_until = 0.0
        model = quote(settings.gemini_model, safe="")
        self.url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        )
        self.key = settings.gemini_key
        self.receipt_slots = (
            asyncio.Semaphore(settings.receipt_concurrency)
            if settings.receipt_concurrency
            else None
        )
        self.optimize_receipts = settings.optimize_receipts
        self.receipt_timeout = settings.receipt_timeout_ms / 1000
        self.step_timeout = settings.step_timeout_ms / 1000

    def _check_capacity(self) -> None:
        """Reject new and queued work while this model is rate limited.

        Returns: None when the provider can be called.
        """
        remaining = self._blocked_until - monotonic()
        if remaining > 0:
            raise ProviderBusy(math.ceil(remaining))

    async def send(self, body: dict | ReceiptRequest) -> httpx.Response:
        """Send body once without forwarding service credentials.

        Returns: A successful provider response or a sanitized exception.
        """
        self._check_capacity()
        try:
            headers = {"x-goog-api-key": self.key.get_secret_value()}
            if isinstance(body, ReceiptRequest):
                length, stream = receipt_stream(body)
                headers.update({"Content-Type": "application/json", "Content-Length": str(length)})
                response = await self.client.post(
                    self.url, headers=headers, content=stream, timeout=self.receipt_timeout
                )
            else:
                response = await self.client.post(
                    self.url, headers=headers, json=body, timeout=self.step_timeout
                )
        except httpx.TimeoutException:
            raise ProviderError("DEADLINE_EXCEEDED") from None
        except (httpx.HTTPError, UnicodeError):
            raise ProviderError("MODEL_UNAVAILABLE") from None

        if response.status_code == 429:
            # Concurrent responses may extend the window, never shorten it.
            self._blocked_until = max(self._blocked_until, monotonic() + retry_seconds(response))
            self._check_capacity()
        if not response.is_success:
            raise ProviderError("MODEL_UNAVAILABLE")
        return response

    async def generate[T: BaseModel](self, body: dict | ReceiptRequest, schema: type[T]) -> T:
        """Send body once and validate the resulting model fields against schema.

        Returns: The normalized provider response or a sanitized exception.
        """
        response = await self.send(body)
        try:
            raw = candidate(response)
            # System.Text.Json web defaults match provider field names case-insensitively.
            names = {key.lower(): key for key in schema.model_fields}
            return schema.model_validate(
                {names[k.lower()]: v for k, v in raw.items() if k.lower() in names}
            )
        except (ValueError, KeyError, IndexError, TypeError, RecursionError):
            raise ProviderError("INVALID_MODEL_OUTPUT") from None

    async def interpret(self, payload: InterpretRequest) -> InterpretResult:
        """Classify the validated chat payload.

        Returns: All twelve fields of the assistant intent.
        """
        return await self.generate(interpretation_body(payload), InterpretResult)

    async def narrate(self, payload: NarrateRequest) -> NarrateResult:
        """Rephrase the masked payload once and verify it kept every placeholder.

        Returns: A narration safe to unmask, or a sanitized exception.
        """
        result = await self.generate(narration_body(payload), NarrateResult)
        try:
            return result.check(payload)
        except ValueError:
            raise ProviderError("INVALID_MODEL_OUTPUT") from None

    async def step(self, payload: StepRequest) -> StepResult:
        """Run one function-calling request for payload. The backend validates and runs the calls.

        Returns: Requested calls, or the final text when the model asked for none.
        """
        response = await self.send(step_body(payload))
        used = sum(len(message.calls or []) for message in payload.messages)
        try:
            parts = visible_parts(response)
            calls = []
            for part in parts:
                if "functionCall" in part:
                    call = part["functionCall"]
                    calls.append(
                        ToolCall(
                            id=f"c{used + len(calls) + 1}",
                            name=call["name"],
                            arguments=call.get("args") or {},
                            signature=part.get("thoughtSignature"),
                        )
                    )
            text = "".join(part["text"] for part in parts if "text" in part).strip()
            if len(calls) > MAX_CALLS or (calls and not payload.tools) or not (calls or text):
                raise ValueError("Invalid step")
            return StepResult(toolCalls=calls, text=None if calls else cap(text, MAX_ANSWER))
        except (ValueError, KeyError, IndexError, TypeError, AttributeError, RecursionError):
            raise ProviderError("INVALID_MODEL_OUTPUT") from None

    async def recognize_text(self, payload: TextRequest) -> TextResult:
        """Extract a single transaction from payload.

        Returns: Only amount and direction for the text draft port.
        """
        result = await self.generate(transaction_body(payload), RawTransaction)
        return TextResult(amountVnd=result.amountVnd, isExpense=result.isExpense)

    async def recognize_receipt(self, payload: ReceiptRequest) -> ReceiptResult:
        """Apply GeminiRecognizer refusal precedence to a verified image payload.

        Returns: A partial or complete receipt for the draft workflow.
        """
        self._check_capacity()
        if self.optimize_receipts:
            payload = await optimize_receipt(payload)
        if self.receipt_slots is None:
            raw = await self.generate(payload, RawTransaction)
        else:
            # Queue inside the existing absolute deadline, without retrying provider errors.
            async with self.receipt_slots:
                raw = await self.generate(payload, RawTransaction)
        if raw.multipleReceipts:
            raise ProviderError("MULTIPLE_RECEIPTS")
        day = normalize_date(raw.date)
        merchant = cap(raw.merchant, 200)
        # Out-of-range numbers still indicate a receipt. TextResult clears them below.
        if raw.unreadable or (raw.amountVnd is None and day is None and merchant is None):
            raise ProviderError("UNREADABLE_RECEIPT")
        return ReceiptResult(
            amountVnd=raw.amountVnd, isExpense=raw.isExpense, date=day, merchant=merchant
        )
