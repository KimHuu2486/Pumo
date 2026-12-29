"""Load process-local service configuration without logging credentials."""

import os

from pydantic import BaseModel, ConfigDict, Field, SecretStr


class Settings(BaseModel):
    """Immutable settings loaded once per application lifespan."""

    model_config = ConfigDict(frozen=True)
    service_token: SecretStr
    gemini_key: SecretStr
    gemini_model: str
    optimize_receipts: bool = False
    receipt_concurrency: int = Field(default=0, ge=0)
    receipt_timeout_ms: int = Field(default=5000, ge=1, le=10_000)
    step_timeout_ms: int = Field(default=9000, ge=1, le=10_000)

    @classmethod
    def from_environment(cls) -> "Settings":
        """Read only Pumi-specific variables. Missing values leave the service unready.

        Returns: Validated settings with masked secrets.
        """
        return cls(
            service_token=os.getenv("PUMI_SERVICE_TOKEN", "").strip(),
            gemini_key=os.getenv("PUMI_GEMINI_KEY", "").strip(),
            receipt_concurrency=int(os.getenv("PUMI_RECEIPT_CONCURRENCY", "0")),
            optimize_receipts=os.getenv("PUMI_OPTIMIZE_RECEIPTS", "false").lower() == "true",
            receipt_timeout_ms=int(os.getenv("PUMI_RECEIPT_TIMEOUT_MS", "5000")),
            step_timeout_ms=int(os.getenv("PUMI_STEP_TIMEOUT_MS", "9000")),
            gemini_model=os.getenv("PUMI_GEMINI_MODEL", "").strip(),
        )

    @property
    def configured(self) -> bool:
        """Check required values locally without contacting the model.

        Returns: Whether all three values are present and the token is usable as a header.
        """
        token = self.service_token.get_secret_value()
        return bool(
            token
            and token.isascii()
            and token.isprintable()
            and " " not in token
            and self.gemini_key.get_secret_value()
            and self.gemini_model
        )
