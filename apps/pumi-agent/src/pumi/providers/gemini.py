"""Single-attempt Gemini adapter. Never forward service tokens or provider error bodies."""

import json
from urllib.parse import quote

import httpx

from pumi.prompts import interpretation_body, text_body
from pumi.schemas import InterpretRequest, InterpretResult, RawTransaction, TextRequest, TextResult
from pumi.settings import Settings


class ProviderError(Exception):
    """A sanitized v1 technical failure suitable for transport."""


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

    async def generate[T: TextResult](self, body: dict, schema: type[T]) -> T:
        """Send body once and validate the resulting model fields against schema.

        Returns: The normalized provider response or a sanitized exception.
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
        result = await self.generate(text_body(payload), RawTransaction)
        return TextResult(amountVnd=result.amountVnd, isExpense=result.isExpense)
