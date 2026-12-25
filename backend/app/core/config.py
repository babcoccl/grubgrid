from functools import lru_cache
from typing import Annotated, Literal, Self

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

DEV_JWT_SECRET = "dev-insecure-secret-change-me-not-for-production"  # noqa: S105


class Settings(BaseSettings):
    # The repo-root .env (see .env.example) also applies when running from backend/.
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    app_env: Literal["development", "production", "test"] = "development"
    app_name: str = "SupperGrid"
    database_url: str = "postgresql+asyncpg://suppergrid:suppergrid@localhost:5432/suppergrid"

    jwt_secret_key: str = DEV_JWT_SECRET
    jwt_expire_minutes: int = 10080
    session_cookie_name: str = "suppergrid_session"
    cookie_domain: str | None = None
    cookie_secure: bool | None = None
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:5173"]
    allow_public_registration: bool = True

    welcome_easter_egg_email: str | None = None
    welcome_easter_egg_title: str | None = None
    welcome_easter_egg_message: str | None = None
    welcome_easter_egg_from: str | None = None

    llm_provider: Literal["stub", "openai"] = "stub"
    llm_base_url: str = "http://localhost:11434/v1"
    llm_api_key: str = "not-set"
    llm_model: str = "qwen2.5:27b"
    llm_fast_model: str | None = None
    llm_vision_model: str | None = None
    llm_timeout_seconds: float = 60.0
    llm_enrichment_concurrency: int = Field(default=1, ge=1, le=8)
    llm_disable_thinking: bool = False
    llm_min_p: float | None = None
    recipe_fetcher: Literal["stub", "http"] = "http"
    flyer_provider: Literal["stub", "flipp"] = "stub"
    allow_third_party_store_logos: bool = True

    search_provider: Literal["stub", "searxng"] = "stub"
    searxng_base_url: str = "http://searxng:8080"
    storage_local_path: str = "./data/storage"

    image_provider: Literal["stub", "recipe_link"] = "recipe_link"
    allow_recipe_image_import: bool = True
    image_download_timeout_seconds: float = 8.0

    digital_cart_provider: Literal["stub", "instacart"] = "stub"
    instacart_api_key: str | None = None
    instacart_base_url: str = "https://connect.instacart.com"
    instacart_partner_linkback_url: str | None = "https://suppergrid.com/shopping"
    instacart_timeout_seconds: float = 15.0

    @property
    def instacart_configured(self) -> bool:
        return bool(self.instacart_api_key)

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _parse_cors_origins(cls, value: object) -> object:
        if isinstance(value, str):
            value = value.strip()
            if value.startswith("["):
                import json

                return json.loads(value)
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @field_validator(
        "cookie_domain",
        "cookie_secure",
        "llm_fast_model",
        "llm_vision_model",
        "llm_min_p",
        "instacart_api_key",
        "instacart_partner_linkback_url",
        "welcome_easter_egg_email",
        "welcome_easter_egg_title",
        "welcome_easter_egg_message",
        "welcome_easter_egg_from",
        mode="before",
    )
    @classmethod
    def _empty_to_none(cls, value: object) -> object:
        return None if value == "" else value

    @model_validator(mode="after")
    def _apply_env_rules(self) -> Self:
        production = self.app_env == "production"
        # "change-me" is the prefix of every placeholder in .env.example.
        if production and (
            self.jwt_secret_key == DEV_JWT_SECRET or self.jwt_secret_key.startswith("change-me")
        ):
            raise ValueError("JWT_SECRET_KEY must be set to a real secret when APP_ENV=production")
        if self.cookie_secure is None:
            self.cookie_secure = production
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
