"""Strict v1 inputs and normalized Gemini outputs for Pumi's recognition ports."""

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MAX_VND = 10**15
INTENTS = {"transaction", "balance", "cashflow", "compare", "budget", "clarify"}
Name = Annotated[str, Field(min_length=1)]


class TextRequest(BaseModel):
    """Only user text may cross the draft recognition boundary."""

    model_config = ConfigDict(extra="forbid", strict=True)
    text: str

    @field_validator("text")
    @classmethod
    def validate_text(cls, value: str) -> str:
        """Apply the .NET UTF-16 limit to value.

        Returns: Nonempty, trimmed user input.
        """
        if not value.strip() or "\0" in value or len(value.encode("utf-16-le")) > 1000:
            raise ValueError("Invalid text")
        return value.strip()


class InterpretRequest(TextRequest):
    """Use the business date and mentioned names supplied by Pumo API."""

    today: str
    sourceWalletNames: list[Name]
    purposeWalletNames: list[Name]
    goalNames: list[Name]

    @field_validator("today")
    @classmethod
    def validate_date(cls, value: str) -> str:
        """Verify value is an exact ISO calendar date.

        Returns: The original business date.
        """
        if date.fromisoformat(value).isoformat() != value:
            raise ValueError("Invalid business date")
        return value


def cap(value: str | None, units: int) -> str | None:
    """Trim value and cap it at units UTF-16 code units without splitting an emoji.

    Returns: Safe text or null.
    """
    if value is None:
        return None
    return value.strip().encode("utf-16-le")[: 2 * units].decode("utf-16-le", "ignore") or None


def normalize_date(value: str | None) -> str | None:
    """Parse value with the same date formats and ISO prefix rule as GeminiRecognizer.

    Returns: A calendar date in ISO format or null.
    """
    if not value:
        return None
    text = value.strip()
    if re.fullmatch(r"[0-9]{2}([/-])[0-9]{2}\1[0-9]{4}", text):
        text = f"{text[6:]}-{text[3:5]}-{text[:2]}"
    if not re.match(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", text):
        return None
    try:
        return date.fromisoformat(text[:10]).isoformat()
    except ValueError:
        return None


class TextResult(BaseModel):
    """Preserve unknown amounts and directions, including explicit false."""

    model_config = ConfigDict(strict=True)
    amountVnd: int | None = None
    isExpense: bool | None = None

    @field_validator("amountVnd")
    @classmethod
    def amount(cls, value: int | None) -> int | None:
        """Check value against the backend VND range.

        Returns: An eligible amount or null.
        """
        return value if value is not None and 0 < value <= MAX_VND else None


PLACEHOLDER = re.compile(r"\[\[[1-9][0-9]{0,2}\]\]")
MAX_NARRATION = 1200


class NarrateRequest(BaseModel):
    """Carry a backend answer whose figures were already replaced by placeholders."""

    model_config = ConfigDict(extra="forbid", strict=True)
    kind: Literal["answer", "compare", "suggestion"]
    text: str
    names: list[Name]

    @model_validator(mode="after")
    def validate_masked(self) -> Self:
        """Reject text that still carries a figure outside a placeholder.

        Returns: The masked request.
        """
        visible = PLACEHOLDER.sub("", self.text)
        if (
            not self.text.strip()
            or len(self.text.encode("utf-16-le")) > 4000
            or any(c.isdecimal() or c == "\0" for c in visible + "".join(self.names))
        ):
            raise ValueError("Invalid masked text")
        return self


class NarrateResult(BaseModel):
    """Hold a rephrased answer. Callers must run check before using it."""

    model_config = ConfigDict(strict=True)
    text: str

    def check(self, payload: NarrateRequest) -> Self:
        """Verify that the placeholders and names of payload survived without new figures.

        Returns: The trimmed narration.
        """
        text = self.text.strip()
        visible = PLACEHOLDER.sub("", text)
        if (
            not text
            or len(text.encode("utf-16-le")) > 2 * MAX_NARRATION
            or PLACEHOLDER.findall(text) != PLACEHOLDER.findall(payload.text)
            or any(c.isdecimal() for c in visible)
            or "[[" in visible
            or "]]" in visible
            or any(name not in text for name in payload.names)
        ):
            raise ValueError("Invalid narration")
        return NarrateResult(text=text)


class ToolParameter(BaseModel):
    """Describe one string argument of a backend tool."""

    model_config = ConfigDict(extra="forbid", strict=True)
    name: Name
    type: Literal["string", "date"]
    description: str
    required: bool


class Tool(BaseModel):
    """Describe a backend tool that the model may request."""

    model_config = ConfigDict(extra="forbid", strict=True)
    name: Name
    description: str
    parameters: list[ToolParameter]


class ToolCall(BaseModel):
    """Carry one requested call. The provider signature must return unchanged."""

    model_config = ConfigDict(extra="forbid", strict=True)
    id: Name
    name: Name
    arguments: dict[str, Any]
    signature: str | None


class CompletedCall(ToolCall):
    """Pair a call with the result computed by the backend."""

    result: dict[str, Any]


class Message(BaseModel):
    """Hold a user or assistant text, or the completed calls of one round."""

    model_config = ConfigDict(extra="forbid", strict=True)
    role: Literal["user", "assistant", "tool"]
    text: str | None
    calls: list[CompletedCall] | None

    @model_validator(mode="after")
    def validate_content(self) -> Self:
        """Require calls for a tool message and text for the other roles.

        Returns: The consistent message.
        """
        if self.role == "tool":
            valid = bool(self.calls) and self.text is None
        else:
            valid = bool(self.text and self.text.strip()) and self.calls is None
        if not valid:
            raise ValueError("Invalid message")
        return self


class Style(BaseModel):
    """Hold the user's wording choices as fixed codes, never free text."""

    model_config = ConfigDict(extra="forbid", strict=True)
    address: Literal["minh-ban", "to-cau"] = "minh-ban"
    length: Literal["short", "medium", "detailed"] = "medium"
    emoji: bool = False
    nudge: Literal["gentle", "direct"] = "gentle"


class StepRequest(BaseModel):
    """Carry the complete context of one stateless agent step."""

    model_config = ConfigDict(extra="forbid", strict=True)
    today: str
    messages: Annotated[list[Message], Field(min_length=1, max_length=40)]
    tools: Annotated[list[Tool], Field(max_length=20)]
    style: Style | None

    _today = field_validator("today")(InterpretRequest.validate_date.__func__)


class StepResult(BaseModel):
    """Return calls to run, or an unverified final text, never both."""

    model_config = ConfigDict(strict=True)
    toolCalls: list[ToolCall]
    text: str | None


@dataclass(slots=True)
class ReceiptRequest:
    """Carry the verified image only in the invocation context."""

    mime: str
    image: bytearray = field(repr=False)


class ReceiptResult(TextResult):
    """Expose only the four receipt fields defined by v1."""

    date: str | None
    merchant: str | None


class RawTransaction(BaseModel):
    """Preserve out-of-range amounts until the receipt refusal decision."""

    model_config = ConfigDict(strict=True)
    amountVnd: int | None = None
    isExpense: bool | None = None

    date: str | None = None
    merchant: str | None = None
    multipleReceipts: bool | None = None
    unreadable: bool | None = None


class InterpretResult(TextResult):
    """Rebuild the twelve fields of PumiAiIntentResult and discard provider narration."""

    intent: str
    occurredDate: str | None = None
    note: str | None = None
    sourceWalletHint: str | None = None
    purposeOrGoalHint: str | None = None
    firstFrom: str | None = None
    firstTo: str | None = None
    secondFrom: str | None = None
    secondTo: str | None = None
    clarifyReason: str | None = None

    @field_validator("intent")
    @classmethod
    def normalize_intent(cls, value: str) -> str:
        """Distinguish an empty value from an unknown label.

        Returns: One of the six v1 intents.
        """
        intent = value.strip().lower()
        if not intent:
            raise ValueError("Missing intent")
        return intent if intent in INTENTS else "clarify"

    _dates = field_validator("occurredDate", "firstFrom", "firstTo", "secondFrom", "secondTo")(
        normalize_date
    )

    @field_validator("note", "sourceWalletHint", "purposeOrGoalHint", "clarifyReason")
    @classmethod
    def trim_field(cls, value: str | None, info) -> str | None:
        """Limit value using the target field in info.

        Returns: The bounded string or null.
        """
        return cap(value, {"note": 200, "clarifyReason": 300}.get(info.field_name, 120))
