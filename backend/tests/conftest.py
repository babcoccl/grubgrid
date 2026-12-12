import asyncio
import os
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager

# Set before app import; real env vars outrank any developer .env file.
os.environ.update(
    APP_ENV="test",
    ALLOW_PUBLIC_REGISTRATION="true",
    COOKIE_SECURE="false",
    COOKIE_SAMESITE="lax",
    COOKIE_DOMAIN="",
)

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import make_url, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.adapters.flyers.stub import StubFlyerProvider
from app.adapters.images.stub import StubImageProvider
from app.adapters.llm.coordinator import reset_llm_coordinator
from app.adapters.llm.stub import StubLLMProvider
from app.adapters.recipes.stub import StubRecipeFetcher
from app.adapters.search.stub import StubSearchProvider
from app.adapters.storage.stub import StubStorageProvider
from app.core.config import Settings, get_settings
from app.core.database import Base, get_db
from app.core.deps import (
    default_household_profile_brief_fixture,
    default_planned_week_fixture,
    default_single_slot_fixture,
    get_flyer_provider,
    get_image_provider,
    get_llm_provider,
    get_recipe_fetcher,
    get_search_provider,
    get_session_factory,
    get_storage_provider,
)
from app.main import app
from app.planner.engine import clear_discovery_cache, clear_regeneration_history

ClientFactory = Callable[[], AbstractAsyncContextManager[AsyncClient]]

# Tests never touch the dev database: they use a sibling "<name>_test" database.
_base_url = make_url(get_settings().database_url)
TEST_DATABASE_URL = _base_url.set(database=f"{_base_url.database}_test")

# NullPool: no connection outlives the event loop of the test that opened it.
test_engine = create_async_engine(TEST_DATABASE_URL, poolclass=NullPool)
TestSession = async_sessionmaker(test_engine, expire_on_commit=False)


async def _reset_database() -> None:
    admin = create_async_engine(_base_url, poolclass=NullPool, isolation_level="AUTOCOMMIT")
    async with admin.connect() as conn:
        name = TEST_DATABASE_URL.database
        exists = await conn.scalar(
            text("SELECT 1 FROM pg_database WHERE datname = :name"), {"name": name}
        )
        if not exists:
            await conn.execute(text(f'CREATE DATABASE "{name}"'))
    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)


@pytest.fixture(scope="session", autouse=True)
def _database() -> None:
    asyncio.run(_reset_database())


async def _override_get_db() -> AsyncIterator[AsyncSession]:
    async with TestSession() as session:
        yield session


def meal_enrichment_fixture() -> dict[str, object]:
    return {
        "title": "Tacos with Plain Beef Kid Fork",
        "source_type": "text_casual",
        "prep_minutes": 10,
        "cook_minutes": 20,
        "pre_prep_notes": "Chop toppings ahead.",
        "kid_variation_notes": "Set aside plain browned beef before adding taco seasoning.",
        "tags": {
            "proteins": ["beef"],
            "cuisines": ["mexican"],
            "cooking_methods": ["stovetop"],
            "effort_level": "quick",
        },
        "allergen_flags": ["gluten"],
        "components": [
            {
                "role": "main",
                "name": "Seasoned taco beef",
                "prep_style": "from_scratch",
                "instructions": (
                    "1. Brown beef in a skillet over medium-high heat for 8 minutes, "
                    "breaking it into crumbles. 2. Stir in seasoning and simmer until "
                    "the beef reaches 160°F."
                ),
                "recipe_url": None,
            },
            {
                "role": "side",
                "name": "Frozen Spanish rice",
                "prep_style": "store_bought",
                "instructions": "Heat according to package.",
                "recipe_url": None,
            },
            {
                "role": "kid_fork",
                "name": "Plain beef tacos",
                "prep_style": "from_scratch",
                "instructions": "1. Warm the reserved plain beef and serve it in tortillas.",
                "recipe_url": None,
            },
        ],
        "ingredients": [
            {
                "display_name": "Ground beef",
                "quantity": 1,
                "unit": "lb",
                "category": "meat",
                "is_optional": False,
                "for_kid_variation": False,
            },
            {
                "display_name": "Frozen Spanish rice",
                "quantity": 1,
                "unit": "package",
                "category": "frozen",
                "is_optional": False,
                "for_kid_variation": False,
            },
        ],
    }


def extracted_deals_fixture() -> dict[str, object]:
    return {
        "deals": [
            {
                "item_name": "Chicken thighs",
                "normalized_ingredient": "chicken thighs",
                "sale_price_text": "$1.99/lb",
                "category": "meat",
                "valid_through": None,
            },
            {
                "item_name": "Broccoli crowns",
                "normalized_ingredient": "broccoli",
                "sale_price_text": "2/$4.00",
                "category": "produce",
                "valid_through": None,
            },
        ]
    }


@pytest.fixture
def llm_provider() -> StubLLMProvider:
    return StubLLMProvider(
        json_fixtures={
            "MealEnrichmentResult": meal_enrichment_fixture(),
            "ExtractedDealsResult": extracted_deals_fixture(),
            "SlimPlannedWeekDraft": default_planned_week_fixture(),
            "SlimSingleSlotProposal": default_single_slot_fixture(),
            "HouseholdProfileBrief": default_household_profile_brief_fixture(),
        }
    )


@pytest.fixture
def search_provider() -> StubSearchProvider:
    return StubSearchProvider()


@pytest.fixture
def flyer_provider() -> StubFlyerProvider:
    return StubFlyerProvider()


@pytest.fixture
def image_provider() -> StubImageProvider:
    return StubImageProvider()


@pytest.fixture
def storage_provider() -> StubStorageProvider:
    return StubStorageProvider()


@pytest.fixture
def recipe_fetcher() -> StubRecipeFetcher:
    return StubRecipeFetcher()


@pytest.fixture(autouse=True)
async def _clean_state(
    llm_provider: StubLLMProvider,
    recipe_fetcher: StubRecipeFetcher,
    flyer_provider: StubFlyerProvider,
    search_provider: StubSearchProvider,
    image_provider: StubImageProvider,
    storage_provider: StubStorageProvider,
) -> AsyncIterator[None]:
    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_session_factory] = lambda: TestSession
    app.dependency_overrides[get_llm_provider] = lambda: llm_provider
    app.dependency_overrides[get_recipe_fetcher] = lambda: recipe_fetcher
    app.dependency_overrides[get_flyer_provider] = lambda: flyer_provider
    app.dependency_overrides[get_search_provider] = lambda: search_provider
    app.dependency_overrides[get_image_provider] = lambda: image_provider
    app.dependency_overrides[get_storage_provider] = lambda: storage_provider
    reset_llm_coordinator()
    clear_discovery_cache()
    clear_regeneration_history()
    yield
    reset_llm_coordinator()
    clear_discovery_cache()
    clear_regeneration_history()
    app.dependency_overrides.clear()
    tables = ", ".join(table.name for table in Base.metadata.sorted_tables)
    async with test_engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {tables} CASCADE"))


@pytest.fixture
def settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[Settings]:
    """The live settings object; attribute changes via monkeypatch are undone per test."""
    yield get_settings()


@pytest.fixture
def client_factory() -> ClientFactory:
    """Each client has its own cookie jar, i.e. acts as a separate browser."""

    @asynccontextmanager
    async def factory() -> AsyncIterator[AsyncClient]:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
            yield c

    return factory


@pytest.fixture
async def client(client_factory: ClientFactory) -> AsyncIterator[AsyncClient]:
    async with client_factory() as c:
        yield c
