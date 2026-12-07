from urllib.parse import quote_plus

from app.adapters.exports.base import CartExportResult, ExportItem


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
