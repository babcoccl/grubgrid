from datetime import date
from typing import Any, Protocol

from pydantic import BaseModel, Field


class RawStoreDeal(BaseModel):
    store_slug: str
    item_name: str
    sale_price_text: str
    category: str | None = None
    valid_through: date | None = None
    normalized_ingredient: str | None = None
    image_url: str | None = None
    raw_payload: dict[str, Any] = Field(default_factory=dict)


class FlyerProvider(Protocol):
    async def fetch_weekly_deals(
        self, *, zip_code: str, store_slugs: list[str]
    ) -> list[RawStoreDeal]: ...
