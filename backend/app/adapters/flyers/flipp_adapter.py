import logging
import re
import time
from collections import OrderedDict
from datetime import date, datetime
from typing import Any
from urllib.parse import urlparse

import httpx

from app.adapters.flyers.base import DiscoveredStore, RawStoreDeal
from app.staples.schemas import canonicalize

logger = logging.getLogger(__name__)

SEARCH_URL = "https://backflipp.wishabi.com/flipp/items/search"
FLYERS_URL = "https://backflipp.wishabi.com/flipp/flyers"
MAX_DEALS_PER_STORE = 60
MAX_DISCOVERED_STORES = 24
DISCOVERY_TTL_SECONDS = 60 * 60
DISCOVERY_CACHE_MAX_ZIPS = 256
_GROCERY_CATEGORY_RE = re.compile(
    r"grocer|supermarket|food|wholesale|warehouse|market|organic", re.IGNORECASE
)
_CURATED_CHAIN_ORDER = (
    "hannaford",
    "aldi",
    "trader_joes",
    "costco",
    "market_basket",
    "shaws",
    "target",
    "walmart",
)
KNOWN_GROCERY_SLUGS = frozenset(
    {
        *_CURATED_CHAIN_ORDER,
        "kroger",
        "publix",
        "wegmans",
        "safeway",
        "albertsons",
        "heb",
        "meijer",
        "giant",
        "stop_and_shop",
        "sprouts",
        "whole_foods",
        "food_lion",
        "bjs",
        "sams_club",
        "shoprite",
        "big_y",
        "price_chopper",
        "hy_vee",
        "fred_meyer",
        "ralphs",
        "king_soopers",
        "harris_teeter",
        "lidl",
        "winco",
    }
)

# chain slug -> (query text, merchant-name match aliases)
MERCHANT_ALIASES: dict[str, tuple[str, list[str]]] = {
    "hannaford": ("Hannaford", ["hannaford"]),
    "aldi": ("ALDI", ["aldi"]),
    "market_basket": ("Market Basket", ["market basket"]),
    "shaws": ("Shaw's", ["shaw's", "shaws"]),
    "costco": ("Costco", ["costco"]),
    "target": ("Target", ["target"]),
    "walmart": ("Walmart", ["walmart"]),
    "sprouts": ("Sprouts", ["sprouts", "sprouts farmers market"]),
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


def normalize_chain_match_key(value: str) -> str:
    """Punctuation-insensitive key: Shaw's/shaws, H-E-B/heb, Stop & Shop/stop_and_shop."""
    return re.sub(r"[^a-z0-9]+", "", value.lower().replace("&", "and"))


_CANONICAL_CHAIN_SLUGS = {"sprouts_farmers_market": "sprouts"}


def chain_slugify(name: str) -> str:
    without_apostrophes = name.lower().replace("&", " and ").replace("'", "").replace("’", "")
    tokens = [token for token in re.split(r"[^a-z0-9]+", without_apostrophes) if token]
    if len(tokens) > 1 and all(len(token) == 1 for token in tokens):
        return "".join(tokens)[:64]
    slug = re.sub(r"[^a-z0-9]+", "_", without_apostrophes).strip("_")[:64] or "store"
    return _CANONICAL_CHAIN_SLUGS.get(slug, slug)


def _safe_http_url(value: Any, *, max_length: int = 512) -> str | None:
    if not isinstance(value, str):
        return None
    candidate = value.strip()
    if not candidate or len(candidate) > max_length or any(char.isspace() for char in candidate):
        return None
    try:
        parsed = urlparse(candidate)
    except ValueError:
        return None
    if parsed.scheme in {"http", "https"} and parsed.hostname:
        if parsed.scheme == "http" and parsed.hostname == "images.wishabi.net":
            return "https://" + candidate.split("://", 1)[1]
        return candidate
    return None


def parse_flipp_merchants(payload: dict[str, Any]) -> list[DiscoveredStore]:
    """Pure parser for Flipp's ZIP-local flyer directory."""
    flyers = payload.get("flyers")
    if not isinstance(flyers, list):
        return []
    stores: list[DiscoveredStore] = []
    seen: dict[str, DiscoveredStore] = {}
    for flyer in flyers:
        if not isinstance(flyer, dict):
            continue
        name = " ".join(str(flyer.get("merchant") or "").split())
        if not name:
            continue
        raw_categories = flyer.get("categories")
        categories: list[str] = []
        if isinstance(raw_categories, list):
            for category in raw_categories:
                value = category.get("name") if isinstance(category, dict) else category
                categories.append(str(value))
        else:
            categories = str(flyer.get("categories_csv") or "").split(",")
        slug = chain_slugify(name)
        if slug not in KNOWN_GROCERY_SLUGS and not any(
            _GROCERY_CATEGORY_RE.search(category) for category in categories
        ):
            continue
        key = normalize_chain_match_key(slug)
        logo_url = _safe_http_url(flyer.get("merchant_logo"))
        existing = seen.get(key)
        if existing is not None:
            if existing.logo_url is None:
                existing.logo_url = logo_url
            continue
        store = DiscoveredStore(
            name=name,
            chain_slug=slug,
            logo_url=logo_url,
            supports_flyers=True,
        )
        seen[key] = store
        stores.append(store)
    order = {slug: index for index, slug in enumerate(_CURATED_CHAIN_ORDER)}
    stores.sort(key=lambda store: (order.get(store.chain_slug, len(order)), store.name.lower()))
    return stores[:MAX_DISCOVERED_STORES]


_GENERIC_MERCHANT_TOKENS = {
    "supermarket",
    "supermarkets",
    "grocery",
    "groceries",
    "superstore",
    "superstores",
    "supercenter",
    "supercenters",
    "wholesale",
    "warehouse",
    "market",
    "markets",
    "club",
    "super",
}


def _chain_tokens(value: str) -> list[str]:
    return chain_slugify(value).split("_")


def _chain_alias_matches(alias: str, merchant: str) -> bool:
    alias_tokens = _chain_tokens(alias)
    merchant_tokens = _chain_tokens(merchant)
    if not alias_tokens or len(alias_tokens) > len(merchant_tokens):
        return False
    for start in range(len(merchant_tokens) - len(alias_tokens) + 1):
        end = start + len(alias_tokens)
        if merchant_tokens[start:end] != alias_tokens:
            continue
        remainder = merchant_tokens[:start] + merchant_tokens[end:]
        if all(token in _GENERIC_MERCHANT_TOKENS for token in remainder):
            return True
    return False


def parse_flipp_items(
    payload: dict[str, Any], *, store_slug: str, aliases: list[str]
) -> list[RawStoreDeal]:
    """Pure parser: filter one Flipp search response to a store's own circular items."""
    match_names = [*aliases, store_slug]
    deals: list[RawStoreDeal] = []
    seen: set[str] = set()
    for item in payload.get("items", []) or []:
        if not isinstance(item, dict):
            continue
        merchant = str(item.get("merchant_name") or "").strip()
        name = str(item.get("name") or "").strip()
        if not name or not merchant:
            continue
        if not any(_chain_alias_matches(alias, merchant) for alias in match_names):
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

    _discovery_cache: OrderedDict[str, tuple[float, list[DiscoveredStore]]] = OrderedDict()

    def __init__(
        self,
        *,
        client: httpx.AsyncClient | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 15.0,
    ) -> None:
        self._client = client or httpx.AsyncClient(transport=transport, timeout=timeout)
        self.last_warnings: list[str] = []

    async def discover_stores(self, *, zip_code: str) -> list[DiscoveredStore]:
        now = time.monotonic()
        cached = self._discovery_cache.get(zip_code)
        if cached is not None:
            created, stores = cached
            if now - created < DISCOVERY_TTL_SECONDS:
                self._discovery_cache.move_to_end(zip_code)
                return list(stores)
            self._discovery_cache.pop(zip_code, None)
        try:
            response = await self._client.get(
                FLYERS_URL,
                params={"locale": "en-us", "postal_code": zip_code},
                timeout=10.0,
            )
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload, dict):
                raise ValueError("unexpected Flipp flyers response shape")
            stores = parse_flipp_merchants(payload)
        except Exception as exc:  # noqa: BLE001 - discovery must degrade gracefully
            logger.warning("Could not discover stores for ZIP %s: %s", zip_code, _clean_error(exc))
            return []
        self._discovery_cache[zip_code] = (now, stores)
        self._discovery_cache.move_to_end(zip_code)
        while len(self._discovery_cache) > DISCOVERY_CACHE_MAX_ZIPS:
            self._discovery_cache.popitem(last=False)
        return list(stores)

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
