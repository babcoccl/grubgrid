import logging
import re
from datetime import date, datetime
from typing import Any
from urllib.parse import urlparse

import httpx

from app.adapters.flyers.base import RawStoreDeal
from app.staples.schemas import canonicalize

logger = logging.getLogger(__name__)

SEARCH_URL = "https://backflipp.wishabi.com/flipp/items/search"
MAX_DEALS_PER_STORE = 60

# chain slug -> (query text, merchant-name match aliases)
MERCHANT_ALIASES: dict[str, tuple[str, list[str]]] = {
    "hannaford": ("Hannaford", ["hannaford"]),
    "aldi": ("ALDI", ["aldi"]),
    "market_basket": ("Market Basket", ["market basket"]),
    "shaws": ("Shaw's", ["shaw's", "shaws"]),
    "costco": ("Costco", ["costco"]),
    "target": ("Target", ["target"]),
    "walmart": ("Walmart", ["walmart"]),
}

_CATEGORY_KEYWORDS: list[tuple[str, tuple[str, ...]]] = [
    (
        "meat",
        (
            "beef",
            "chicken",
            "pork",
            "salmon",
            "shrimp",
            "turkey",
            "bacon",
            "ham",
            "steak",
            "sausage",
            "cod",
            "tilapia",
            "tuna",
            "lamb",
            "ground",
        ),
    ),
    (
        "dairy",
        ("milk", "cheese", "yogurt", "eggs", "butter", "cream", "sour cream", "cottage"),
    ),
    (
        "frozen",
        ("frozen", "ice cream", "pizza rolls"),
    ),
    (
        "bakery",
        ("bread", "bagel", "tortilla", "muffin", "roll", "bun", "donut", "croissant", "pita"),
    ),
    (
        "household",
        (
            "paper towel",
            "detergent",
            "trash bag",
            "dish soap",
            "cleaner",
            "tissue",
            "toilet paper",
            "laundry",
        ),
    ),
    (
        "produce",
        (
            "apple",
            "broccoli",
            "lettuce",
            "berry",
            "berries",
            "potato",
            "banana",
            "onion",
            "carrot",
            "tomato",
            "pepper",
            "salad",
            "spinach",
            "avocado",
            "grape",
            "orange",
            "celery",
            "cucumber",
            "corn",
        ),
    ),
    (
        "pantry",
        (
            "pasta",
            "rice",
            "sauce",
            "cereal",
            "soup",
            "beans",
            "canned",
            "cracker",
            "chips",
            "oil",
            "flour",
            "sugar",
            "peanut butter",
        ),
    ),
]

_NOISE_PATTERNS = [
    r"\b\d+(\.\d+)?\s?(oz|lb|lbs|g|kg|ct|pk|pack|count|fl oz|ml|l)\b\.?",
    r"\bselected varieties\b",
    r"\bfamily pack\b",
    r"\ball varieties\b",
    r"\bwith card\b",
    r"\blimit \d+\b",
    r"\bwhen you buy \d+\b",
]
_NOISE_RE = re.compile("|".join(f"({p})" for p in _NOISE_PATTERNS), re.IGNORECASE)


def categorize_item(text: str) -> str:
    """First category whose longest keyword matches on word boundaries.

    Longer (more specific) keywords win over shorter ones, so "ice cream" is
    frozen rather than dairy ("cream") and "peanut butter" is pantry rather
    than dairy ("butter"); boundary matching stops "ham" firing inside "graham".
    """
    lowered = text.lower()
    best: tuple[int, int, str] | None = None
    for order, (category, keywords) in enumerate(_CATEGORY_KEYWORDS):
        for keyword in keywords:
            if re.search(rf"\b{re.escape(keyword)}", lowered):
                candidate = (len(keyword), -order, category)
                if best is None or candidate > best:
                    best = candidate
    return best[2] if best else "other"


def normalize_ingredient(item_name: str) -> str:
    cleaned = _NOISE_RE.sub(" ", item_name)
    cleaned = re.sub(r"[,;]+$", "", cleaned.strip())
    result = canonicalize(cleaned)
    return result or canonicalize(item_name)


def _parse_valid_to(value: Any) -> date | None:
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        try:
            return datetime.fromisoformat(text.replace("Z", "+00:00")).date()
        except ValueError:
            return None


def _format_price(item: dict[str, Any]) -> str:
    pre = (item.get("pre_price_text") or "").strip()
    post = (item.get("post_price_text") or "").strip()
    current = item.get("current_price")
    price_text = (item.get("price_text") or "").strip()

    parts = ""
    if current not in (None, ""):
        try:
            amount = f"${float(current):.2f}"
        except (TypeError, ValueError):
            amount = str(current).strip()
            if amount and not amount.startswith("$"):
                amount = f"${amount}"
        parts = f"{pre}{amount}{post}" if pre or post else amount
    elif price_text:
        # price_text (e.g. "2/$5.00") is already a complete price phrase.
        parts = price_text
    parts = parts.strip()
    return parts or "On Sale"


def _extract_image_url(item: dict[str, Any]) -> str | None:
    for key in ("clean_image_url", "clipping_image_url", "large_image_url", "image_url"):
        value = item.get(key)
        if not isinstance(value, str):
            continue
        candidate = value.strip()
        if not candidate or len(candidate) > 1000 or any(char.isspace() for char in candidate):
            continue
        try:
            parsed = urlparse(candidate)
        except ValueError:
            continue
        if parsed.scheme == "https" and parsed.hostname:
            return candidate
    return None


def parse_flipp_items(
    payload: dict[str, Any], *, store_slug: str, aliases: list[str]
) -> list[RawStoreDeal]:
    """Pure parser: filter one Flipp search response to a store's own circular items."""
    lowered_aliases = [alias.lower() for alias in aliases]
    deals: list[RawStoreDeal] = []
    seen: set[str] = set()
    for item in payload.get("items", []) or []:
        if not isinstance(item, dict):
            continue
        merchant = str(item.get("merchant_name") or "").strip()
        name = str(item.get("name") or "").strip()
        if not name or not merchant:
            continue
        if not any(alias in merchant.lower() for alias in lowered_aliases):
            continue
        key = canonicalize(name)
        if key in seen:
            continue
        seen.add(key)
        category_text = " ".join(
            str(part) for part in (name, item.get("category") or "", item.get("description") or "")
        )
        deals.append(
            RawStoreDeal(
                store_slug=store_slug,
                item_name=name[:240],
                sale_price_text=_format_price(item)[:64],
                category=categorize_item(category_text),
                valid_through=_parse_valid_to(item.get("valid_to")),
                normalized_ingredient=normalize_ingredient(name)[:160],
                image_url=_extract_image_url(item),
                raw_payload={
                    "flyer_item_id": item.get("flyer_item_id") or item.get("id"),
                    "merchant_name": merchant,
                    "valid_from": item.get("valid_from"),
                    "valid_to": item.get("valid_to"),
                    "original_price": item.get("original_price"),
                },
            )
        )
        if len(deals) >= MAX_DEALS_PER_STORE:
            break
    return deals


class FlippFlyerAdapter:
    """FlyerProvider backed by Flipp's public circular search API.

    Accepts an injectable httpx client/transport so tests run fully offline.
    """

    def __init__(
        self,
        *,
        client: httpx.AsyncClient | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 15.0,
    ) -> None:
        self._client = client or httpx.AsyncClient(transport=transport, timeout=timeout)
        self.last_warnings: list[str] = []

    async def fetch_weekly_deals(
        self, *, zip_code: str, store_slugs: list[str]
    ) -> list[RawStoreDeal]:
        self.last_warnings = []
        all_deals: list[RawStoreDeal] = []
        for slug in store_slugs:
            query, aliases = MERCHANT_ALIASES.get(
                slug, (slug.replace("_", " "), [slug.replace("_", " ")])
            )
            try:
                deals = await self._fetch_store(zip_code, query, slug, aliases)
                all_deals.extend(deals)
            except Exception as exc:  # noqa: BLE001 - resilience is the point
                warning = f"Could not fetch flyer for {slug}: {_clean_error(exc)}"
                logger.warning(warning)
                self.last_warnings.append(warning)
        return all_deals

    async def _fetch_store(
        self, zip_code: str, query: str, slug: str, aliases: list[str]
    ) -> list[RawStoreDeal]:
        response = await self._client.get(
            SEARCH_URL,
            params={"locale": "en-us", "postal_code": zip_code, "q": query},
        )
        response.raise_for_status()
        try:
            payload = response.json()
        except ValueError as exc:
            raise ValueError("malformed JSON in Flipp response") from exc
        if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
            raise ValueError("unexpected Flipp response shape")
        return parse_flipp_items(payload, store_slug=slug, aliases=aliases)


def _clean_error(exc: Exception) -> str:
    return " ".join(str(exc).split())[:200] or exc.__class__.__name__
