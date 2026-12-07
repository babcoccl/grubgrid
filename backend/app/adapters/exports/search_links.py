from urllib.parse import quote_plus, urlparse

from app.adapters.exports.base import CartExportResult, ExportItem


def _valid_http_url(value: str | None) -> bool:
    if not value:
        return False
    parsed = urlparse(value)
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def build_item_search_url(
    display_name: str,
    search_url_template: str | None,
    preferred_product_url: str | None = None,
) -> str | None:
    if preferred_product_url and _valid_http_url(preferred_product_url):
        return preferred_product_url
    if not search_url_template or not _valid_http_url(search_url_template):
        return None
    return search_url_template.replace("{query}", quote_plus(display_name))


class StoreSearchExportAdapter:
    def export_items(
        self,
        *,
        store_name: str,
        items: list[ExportItem],
        search_url_template: str | None = None,
    ) -> CartExportResult:
        links = [
            url
            for item in items
            if (
                url := build_item_search_url(
                    item.display_name, search_url_template, item.preferred_product_url
                )
            )
        ]
        lines = []
        for item in items:
            suffix = (
                f" ({item.quantity_display})"
                if item.quantity_display
                else f" ({item.quantity:g} {item.unit})"
                if item.quantity is not None and item.unit
                else f" ({item.quantity:g})"
                if item.quantity is not None
                else ""
            )
            lines.append(f"- {item.display_name}{suffix}")
        return CartExportResult(store_name=store_name, content="\n".join(lines), links=links)
