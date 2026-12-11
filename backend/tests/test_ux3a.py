import asyncio
import random
import time
import uuid
from datetime import UTC, date, datetime
from types import SimpleNamespace

from httpx import AsyncClient
from pydantic import BaseModel

import app.planner.engine as planner_engine
from app.adapters.recipes import ScrapedRecipe
from app.adapters.search import SearchResult, StubSearchProvider
from app.core.deps import AuthContext
from app.deals.models import StoreDeal
from app.households.models import Household, HouseholdStore
from app.meals.enrichment import PRE_PREP_PROMPT_RULE, _enrichment_user_prompt, _recipe_state
from app.meals.models import Meal
from app.meals.references import find_reference_recipes
from app.planner.engine import (
    PLANNER_SYSTEM_PROMPT,
    DiscoveryContext,
    PlannerContext,
    _favorite_weight,
    _order_favorites_for_prompt,
    _sample_deal_ingredients,
    _sample_weekly_deals,
    _weekly_prompt,
    clear_discovery_cache,
    discover_recipes,
    load_planner_context,
)
from app.planner.models import RecipeDomainCooldown
from app.shopping.models import ShoppingList


async def _register(client: AsyncClient, email: str) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "UX3 House",
        },
    )
    assert resp.status_code == 201, resp.text


async def _create_meal(client: AsyncClient, title: str = "Spaghetti & Meatballs") -> dict:
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": title,
            "auto_enrich": False,
            "components": [{"role": "main", "name": title}],
            "ingredients": [{"display_name": "Pasta", "category": "pantry"}],
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_pre_prep_prompts_restrict_notes_to_ahead_of_time_prep() -> None:
    for prompt in (
        PLANNER_SYSTEM_PROMPT,
        _enrichment_user_prompt("Spaghetti", "family dinner"),
    ):
        assert "hours-ahead or night-before" in prompt
        assert "preheating the oven" in prompt
        assert "patting meat dry" in prompt
        assert "boiling water" in prompt
        assert "set `pre_prep_notes` to null" in prompt
    assert PRE_PREP_PROMPT_RULE in PLANNER_SYSTEM_PROMPT


async def test_find_reference_recipes_deduplicates_domains_excludes_source_and_degrades() -> None:
    search = StubSearchProvider(
        [
            SearchResult(
                title="Original",
                url="https://www.budgetbytes.com/spaghetti-meatballs/",
                snippet="The source page",
            ),
            SearchResult(
                title="Budget Bytes spaghetti",
                url="https://budgetbytes.com/easy-spaghetti-meatballs/#recipe",
                snippet="A practical homemade version with sauce and meatballs.",
            ),
            SearchResult(
                title="Duplicate",
                url="https://budgetbytes.com/easy-spaghetti-meatballs",
                snippet="Duplicate normalized URL",
            ),
            SearchResult(
                title="Not HTTP",
                url="ftp://example.com/nope",
                snippet="Rejected",
            ),
            SearchResult(
                title="Simple spaghetti meatballs",
                url="https://www.allrecipes.com/recipe/123",
                snippet="Weeknight meatballs",
            ),
        ]
    )

    refs = await find_reference_recipes(
        search,  # type: ignore[arg-type]
        title="Spaghetti & Meatballs",
        exclude_url="https://www.budgetbytes.com/spaghetti-meatballs/",
    )

    assert len(refs) == 2
    assert refs[0]["domain"] == "budgetbytes.com"
    assert refs[0]["url"] == "https://budgetbytes.com/easy-spaghetti-meatballs"
    assert refs[1]["domain"] == "allrecipes.com"
    assert all(ref["url"] != "ftp://example.com/nope" for ref in refs)

    class FailingSearch:
        async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]:
            raise TimeoutError("slow search")

    assert await find_reference_recipes(FailingSearch(), title="Anything") == []  # type: ignore[arg-type]


def test_planner_schema_accepts_pre_prep_notes_alias() -> None:
    from app.planner.schemas import SlimPlannedSlotDraft

    proposal = SlimPlannedSlotDraft.model_validate(
        {
            "day_of_week": 1,
            "existing_meal_id": str(uuid.uuid4()),
            "new_meal": None,
            "reasoning_badge": "Favorite",
            "pre_prep_notes": "Thaw chicken in the fridge overnight.",
        }
    )

    assert proposal.custom_pre_prep_notes == "Thaw chicken in the fridge overnight."


def test_planner_prompt_maps_pre_prep_rule_to_schema_field() -> None:
    assert PRE_PREP_PROMPT_RULE in PLANNER_SYSTEM_PROMPT
    assert "custom_pre_prep_notes is the field that stores pre_prep_notes" in PLANNER_SYSTEM_PROMPT


async def test_reference_citation_updates_do_not_invalidate_inflight_enrichment() -> None:
    household = Household(id=uuid.uuid4(), name="Citation Race House", settings_json={})
    meal = Meal(
        id=uuid.uuid4(),
        household_id=household.id,
        title="Citation Race Meal",
        reference_recipes=[],
    )
    from tests.conftest import TestSession

    async with TestSession() as session:
        session.add(household)
        session.add(meal)
        await session.commit()
        before = await _recipe_state(session, meal)
        meal.reference_recipes = [
            {
                "title": "Similar",
                "url": "https://example.com/recipe",
                "domain": "example.com",
                "snippet": None,
            }
        ]
        after = await _recipe_state(session, meal)

    assert after == before


async def test_find_references_endpoint_persists_and_enforces_tenant_scope(
    client: AsyncClient, client_factory, search_provider: StubSearchProvider
) -> None:
    await _register(client, "references@example.com")
    meal = await _create_meal(client)
    search_provider._results = [  # noqa: SLF001
        SearchResult(
            title="Spaghetti and Meatballs Recipe",
            url="https://www.budgetbytes.com/spaghetti-meatballs",
            snippet="A family-friendly pasta dinner.",
        ),
        SearchResult(
            title="Easy Spaghetti",
            url="https://www.allrecipes.com/recipe/spaghetti",
            snippet="Simple comfort food.",
        ),
    ]

    resp = await client.post(f"/api/v1/meals/{meal['id']}/find-references")

    assert resp.status_code == 200, resp.text
    assert [ref["domain"] for ref in resp.json()["reference_recipes"]] == [
        "budgetbytes.com",
        "allrecipes.com",
    ]
    detail = (await client.get(f"/api/v1/meals/{meal['id']}")).json()
    assert len(detail["reference_recipes"]) == 2

    async with client_factory() as other_client:
        await _register(other_client, "other-references@example.com")
        cross_tenant = await other_client.post(f"/api/v1/meals/{meal['id']}/find-references")
        assert cross_tenant.status_code == 404


async def test_editing_meal_title_invalidates_stale_reference_citations(
    client: AsyncClient, search_provider: StubSearchProvider
) -> None:
    await _register(client, "stale-references@example.com")
    meal = await _create_meal(client)
    search_provider._results = [  # noqa: SLF001
        SearchResult(
            title="Spaghetti reference",
            url="https://recipes.example.com/spaghetti",
            snippet="A pasta reference",
        )
    ]
    found = await client.post(f"/api/v1/meals/{meal['id']}/find-references")
    assert found.status_code == 200, found.text
    assert len(found.json()["reference_recipes"]) == 1

    updated = await client.patch(f"/api/v1/meals/{meal['id']}", json={"title": "Chicken Soup"})

    assert updated.status_code == 200, updated.text
    assert updated.json()["reference_recipes"] == []


async def test_enrichment_populates_reference_recipes_when_search_provider_is_supplied(
    client: AsyncClient,
) -> None:
    await _register(client, "auto-references@example.com")

    resp = await client.post("/api/v1/meals", json={"raw_input": "Spaghetti & Meatballs"})

    assert resp.status_code == 201, resp.text
    detail = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert detail["enrichment_status"] == "ready"
    assert 1 <= len(detail["reference_recipes"]) <= 3
    assert detail["reference_recipes"][0]["domain"] == "recipes.example.com"


def _meal(title: str, *, rating: float = 4.0) -> Meal:
    meal = Meal(title=title, household_id=uuid.uuid4())
    meal.id = uuid.uuid4()
    meal.avg_rating = rating
    meal.last_planned_at = None
    return meal


def test_weighted_favorite_ordering_varies_and_deprioritizes_current_week() -> None:
    meals = [_meal(f"Favorite {index}") for index in range(6)]
    orders = {
        tuple(meal.title for meal in _order_favorites_for_prompt(meals, rng=random.Random(seed)))  # noqa: S311
        for seed in range(8)
    }
    assert len(orders) > 1

    current_id = meals[0].id
    fresh_rng = random.Random(1)  # noqa: S311
    current_rng = random.Random(1)  # noqa: S311
    fresh_weight = _favorite_weight(meals[0], fresh_rng, None)
    current_weight = _favorite_weight(meals[0], current_rng, {current_id})
    assert current_weight < fresh_weight


def test_deal_ingredient_sampling_varies_across_available_deals() -> None:
    deals = [
        SimpleNamespace(
            id=uuid.uuid4(),
            item_name=name,
            normalized_ingredient=name.lower(),
            category=category,
            is_featured=index == 0,
        )
        for index, (name, category) in enumerate(
            [
                ("Chicken thighs", "meat"),
                ("Broccoli", "produce"),
                ("Ground beef", "meat"),
                ("Salmon", "meat"),
                ("Peppers", "produce"),
                ("Rice", "pantry"),
            ]
        )
    ]
    samples = {
        tuple(
            _sample_deal_ingredients(deals, rng=random.Random(seed))  # type: ignore[arg-type]  # noqa: S311
        )
        for seed in range(12)
    }
    assert len(samples) > 1
    assert all(1 <= len(sample) <= 3 for sample in samples)


async def test_planner_context_samples_from_all_weekly_deals(monkeypatch) -> None:
    household = Household(
        id=uuid.uuid4(),
        name="Many Deals House",
        settings_json={},
        allergies_confirmed_at=datetime.now(UTC),
    )
    store = HouseholdStore(
        id=uuid.uuid4(), household_id=household.id, name="Hannaford", chain_slug="hannaford"
    )
    week = date(2026, 12, 6)
    deals = [
        StoreDeal(
            id=uuid.uuid4(),
            household_id=household.id,
            store_id=store.id,
            week_start_date=week,
            item_name=f"Deal {index}",
            normalized_ingredient=f"deal {index}",
            sale_price_text="$1.99/lb",
            category="meat",
            source_adapter="test",
            is_featured=False,
        )
        for index in range(30)
    ]
    from tests.conftest import TestSession

    async with TestSession() as session:
        session.add(household)
        session.add(store)
        await session.flush()
        session.add_all(deals)
        await session.commit()

        captured_sizes: list[int] = []
        original_sampler = planner_engine._sample_weekly_deals

        def spy_sampler(sample_deals, **kwargs):
            captured_sizes.append(len(sample_deals))
            return original_sampler(sample_deals, **kwargs)

        monkeypatch.setattr(planner_engine, "_sample_weekly_deals", spy_sampler)
        context = await load_planner_context(
            session,
            AuthContext(
                user_id=uuid.uuid4(),
                household_id=household.id,
                role="owner",
                email="many-deals@example.com",
                display_name="Many Deals",
            ),
            week_start_date=week,
            use_deals=True,
        )

    assert captured_sizes == [30]
    assert len(context.deals) == 15


def test_weekly_deal_slice_varies_and_stays_capped_at_fifteen() -> None:
    deals = [
        SimpleNamespace(
            id=uuid.uuid4(),
            item_name=f"Deal {index}",
            normalized_ingredient=f"deal {index}",
            category="meat" if index % 2 == 0 else "produce",
            is_featured=index < 2,
        )
        for index in range(20)
    ]

    samples = [
        _sample_weekly_deals(deals, rng=random.Random(seed))  # type: ignore[arg-type]  # noqa: S311
        for seed in range(6)
    ]

    assert all(len(sample) == 15 for sample in samples)
    assert len({tuple(deal.item_name for deal in sample) for sample in samples}) > 1
    assert all(deals[0] in sample and deals[1] in sample for sample in samples)


def test_weekly_prompt_warns_planner_to_avoid_current_week_meals() -> None:
    meal_id = uuid.uuid4()
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
    )

    prompt = _weekly_prompt(
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        planned_days=[1],
        desired_new=0,
        notes=None,
        current_meals=[(meal_id, "Taco Night", None)],
    )

    assert "[RECENTLY PLANNED OR SHOWN — CHOOSE FRESH ALTERNATIVES]" in prompt
    assert str(meal_id) in prompt
    assert "Taco Night" in prompt
    assert "choose different favorites" in prompt


class _ConcurrentFetcher:
    def __init__(self) -> None:
        self.in_flight = 0
        self.max_in_flight = 0

    async def fetch(self, url: str) -> ScrapedRecipe:
        self.in_flight += 1
        self.max_in_flight = max(self.max_in_flight, self.in_flight)
        await asyncio.sleep(0.15)
        self.in_flight -= 1
        return ScrapedRecipe(
            url=url,
            title=f"Recipe for {url.rsplit('/', 1)[-1]}",
            raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
            instructions="Cook and serve.",
        )


async def test_stage_two_fetches_distinct_domains_concurrently() -> None:
    clear_discovery_cache()
    household = Household(id=uuid.uuid4(), name="Concurrent House", settings_json={})
    context = PlannerContext(
        household=household,
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
    )
    search = StubSearchProvider(
        [
            SearchResult(title=f"Recipe {index}", url=f"https://site{index}.example.com/recipe")
            for index in range(5)
        ]
    )
    fetcher = _ConcurrentFetcher()

    started = time.perf_counter()
    discovery = await discover_recipes(
        context,
        search,  # type: ignore[arg-type]
        fetcher,  # type: ignore[arg-type]
        desired_new=2,
    )
    elapsed = time.perf_counter() - started

    assert fetcher.max_in_flight > 1
    assert elapsed < 0.65
    assert len(discovery.scraped) == 5
    clear_discovery_cache()


async def test_unfetched_same_domain_recipe_is_not_source_selectable() -> None:
    clear_discovery_cache()
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Allergy House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=["peanuts"],
        dislikes=[],
    )
    fetched_url = "https://same-site.example.com/safe-chicken"
    unfetched_url = "https://same-site.example.com/peanut-noodles"
    search = StubSearchProvider(
        [
            SearchResult(title="Safe Chicken", url=fetched_url, snippet="Chicken and rice"),
            SearchResult(
                title="Glossy Noodles",
                url=unfetched_url,
                snippet="A glossy noodle dinner",
            ),
        ]
    )

    class SingleSiteFetcher:
        async def fetch(self, url: str) -> ScrapedRecipe:
            return ScrapedRecipe(
                url=url,
                title="Safe Chicken",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
            )

    discovery = await discover_recipes(
        context,
        search,  # type: ignore[arg-type]
        SingleSiteFetcher(),  # type: ignore[arg-type]
        desired_new=2,
    )

    assert fetched_url in discovery.allowed_urls
    assert unfetched_url not in discovery.allowed_urls
    assert any(result.url == unfetched_url for result in discovery.results)
    clear_discovery_cache()


async def test_stage_two_total_ceiling_cancels_slow_fetches(monkeypatch) -> None:
    monkeypatch.setattr(planner_engine, "STAGE2_SEARCH_TIMEOUT_SECONDS", 0.2)
    monkeypatch.setattr(planner_engine, "STAGE2_TOTAL_TIMEOUT_SECONDS", 0.3)
    clear_discovery_cache()
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Timeout House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
    )

    class SlowSearch:
        async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]:
            await asyncio.sleep(0.05)
            return [SearchResult(title="Slow Recipe", url="https://slow.example.com/recipe")]

    class SlowFetcher:
        async def fetch(self, url: str) -> ScrapedRecipe:
            await asyncio.sleep(2.0)
            return ScrapedRecipe(url=url, title="Too late", raw_ingredients=["a", "b"])

    started = time.perf_counter()
    discovery = await discover_recipes(
        context,
        SlowSearch(),  # type: ignore[arg-type]
        SlowFetcher(),  # type: ignore[arg-type]
        desired_new=1,
    )
    elapsed = time.perf_counter() - started

    assert elapsed < 0.7
    assert discovery.scraped == {}
    clear_discovery_cache()


async def test_local_fetch_deadline_does_not_write_domain_cooldown(monkeypatch) -> None:
    monkeypatch.setattr(planner_engine, "DISCOVERY_FETCH_TIMEOUT_SECONDS", 0.05)
    clear_discovery_cache()
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Local Timeout House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
    )
    search = StubSearchProvider(
        [SearchResult(title="Slow Recipe", url="https://slow-deadline.example.com/recipe")]
    )

    class SlowFetcher:
        async def fetch(self, url: str) -> ScrapedRecipe:
            await asyncio.sleep(1.0)
            return ScrapedRecipe(url=url, title="Too late", raw_ingredients=["a", "b"])

    from sqlalchemy import select

    from tests.conftest import TestSession

    async with TestSession() as session:
        await discover_recipes(
            context,
            search,  # type: ignore[arg-type]
            SlowFetcher(),  # type: ignore[arg-type]
            desired_new=1,
            db=session,
        )
        cooldown = await session.scalar(
            select(RecipeDomainCooldown).where(
                RecipeDomainCooldown.domain == "slow-deadline.example.com"
            )
        )

    assert cooldown is None
    clear_discovery_cache()


class _Idea(BaseModel):
    title: str


async def test_openai_adapter_passes_temperature_when_provided() -> None:
    from tests.test_adapters import _adapter_with_outputs

    adapter, completions = _adapter_with_outputs(['{"title":"Tacos"}'])
    result = await adapter.complete_json(
        system_prompt="s",
        user_prompt="u",
        response_model=_Idea,
        temperature=0.7,
    )

    assert result.title == "Tacos"
    assert completions.calls[0]["temperature"] == 0.7


def test_standalone_shopping_list_partial_unique_index_is_declared() -> None:
    index = next(
        item
        for item in ShoppingList.__table__.indexes
        if item.name == "uq_shopping_lists_household_week_standalone"
    )
    assert index.unique is True
    assert [column.name for column in index.columns] == ["household_id", "week_start_date"]
    assert index.dialect_options["postgresql"]["where"] is not None
