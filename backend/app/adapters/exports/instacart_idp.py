import json
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import httpx

from app.adapters.exports.base import DigitalCartLinkResult, ExportItem

UNIT_MAP = {
    "lb": "pound",
    "oz": "ounce",
    "g": "gram",
    "gram": "gram",
    "kg": "kilogram",
    "ml": "milliliter",
    "l": "liter",
    "liter": "liter",
    "litre": "liter",
    "cup": "cup",
    "tbsp": "tablespoon",
    "tsp": "teaspoon",
    "gallon": "gallon",
    "pint": "pint",
    "quart": "quart",
    "fl oz": "fl oz",
    "count": "each",
    "pack": "package",
    "package": "package",
    "bag": "each",
    "box": "each",
    "can": "can",
    "jar": "each",
    "loaf": "each",
    "bunch": "bunch",
    "head": "head",
    "bottle": "each",
}


def _map_measurement(quantity: float, unit: str | None) -> dict[str, float | str]:
    normalized = (unit or "").strip().lower()
    if normalized == "dozen":
        return {"quantity": quantity * 12, "unit": "each"}
    return {"quantity": quantity, "unit": UNIT_MAP.get(normalized, "each")}


class InstacartIDPError(RuntimeError):
    pass


def _append_query_param(url: str, key: str, value: str) -> str:
    parsed = urlparse(url)
    params = parse_qsl(parsed.query, keep_blank_values=True)
    params.append((key, value))
    return urlunparse(parsed._replace(query=urlencode(params)))


def _display_text(item: ExportItem) -> str:
    if item.quantity_display:
        return f"{item.quantity_display} {item.display_name}"
    if item.quantity is not None and item.unit:
        return f"{item.quantity:g} {item.unit} {item.display_name}"
    if item.quantity is not None:
        return f"{item.quantity:g} {item.display_name}"
    return item.display_name


def map_line_item(item: ExportItem) -> dict[str, Any]:
    line_item: dict[str, Any] = {
        "name": item.display_name,
        "display_text": _display_text(item),
    }
    if item.quantity is not None and item.quantity > 0:
        line_item["line_item_measurements"] = [_map_measurement(item.quantity, item.unit)]
    return line_item


class InstacartIDPAdapter:
    def __init__(
        self,
        *,
        api_key: str | None,
        base_url: str,
        partner_linkback_url: str | None,
        timeout: float = 15.0,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._partner_linkback_url = partner_linkback_url
        self._timeout = timeout
        self._transport = transport

    @property
    def is_configured(self) -> bool:
        return bool(self._api_key)

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            base_url=self._base_url,
            timeout=self._timeout,
            transport=self._transport,
        )

    async def _lookup_retailer_key(
        self,
        client: httpx.AsyncClient,
        *,
        postal_code: str | None,
        store_name: str,
        store_slug: str,
    ) -> str | None:
        if not postal_code:
            return None
        try:
            response = await client.get(
                "/idp/v1/retailers",
                params={"postal_code": postal_code, "country_code": "US"},
                headers=self._headers(),
            )
            response.raise_for_status()
            payload = response.json()
        except (httpx.HTTPError, ValueError):
            return None
        if isinstance(payload, list):
            rows = payload
        elif isinstance(payload, dict):
            rows = payload.get("retailers", [])
        else:
            rows = []
        if not isinstance(rows, list):
            return None
        wanted = {store_name.lower(), store_slug.replace("_", " ").lower()}
        if store_slug == "shaws":
            wanted.update({"shaw's", "shaws"})
        for row in rows:
            if not isinstance(row, dict):
                continue
            names = [str(row.get(key, "")).lower() for key in ("name", "retailer_name", "banner")]
            key = row.get("retailer_key") or row.get("key")
            if key and any(
                name in wanted or any(term in name for term in wanted if term) for name in names
            ):
                return str(key)
        return None

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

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
        if not self._api_key:
            raise InstacartIDPError("Instacart IDP is not configured")
        payload: dict[str, Any] = {
            "title": title,
            "link_type": "shopping_list",
            "line_items": [map_line_item(item) for item in items],
            "landing_page_configuration": {
                "partner_linkback_url": self._partner_linkback_url,
                "enable_pantry_items": True,
            },
        }
        if self._partner_linkback_url is None:
            payload["landing_page_configuration"].pop("partner_linkback_url")
        async with self._client() as client:
            try:
                response = await client.post(
                    "/idp/v1/products/products_link",
                    content=json.dumps(payload),
                    headers=self._headers(),
                )
                response.raise_for_status()
                body = response.json()
            except (httpx.HTTPError, ValueError) as exc:
                raise InstacartIDPError("Instacart cart link generation failed") from exc
            url = body.get("products_link_url")
            if not isinstance(url, str) or not url.startswith("https://"):
                raise InstacartIDPError("Instacart returned an invalid cart link")
            resolved_retailer_key = retailer_key or await self._lookup_retailer_key(
                client,
                postal_code=postal_code,
                store_name=store_name,
                store_slug=store_slug,
            )
        if resolved_retailer_key:
            url = _append_query_param(url, "retailer_key", resolved_retailer_key)
        return DigitalCartLinkResult(
            provider="instacart_idp",
            cart_url=url,
            retailer_key=resolved_retailer_key,
            item_count=len(items),
        )
