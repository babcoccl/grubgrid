from typing import TypedDict

from app.households.schemas import (
    CUISINE_LABELS,
    AppliancePresetOut,
    CartIntegrationType,
    CuisinePresetOut,
    RecipeSitePresetOut,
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

RECIPE_SITE_CATALOG: list[RecipeSitePresetOut] = [
    RecipeSitePresetOut(
        domain="recipetineats.com",
        name="RecipeTin Eats",
        category="quick_easy",
        category_label="Quick & Easy",
        description=(
            "Fast, foolproof everyday dinners with bold flavor and super-clear step-by-step "
            "instructions."
        ),
        vibe_tags=["balanced", "quick_weeknights", "kid_friendly"],
        cuisine_tags=["american", "asian", "italian", "mexican"],
    ),
    RecipeSitePresetOut(
        domain="damndelicious.net",
        name="Damn Delicious",
        category="quick_easy",
        category_label="Quick & Easy",
        description=(
            "Quick 30-minute weeknight dinners, sheet-pan meals, and one-pot pastas using "
            "supermarket staples."
        ),
        vibe_tags=["balanced", "quick_weeknights"],
        cuisine_tags=["american", "asian", "italian", "mexican"],
    ),
    RecipeSitePresetOut(
        domain="pinchofyum.com",
        name="Pinch of Yum",
        category="quick_easy",
        category_label="Quick & Easy",
        description=(
            "Modern, approachable weeknight meals, SOS quick dinners, and cozy bowls made for "
            "busy evenings."
        ),
        vibe_tags=["balanced", "quick_weeknights", "veggie_forward"],
        cuisine_tags=["american", "healthy_bowls", "soups_stews", "asian"],
    ),
    RecipeSitePresetOut(
        domain="gimmesomeoven.com",
        name="Gimme Some Oven",
        category="quick_easy",
        category_label="Quick & Easy",
        description=(
            "Speedy skillet dinners, fresh salads, soups, and low-ingredient weeknight shortcuts."
        ),
        vibe_tags=["balanced", "quick_weeknights"],
        cuisine_tags=["american", "mexican", "mediterranean", "soups_stews"],
    ),
    RecipeSitePresetOut(
        domain="skinnytaste.com",
        name="Skinnytaste",
        category="healthy",
        category_label="Healthy & Whole-Food",
        description=(
            "Lighter, high-protein, family-friendly versions of classic comfort foods with "
            "everyday ingredients."
        ),
        vibe_tags=["healthy", "high_protein", "lower_carb"],
        cuisine_tags=["american", "italian", "mexican", "seafood"],
    ),
    RecipeSitePresetOut(
        domain="downshiftology.com",
        name="Downshiftology",
        category="healthy",
        category_label="Healthy & Whole-Food",
        description=(
            "Clean, minimally processed, naturally gluten-free dinners built around fresh "
            "produce and lean proteins."
        ),
        vibe_tags=["healthy", "whole_foods", "high_protein", "lower_carb"],
        cuisine_tags=["healthy_bowls", "mediterranean", "seafood"],
    ),
    RecipeSitePresetOut(
        domain="loveandlemons.com",
        name="Love and Lemons",
        category="healthy",
        category_label="Healthy & Whole-Food",
        description=(
            "Bright, vegetable-forward seasonal dinners, hearty grain bowls, and fresh meatless "
            "nights."
        ),
        vibe_tags=["healthy", "veggie_forward", "whole_foods"],
        cuisine_tags=["healthy_bowls", "mediterranean", "italian", "soups_stews"],
    ),
    RecipeSitePresetOut(
        domain="minimalistbaker.com",
        name="Minimalist Baker",
        category="healthy",
        category_label="Healthy & Whole-Food",
        description=(
            "Simple, mostly plant-forward and whole-food meals using 10 ingredients or fewer, "
            "one bowl, or 30 minutes."
        ),
        vibe_tags=["healthy", "veggie_forward", "whole_foods", "quick_weeknights"],
        cuisine_tags=["healthy_bowls", "asian", "indian", "mexican"],
    ),
    RecipeSitePresetOut(
        domain="budgetbytes.com",
        name="Budget Bytes",
        category="kid_friendly",
        category_label="Kid-Friendly & Budget",
        description=(
            "Affordable, approachable family dinners designed around low-cost pantry staples "
            "and clear value."
        ),
        vibe_tags=["balanced", "budget_friendly", "quick_weeknights", "kid_friendly"],
        cuisine_tags=["american", "mexican", "italian", "soups_stews"],
    ),
    RecipeSitePresetOut(
        domain="spendwithpennies.com",
        name="Spend With Pennies",
        category="kid_friendly",
        category_label="Kid-Friendly & Budget",
        description=(
            "Classic, picky-eater-friendly comfort dinners, casseroles, and slow-cooker meals "
            "kids actually eat."
        ),
        vibe_tags=["flexible", "budget_friendly", "kid_friendly"],
        cuisine_tags=["american", "comfort", "italian", "soups_stews"],
    ),
    RecipeSitePresetOut(
        domain="natashaskitchen.com",
        name="Natasha's Kitchen",
        category="kid_friendly",
        category_label="Kid-Friendly & Budget",
        description=(
            "Crowd-pleasing family dinners—from crispy chicken and baked salmon to cozy "
            "soups—tested for real households."
        ),
        vibe_tags=["balanced", "kid_friendly"],
        cuisine_tags=["american", "seafood", "italian", "soups_stews"],
    ),
    RecipeSitePresetOut(
        domain="wellplated.com",
        name="Well Plated",
        category="kid_friendly",
        category_label="Kid-Friendly & Budget",
        description=(
            "Wholesome, budget-conscious family dinners, Instant Pot staples, and kid-approved "
            "weeknight favorites."
        ),
        vibe_tags=["healthy", "balanced", "budget_friendly", "high_protein", "kid_friendly"],
        cuisine_tags=["american", "healthy_bowls", "seafood", "soups_stews"],
    ),
    RecipeSitePresetOut(
        domain="onceuponachef.com",
        name="Once Upon a Chef",
        category="comfort_classics",
        category_label="Comfort & Chef-Tested",
        description=(
            "Chef-tested, reliable family classics—roasts, pastas, and polished weeknight mains "
            "that always turn out right."
        ),
        vibe_tags=["balanced", "flexible"],
        cuisine_tags=["american", "italian", "seafood", "comfort"],
    ),
    RecipeSitePresetOut(
        domain="smittenkitchen.com",
        name="Smitten Kitchen",
        category="comfort_classics",
        category_label="Comfort & Chef-Tested",
        description=(
            "Creative, deeply flavorful home cooking from a real home kitchen, spanning cozy "
            "stews, skillets, and mains."
        ),
        vibe_tags=["flexible", "balanced"],
        cuisine_tags=["american", "italian", "comfort", "soups_stews"],
    ),
    RecipeSitePresetOut(
        domain="halfbakedharvest.com",
        name="Half Baked Harvest",
        category="comfort_classics",
        category_label="Comfort & Chef-Tested",
        description=(
            "Rich, cozy, restaurant-style comfort dinners, skillet bakes, and bold seasonal "
            "twists for special nights."
        ),
        vibe_tags=["flexible"],
        cuisine_tags=["american", "comfort", "italian", "mexican"],
    ),
    RecipeSitePresetOut(
        domain="seriouseats.com",
        name="Serious Eats",
        category="comfort_classics",
        category_label="Comfort & Chef-Tested",
        description=(
            "Technique-driven, rigorously tested classics for cooks who want the best possible "
            "version of a dish."
        ),
        vibe_tags=["flexible", "balanced"],
        cuisine_tags=["american", "bbq_southern", "asian", "italian"],
    ),
    RecipeSitePresetOut(
        domain="sallysbakingaddiction.com",
        name="Sally's Baking Addiction",
        category="comfort_classics",
        category_label="Comfort & Chef-Tested",
        description=(
            "Reliable, from-scratch breads, pizza doughs, muffins, breakfast bakes, and family "
            "desserts tested to work every time."
        ),
        vibe_tags=["flexible", "kid_friendly"],
        cuisine_tags=["american", "comfort"],
    ),
    RecipeSitePresetOut(
        domain="thewoksoflife.com",
        name="The Woks of Life",
        category="asian",
        category_label="Asian & Pacific",
        description=(
            "Authentic and takeout-style Chinese and Asian stir-fries, noodle dishes, and "
            "family-style rice bowls."
        ),
        vibe_tags=["balanced", "quick_weeknights"],
        cuisine_tags=["asian"],
    ),
    RecipeSitePresetOut(
        domain="justonecookbook.com",
        name="Just One Cookbook",
        category="asian",
        category_label="Asian & Pacific",
        description=(
            "Approachable Japanese home cooking—teriyaki, katsu, udon, curries, and weeknight "
            "rice bowls made simple."
        ),
        vibe_tags=["balanced", "kid_friendly"],
        cuisine_tags=["japanese", "asian", "seafood"],
    ),
    RecipeSitePresetOut(
        domain="hot-thai-kitchen.com",
        name="Hot Thai Kitchen",
        category="asian",
        category_label="Asian & Pacific",
        description=(
            "Authentic yet weeknight-friendly Thai curries, stir-fries, and noodle dishes with "
            "clear ingredient swaps."
        ),
        vibe_tags=["balanced", "veggie_forward"],
        cuisine_tags=["thai", "asian"],
    ),
    RecipeSitePresetOut(
        domain="maangchi.com",
        name="Maangchi",
        category="asian",
        category_label="Asian & Pacific",
        description=(
            "Approachable Korean home-cooked favorites including bulgogi, bibimbap, savory "
            "pancakes, and comforting stews."
        ),
        vibe_tags=["balanced", "high_protein"],
        cuisine_tags=["asian", "soups_stews"],
    ),
    RecipeSitePresetOut(
        domain="themediterraneandish.com",
        name="The Mediterranean Dish",
        category="global",
        category_label="Mediterranean, Latin & Indian",
        description=(
            "Vibrant olive-oil-forward Greek and Mediterranean grilled meats, sheet-pan "
            "seafood, and fresh salads."
        ),
        vibe_tags=["healthy", "whole_foods", "veggie_forward"],
        cuisine_tags=["mediterranean", "middle_eastern", "seafood", "healthy_bowls"],
    ),
    RecipeSitePresetOut(
        domain="mexicoinmykitchen.com",
        name="Mexico in My Kitchen",
        category="global",
        category_label="Mediterranean, Latin & Indian",
        description=(
            "Traditional home-style Mexican tacos, enchiladas, stews, and salsas built on "
            "approachable ingredients."
        ),
        vibe_tags=["balanced", "flexible"],
        cuisine_tags=["mexican"],
    ),
    RecipeSitePresetOut(
        domain="indianhealthyrecipes.com",
        name="Swasthi's Recipes",
        category="global",
        category_label="Mediterranean, Latin & Indian",
        description=(
            "Family-friendly, reliably spiced Indian curries, dals, biryanis, and weeknight "
            "Instant Pot favorites."
        ),
        vibe_tags=["balanced", "healthy", "veggie_forward"],
        cuisine_tags=["indian"],
    ),
    RecipeSitePresetOut(
        domain="isabeleats.com",
        name="Isabel Eats",
        category="global",
        category_label="Mediterranean, Latin & Indian",
        description=(
            "Easy, crowd-pleasing Mexican and Tex-Mex weeknight dinners—sheet-pan fajitas, "
            "skillet bowls, and family tacos."
        ),
        vibe_tags=["balanced", "quick_weeknights", "kid_friendly"],
        cuisine_tags=["mexican"],
    ),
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
