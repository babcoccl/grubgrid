from typing import TypedDict

from app.households.schemas import (
    CUISINE_LABELS,
    AppliancePresetOut,
    CartIntegrationType,
    CuisinePresetOut,
    StorePresetOut,
)
from app.households.schemas import NUTRITION_GOAL_LABELS as NUTRITION_GOAL_LABELS


class ChainMetadata(TypedDict, total=False):
    cart_integration_type: CartIntegrationType
    search_url_template: str | None
    note: str


CUISINE_CATALOG: list[CuisinePresetOut] = [
    CuisinePresetOut(slug=slug, label=label) for slug, label in CUISINE_LABELS.items()
]

APPLIANCE_CATALOG: list[AppliancePresetOut] = [
    AppliancePresetOut(slug="oven", label="Oven", category="essential"),
    AppliancePresetOut(slug="stovetop", label="Stovetop / Range", category="essential"),
    AppliancePresetOut(slug="sheet_pan", label="Sheet Pan", category="essential"),
    AppliancePresetOut(slug="microwave", label="Microwave", category="essential"),
    AppliancePresetOut(slug="air_fryer", label="Air Fryer", category="countertop"),
    AppliancePresetOut(
        slug="instant_pot", label="Instant Pot / Pressure Cooker", category="countertop"
    ),
    AppliancePresetOut(slug="slow_cooker", label="Slow Cooker / Crock-Pot", category="countertop"),
    AppliancePresetOut(slug="grill", label="Outdoor Grill", category="outdoor"),
    AppliancePresetOut(slug="smoker", label="Smoker", category="outdoor"),
    AppliancePresetOut(slug="rice_cooker", label="Rice Cooker", category="countertop"),
    AppliancePresetOut(slug="dutch_oven", label="Dutch Oven", category="cookware"),
    AppliancePresetOut(slug="skillet_cast_iron", label="Cast-Iron / Skillet", category="cookware"),
]

STORE_PRESETS: list[StorePresetOut] = [
    StorePresetOut(
        chain_slug="hannaford",
        name="Hannaford",
        is_primary_curbside=True,
        supports_flyers=True,
        search_url_template="https://www.hannaford.com/search?keyword={query}",
        note="Hannaford To Go curbside + weekly flyer",
    ),
    StorePresetOut(
        chain_slug="aldi",
        cart_integration_type="instacart_idp",
        cart_integration_enabled=True,
        name="Aldi",
        is_primary_curbside=False,
        supports_flyers=True,
        search_url_template="https://www.aldi.us/results?q={query}",
        note="Weekly finds & low-cost staples",
    ),
    StorePresetOut(
        chain_slug="trader_joes",
        name="Trader Joe's",
        is_primary_curbside=False,
        supports_flyers=False,
        search_url_template=None,
        note="In-store favorites & frozen shortcuts",
    ),
    StorePresetOut(
        chain_slug="costco",
        cart_integration_type="instacart_idp",
        cart_integration_enabled=True,
        name="Costco",
        is_primary_curbside=False,
        supports_flyers=True,
        search_url_template="https://www.costco.com/CatalogSearch?keyword={query}",
        note="Bulk pantry & family staples",
    ),
    StorePresetOut(
        chain_slug="market_basket",
        name="Market Basket",
        is_primary_curbside=False,
        supports_flyers=True,
        search_url_template=None,
        note="Strong weekly meat & produce sales",
    ),
    StorePresetOut(
        chain_slug="shaws",
        cart_integration_type="instacart_idp",
        cart_integration_enabled=True,
        name="Shaw's",
        is_primary_curbside=False,
        supports_flyers=True,
        search_url_template="https://www.shaws.com/shop/search-results.html?q={query}",
        note="Weekly flyer deals & DriveUp & Go",
    ),
    StorePresetOut(
        chain_slug="target",
        cart_integration_type="instacart_idp",
        cart_integration_enabled=True,
        name="Target",
        is_primary_curbside=False,
        supports_flyers=True,
        search_url_template="https://www.target.com/s?searchTerm={query}",
        note="Pantry & household staples",
    ),
    StorePresetOut(
        chain_slug="walmart",
        cart_integration_type="instacart_idp",
        cart_integration_enabled=True,
        name="Walmart",
        is_primary_curbside=False,
        supports_flyers=True,
        search_url_template="https://www.walmart.com/search?q={query}",
        note="Pantry & dry goods",
    ),
]

# Compact lookup keys are punctuation-insensitive (shaw's/shaws, H-E-B/heb).
KNOWN_CHAIN_METADATA: dict[str, ChainMetadata] = {
    "hannaford": {
        "cart_integration_type": "none",
        "search_url_template": "https://www.hannaford.com/search?keyword={query}",
        "note": "Hannaford To Go curbside + weekly flyer",
    },
    "aldi": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.aldi.us/results?q={query}",
        "note": "Weekly finds & low-cost staples",
    },
    "trader_joes": {
        "cart_integration_type": "none",
        "search_url_template": None,
        "note": "In-store favorites & frozen shortcuts",
    },
    "costco": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.costco.com/CatalogSearch?keyword={query}",
        "note": "Bulk pantry & family staples",
    },
    "market_basket": {
        "cart_integration_type": "none",
        "search_url_template": None,
        "note": "Strong weekly meat & produce sales",
    },
    "shaws": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.shaws.com/shop/search-results.html?q={query}",
        "note": "Weekly flyer deals & DriveUp & Go",
    },
    "target": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.target.com/s?searchTerm={query}",
        "note": "Pantry & household staples",
    },
    "walmart": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.walmart.com/search?q={query}",
        "note": "Pantry & dry goods",
    },
    "kroger": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.kroger.com/search?query={query}",
        "note": "National weekly flyer & digital coupons",
    },
    "publix": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.publix.com/search?q={query}",
        "note": "BOGO weekly flyer",
    },
    "wegmans": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://shop.wegmans.com/search?query={query}",
        "note": "Regional favorite & curbside",
    },
    "safeway": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.safeway.com/shop/search-results.html?q={query}",
        "note": "Weekly flyer & for U deals",
    },
    "heb": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.heb.com/search/?q={query}",
        "note": "Texas weekly flyer & curbside",
    },
    "meijer": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.meijer.com/shopping/search.html?q={query}",
        "note": "Weekly ad & mPerks",
    },
    "stop_and_shop": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://stopandshop.com/search?searchTerm={query}",
        "note": "Weekly circular & digital coupons",
    },
    "sprouts": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://shop.sprouts.com/search?query={query}",
        "note": "Produce-forward weekly ad",
    },
    "bjs": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.bjs.com/search?q={query}",
        "note": "Club-size grocery & household staples",
    },
    "sams_club": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://www.samsclub.com/s/{query}",
        "note": "Club-size grocery & household staples",
    },
    "shoprite": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://shop.shoprite.com/search?query={query}",
        "note": "Weekly circular & Price Plus club",
    },
    "food_lion": {
        "cart_integration_type": "instacart_idp",
        "search_url_template": "https://shop.foodlion.com/search?query={query}",
        "note": "Weekly flyer & MVP savings",
    },
}


def chain_metadata(chain_slug: str) -> ChainMetadata:
    key = chain_slug.lower().replace("_", "").replace("-", "")
    for slug, metadata in KNOWN_CHAIN_METADATA.items():
        if slug.lower().replace("_", "").replace("-", "") == key:
            return metadata
    return {}
