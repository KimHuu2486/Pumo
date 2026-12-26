"""Load process-local service configuration without logging credentials."""

import os

from pydantic import BaseModel, ConfigDict, SecretStr


class Settings(BaseModel):
    """Immutable settings loaded once per application lifespan."""

    model_config = ConfigDict(frozen=True)
    service_token: SecretStr
    gemini_key: SecretStr
    gemini_model: str

    @classmethod
    def from_environment(cls) -> "Settings":
        """Read only Pumi-specific variables. Missing values leave the service unready.

        Returns: Validated settings with masked secrets.
        """
        return cls(
            service_token=os.getenv("PUMI_SERVICE_TOKEN", "").strip(),
            gemini_key=os.getenv("PUMI_GEMINI_KEY", "").strip(),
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
