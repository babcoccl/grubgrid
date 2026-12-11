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


class DiscoveredStore(BaseModel):
    name: str
    chain_slug: str
    logo_url: str | None = None
    supports_flyers: bool = True


class FlyerProvider(Protocol):
    async def fetch_weekly_deals(
        self, *, zip_code: str, store_slugs: list[str]
    ) -> list[RawStoreDeal]: ...

    async def discover_stores(self, *, zip_code: str) -> list[DiscoveredStore]: ...
