from app.households.schemas import AppliancePresetOut, StorePresetOut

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
    AppliancePresetOut(
        slug="blender_food_processor", label="Blender / Food Processor", category="countertop"
    ),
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
        name="Shaw's",
        is_primary_curbside=False,
        supports_flyers=True,
        search_url_template="https://www.shaws.com/shop/search-results.html?q={query}",
        note="Weekly flyer deals & DriveUp & Go",
    ),
    StorePresetOut(
        chain_slug="target",
        name="Target",
        is_primary_curbside=False,
        supports_flyers=True,
        search_url_template="https://www.target.com/s?searchTerm={query}",
        note="Pantry & household staples",
    ),
    StorePresetOut(
        chain_slug="walmart",
        name="Walmart",
        is_primary_curbside=False,
        supports_flyers=True,
        search_url_template="https://www.walmart.com/search?q={query}",
        note="Pantry & dry goods",
    ),
]
