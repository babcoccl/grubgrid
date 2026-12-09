from typing import Literal, Protocol

from pydantic import BaseModel, Field


class ExportItem(BaseModel):
    display_name: str
    quantity: float | None = None
    unit: str | None = None
    quantity_display: str | None = None
    preferred_product_url: str | None = None


class CartExportResult(BaseModel):
    store_name: str
    content: str
    links: list[str] = Field(default_factory=list)


class CartExportAdapter(Protocol):
    def export_items(
        self,
        *,
        store_name: str,
        items: list[ExportItem],
        search_url_template: str | None = None,
    ) -> CartExportResult: ...


class DigitalCartLinkResult(BaseModel):
    provider: Literal["instacart_idp"]
    cart_url: str
    retailer_key: str | None = None
    item_count: int


class DigitalCartProvider(Protocol):
    @property
    def is_configured(self) -> bool: ...

    async def create_shopping_list_link(
        self,
        *,
        title: str,
        items: list[ExportItem],
        store_name: str,
        store_slug: str,
        postal_code: str | None = None,
        retailer_key: str | None = None,
    ) -> DigitalCartLinkResult: ...
