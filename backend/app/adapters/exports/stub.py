from urllib.parse import quote_plus

from app.adapters.exports.base import CartExportResult, DigitalCartLinkResult, ExportItem


class StubCartExportAdapter:
    """Offline CartExportAdapter: plain-text list plus search links when a template is given."""

    def export_items(
        self,
        *,
        store_name: str,
        items: list[ExportItem],
        search_url_template: str | None = None,
    ) -> CartExportResult:
        links = (
            [
                search_url_template.replace("{query}", quote_plus(item.display_name))
                for item in items
            ]
            if search_url_template
            else []
        )
        return CartExportResult(
            store_name=store_name,
            content="\n".join(f"- {item.display_name}" for item in items),
            links=links,
        )


class StubDigitalCartProvider:
    def __init__(self, *, configured: bool = True) -> None:
        self._configured = configured
        self.calls: list[dict[str, object]] = []

    @property
    def is_configured(self) -> bool:
        return self._configured

    async def create_shopping_list_link(
        self,
        *,
        title: str,
        items: list[ExportItem],
        store_name: str,
        store_slug: str,
        postal_code: str | None = None,
        retailer_key: str | None = None,
    ) -> DigitalCartLinkResult:
        self.calls.append(
            {
                "title": title,
                "items": items,
                "store_name": store_name,
                "store_slug": store_slug,
                "postal_code": postal_code,
                "retailer_key": retailer_key,
            }
        )
        key = retailer_key or f"stub-{store_slug}"
        return DigitalCartLinkResult(
            provider="instacart_idp",
            cart_url=f"https://www.instacart.com/store/shopping_list/{key}",
            retailer_key=retailer_key,
            item_count=len(items),
        )
