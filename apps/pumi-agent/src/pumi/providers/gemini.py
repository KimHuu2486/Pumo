"""Single-attempt Gemini adapter. Never forward service tokens or provider error bodies."""

import asyncio
import json
from urllib.parse import quote

import httpx
from pydantic import BaseModel

from pumi.prompts import interpretation_body, receipt_stream, transaction_body
from pumi.receipts import optimize_receipt
from pumi.schemas import (
    InterpretRequest,
    InterpretResult,
    RawTransaction,
    ReceiptRequest,
    ReceiptResult,
    TextRequest,
    TextResult,
    cap,
    normalize_date,
)
from pumi.settings import Settings


class ProviderError(Exception):
    """A sanitized v1 recognition error suitable for transport."""


def candidate(response: httpx.Response) -> dict:
    """Read the final visible text part from the first candidate of response.

    Returns: The model's parsed JSON object.
    """
    envelope = json.loads(response.content)
    parts = envelope["candidates"][0]["content"]["parts"]
    if not isinstance(parts, list):
        raise ValueError("Missing parts")
    for part in reversed(parts):
        if isinstance(part, dict) and "text" in part and part.get("thought") is not True:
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

    async def generate[T: BaseModel](self, body: dict | ReceiptRequest, schema: type[T]) -> T:
        """Send body once and validate the resulting model fields against schema.

        Returns: The normalized provider response or a sanitized exception.
        """
        try:
            headers = {"x-goog-api-key": self.key.get_secret_value()}
            if isinstance(body, ReceiptRequest):
                length, stream = receipt_stream(body)
                headers.update({"Content-Type": "application/json", "Content-Length": str(length)})
                response = await self.client.post(
                    self.url, headers=headers, content=stream, timeout=self.receipt_timeout
                )
            else:
                response = await self.client.post(self.url, headers=headers, json=body)
        except httpx.TimeoutException:
            raise ProviderError("DEADLINE_EXCEEDED") from None
        except (httpx.HTTPError, UnicodeError):
            raise ProviderError("MODEL_UNAVAILABLE") from None

        if not response.is_success:
            raise ProviderError("MODEL_UNAVAILABLE")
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
