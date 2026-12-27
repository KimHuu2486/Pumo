"""Single-attempt Gemini adapter. Never forward service tokens or provider error bodies."""

import json
from urllib.parse import quote

import httpx
from pydantic import BaseModel

from pumi.prompts import interpretation_body, narration_body, step_body, transaction_body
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
        model = quote(settings.gemini_model, safe="")
        self.url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        )
        self.key = settings.gemini_key

    async def send(self, body: dict) -> httpx.Response:
        """Send body once without forwarding service credentials.

        Returns: A successful provider response or a sanitized exception.
        """
        try:
            response = await self.client.post(
                self.url, headers={"x-goog-api-key": self.key.get_secret_value()}, json=body
            )
        except httpx.TimeoutException:
            raise ProviderError("DEADLINE_EXCEEDED") from None
        except (httpx.HTTPError, UnicodeError):
            raise ProviderError("MODEL_UNAVAILABLE") from None

        if not response.is_success:
            raise ProviderError("MODEL_UNAVAILABLE")
        return response

    async def generate[T: BaseModel](self, body: dict, schema: type[T]) -> T:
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
        raw = await self.generate(transaction_body(payload), RawTransaction)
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
