from typing import Protocol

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
