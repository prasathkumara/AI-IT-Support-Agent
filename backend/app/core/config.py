"""Application configuration (Phase 2).

WHAT THIS FILE DOES
-------------------
This is the ONE place the app reads its configuration. Instead of scattering
`os.getenv("MONGODB_URI")` calls all over the codebase, we define a single
typed `Settings` class. The rest of the app imports `settings` from here.

NEW CONCEPT: Pydantic Settings
    `BaseSettings` (from pydantic-settings) is like a typed form for your
    environment variables. When the app starts, it:
      1. reads values from the environment and from the local `.env` file,
      2. checks their types,
      3. gives you a normal Python object with attributes (settings.mongodb_uri).
    If something required is missing, you find out immediately at startup with a
    clear error, instead of a confusing crash deep in the app later.

WHY A CACHED getter (get_settings)
    We only want to read and validate config ONCE, then reuse it. `lru_cache`
    remembers the first result and returns the same Settings object every time -
    cheap and consistent. FastAPI can also use this with dependency injection.
"""

from datetime import timedelta
from functools import lru_cache

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed application settings loaded from environment / .env.

    Each attribute maps to an environment variable of the SAME name in
    upper-case (pydantic-settings is case-insensitive by default), e.g. the
    attribute `mongodb_uri` is filled from `MONGODB_URI`.
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # --- Database (MongoDB Atlas) --- required in Phase 2 --------------------
    mongodb_uri: str = ""

    # The logical database name used inside the cluster.
    mongodb_database: str = "ai_it_support"

    # --- CORS (Cross-Origin Resource Sharing) --- needed once a browser UI calls us
    # NEW CONCEPT: CORS allowed origins.
    #   A browser blocks a page on one origin (scheme+host+port) from calling an
    #   API on a different origin unless the API says that origin is allowed. Our
    #   Next.js frontend runs on http://localhost:3000 while this API runs on
    #   :8000 - different ports = different origins - so we must list the
    #   frontend origin here. This is read as a COMMA-SEPARATED string from the
    #   CORS_ALLOW_ORIGINS env var and split into a list by the property below,
    #   so you can add your deployed frontend URL later without code changes.
    cors_allow_origins: str = "http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001,http://127.0.0.1:3001"

    @property
    def cors_origins_list(self) -> list[str]:
        """Split the comma-separated origins string into a clean list."""
        return [origin.strip() for origin in self.cors_allow_origins.split(",") if origin.strip()]

    # --- Claude LLM (Anthropic) --- required in Phase 4 ----------------------
    claude_api_key: str = ""

    # Which Claude model to use. Set this in .env to a model your Anthropic
    # account can access. Default is a fast, low-cost Haiku model.
    claude_model: str = "claude-haiku-4-5-20251001"

    # --- Embeddings (RAG subsystem) --- required in Phase 2 ------------------
    # Which embedding backend to use. "local" = offline sentence-transformers.
    embedding_provider: str = "local"

    # The specific model the chosen provider loads.
    embedding_model: str = "all-MiniLM-L6-v2"

    # The length of every embedding vector this model produces. MUST match the
    # MongoDB Atlas vector index dimension.
    embedding_dimension: int = 384

    # --- Email notifications (SMTP) --- used to email ticket requesters -------
    # NEW CONCEPT: SMTP settings.
    #   To send an email, our app connects to a mail SERVER (the "SMTP host")
    #   and logs in, then hands over the message. These five values are that
    #   login + where replies/messages come FROM. For Gmail, smtp_host is
    #   "smtp.gmail.com", smtp_port is 587, and smtp_password must be a Google
    #   "App Password" (not your normal account password).
    #
    #   If smtp_host is left empty, the app treats email as DISABLED and simply
    #   skips sending (handy for local dev where you don't want real emails).
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    # The address recipients see in the "From" field. Defaults to smtp_user if
    # left blank (handled in the sender). Example: "it-support@yourcompany.com".
    smtp_from: str = ""

    # Where NEW-TICKET alerts are sent. When an employee raises a ticket, we
    # email THIS address (the IT admin inbox) so the team knows to act. For now
    # there is a single admin address; later this could be a per-team mailbox.
    support_admin_email: str = ""

    @property
    def email_enabled(self) -> bool:
        """True only when a mail host is configured, so callers can skip
        sending (and avoid errors) when email isn't set up yet."""
        return bool(self.smtp_host.strip())

    # --- Authentication --- login, JWT tokens, seeded admin ------------------
    # NEW CONCEPT: SecretStr.
    #   A pydantic type that holds a string but hides it when printed or logged
    #   (repr shows **********). You read the real value only on purpose, with
    #   `.get_secret_value()`. This stops accidental leaks via print()/logs.
    admin_email: str = ""
    admin_password: SecretStr = SecretStr("")
    admin_name: str = ""

    # The key used to sign login tokens (JWTs). Whoever knows it can forge
    # tokens, so it must be set in .env and never committed.
    jwt_secret: SecretStr = SecretStr("")
    access_token_expire_minutes: int = 60

    # NEW CONCEPT: field_validator (mode="before").
    #   A function pydantic runs on a raw value BEFORE type conversion. Here it
    #   turns bad input (blank, "abc", 0, -5) into the safe default of 60
    #   instead of crashing startup or issuing tokens that never/instantly expire.
    @field_validator("access_token_expire_minutes", mode="before")
    @classmethod
    def _positive_minutes_or_default(cls, value):
        """Any blank, non-numeric, zero, or negative value falls back to 60."""
        try:
            minutes = int(str(value).strip())
        except (TypeError, ValueError):
            return 60
        return minutes if minutes > 0 else 60

    @property
    def admin_display_name(self) -> str:
        """Seeded admin's name, or "Admin" when ADMIN_NAME is blank."""
        return self.admin_name.strip() or "Admin"

    @property
    def token_lifetime(self) -> timedelta:
        """How long an issued access token stays valid."""
        return timedelta(minutes=self.access_token_expire_minutes)


@lru_cache
def get_settings() -> Settings:
    """Return the app settings, building them once and caching the result."""
    return Settings()


def require_startup_secrets(settings: Settings) -> None:
    """Fail fast at startup if a required secret is missing.

    The message names the setting but never includes any secret value.
    """
    if not settings.jwt_secret.get_secret_value().strip():
        raise RuntimeError("Missing required setting: JWT_SECRET. Set it in backend/.env.")

