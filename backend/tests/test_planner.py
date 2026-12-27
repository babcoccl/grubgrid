import random
import re
import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from httpx import AsyncClient

from app.adapters.llm import LLMOutputError, StubLLMProvider
from app.adapters.recipes import ScrapedRecipe, StubRecipeFetcher
from app.adapters.search import SearchResult, StubSearchProvider
from app.core.deps import AuthContext
from app.deals.service import current_week_start
from app.households.models import Household
from app.meals.models import Meal
from app.planner.engine import (
    PLANNER_SYSTEM_PROMPT,
    WEEKLY_LINEUP_MAX_TOKENS,
    DayScheduleConfig,
    DiscoveryContext,
    PlannedMeal,
    PlannerContext,
    _canonical_url_key,
    _complete_weekly_draft,
    _discovery_prompt_lines,
    _is_non_dinner_candidate,
    _is_too_similar_in_week,
    _meal_similarity_signature,
    _merge_avoid_entries,
    _pinned_days_from_notes,
    _planner_system_prompt,
    _recent_plan_avoid_entries,
    _resolve_weekly_choices,
    _resolve_with_replacements,
    _rich_search_queries,
    _search_queries,
    _selectable_favorite_count,
    _weekly_prompt,
    _with_allergy_swap_fallback,
    clear_discovery_cache,
    desired_new_count,
    discover_recipes,
)
from app.planner.models import MealPlan, MealPlanSlot
from app.planner.schemas import SlimPlannedWeekDraft, SlimSingleSlotProposal
from app.safety.allergens import AllergenAssessment, AllergenHit, PersonAllergenAlert
from tests.conftest import TestSession


async def _register(
    client: AsyncClient,
    email: str,
    *,
    confirm_allergies: bool = True,
    allergies: list[str] | None = None,
    dinners: int = 5,
) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "Planner House",
        },
    )
    assert resp.status_code == 201, resp.text
    payload = {
        "default_dinners_per_week": dinners,
        "allergies": allergies or [],
        "confirm_allergies": confirm_allergies,
    }
    resp = await client.patch("/api/v1/households/current", json=payload)
    assert resp.status_code == 200, resp.text


async def _add_meal(
    client: AsyncClient,
    title: str,
    *,
    ingredients: list[str] | None = None,
    allergen_flags: list[str] | None = None,
    protein: str = "chicken",
) -> dict:
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": title,
            "auto_enrich": False,
            "prep_minutes": 10,
            "cook_minutes": 20,
            "kid_variation_notes": "Serve a plain portion for kids.",
            "pre_prep_notes": "Prep ingredients ahead.",
            "tags": {"proteins": [protein], "cuisines": ["american"], "cooking_methods": []},
            "allergen_flags": allergen_flags or [],
            "components": [{"role": "main", "name": title}],
            "ingredients": [
                {
                    "display_name": name,
                    "category": "meat" if "chicken" in name.lower() else "pantry",
                }
                for name in (ingredients or ["Chicken"])
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _add_store_and_deal(
    client: AsyncClient,
    item_name: str = "Chicken thighs",
    *,
    valid_through: str | None = None,
) -> tuple[dict, dict]:
    resp = await client.post(
        "/api/v1/households/stores",
        json={"name": "Hannaford", "chain_slug": "hannaford"},
    )
    assert resp.status_code == 201, resp.text
    store = resp.json()
    deal_payload = {
        "store_id": store["id"],
        "item_name": item_name,
        "sale_price_text": "$1.99/lb",
        "category": "meat",
        "is_featured": True,
    }
    if valid_through is not None:
        deal_payload["valid_through"] = valid_through
    resp = await client.post("/api/v1/deals", json=deal_payload)
    assert resp.status_code == 201, resp.text
    return store, resp.json()


def _new_meal(title: str, *, url: str | None = "https://recipes.example.com/1") -> dict:
    return {
        "title": title,
        "brief_description": f"{title} with chicken, broccoli, and a simple pan sauce.",
        "source_url": url,
        "prep_minutes": 12,
        "cook_minutes": 25,
    }


def _slot(
    day: int,
    *,
    existing_meal_id: str | None = None,
    new_meal: dict | None = None,
    matched_deal_ids: list[str] | None = None,
    badge: str = "Good fit",
) -> dict:
    return {
        "day_of_week": day,
        "existing_meal_id": existing_meal_id,
        "new_meal": new_meal,
        "custom_kid_notes": None,
        "custom_pre_prep_notes": None,
        "reasoning_badge": badge,
        "matched_deal_ids": matched_deal_ids or [],
    }


def _week_fixture(
    favorite_ids: list[str],
    *,
    deal_id: str | None = None,
    new_meals: list[dict] | None = None,
) -> dict:
    new_meals = (
        new_meals
        if new_meals is not None
        else [
            _new_meal("Sheet Pan Chicken"),
            _new_meal("Chicken Rice Bowls", url="https://recipes.example.com/2"),
        ]
    )
    deal_ids = [deal_id] if deal_id else []
    slots = []
    for index, day in enumerate((1, 2, 3, 4, 5)):
        if index < 3:
            slots.append(
                _slot(
                    day,
                    existing_meal_id=favorite_ids[index % len(favorite_ids)],
                    matched_deal_ids=deal_ids if index == 0 else [],
                    badge="Family favorite on sale" if index == 0 else "Family favorite",
                )
            )
        else:
            slots.append(
                _slot(
                    day,
                    new_meal=new_meals[(index - 3) % len(new_meals)],
                    matched_deal_ids=deal_ids if index == 3 else [],
                    badge="New sale-inspired idea",
                )
            )
    return {"slots": slots}


async def _seed_favorites(client: AsyncClient, count: int = 4) -> list[dict]:
    meals = []
    for index in range(count):
        meals.append(
            await _add_meal(
                client, f"Family Favorite {index}", protein="chicken" if index % 2 == 0 else "beef"
            )
        )
    return meals


async def _generate(client: AsyncClient, payload: dict | None = None) -> dict:
    body = dict(payload or {})
    if "new_meal_ratio" not in body:
        dinners = int(body.get("dinners_count", 5))
        body["new_meal_ratio"] = round(dinners * 0.35) / dinners
    resp = await client.post("/api/v1/meal-plans/generate", json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_two_preferred_recipe_sites_split_stage_two_queries() -> None:
    household = Household(
        name="Planner House",
        settings_json={"preferred_recipe_sites": ["budgetbytes.com", "skinnytaste.com"]},
    )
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

    queries = _search_queries(context, desired_new=1)

    assert len(queries) == 2
    assert {query.split()[0] for query in queries} == {
        "(site:budgetbytes.com)",
        "(site:skinnytaste.com)",
    }
    assert queries[0].endswith("easy family weeknight dinner chicken")
    assert queries[1].endswith("easy family weeknight dinner chicken recipe")


class RecordingSearchProvider:
    def __init__(self) -> None:
        self.queries: list[str] = []

    async def search(self, query: str, *, max_results: int = 5) -> list:
        self.queries.append(query)
        return []


async def test_sale_reroll_preserves_preferred_site_queries() -> None:
    household = Household(
        name="Planner House",
        settings_json={"preferred_recipe_sites": ["budgetbytes.com"]},
    )
    deal = SimpleNamespace(
        is_featured=True,
        category="meat",
        normalized_ingredient="chicken thighs",
        item_name="Chicken thighs",
    )
    context = PlannerContext(
        household=household,
        week_start_date=date(2026, 12, 6),
        deals=[deal],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
    )
    search_provider = RecordingSearchProvider()

    await discover_recipes(
        context,
        search_provider,  # type: ignore[arg-type]
        StubRecipeFetcher(),
        desired_new=1,
        deal_focused=True,
    )

    assert len(search_provider.queries) == 2
    assert search_provider.queries[0].startswith("(site:budgetbytes.com)")
    assert all("recipe sale" not in query for query in search_provider.queries)


class StaticSearchProvider:
    def __init__(self, results: list[SearchResult]) -> None:
        self.results = results
        self.queries: list[str] = []

    async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]:
        self.queries.append(query)
        return self.results


def _unit_context(household_id: uuid.UUID, allergies: list[str] | None = None) -> PlannerContext:
    household = Household(id=household_id, name="Unit House", settings_json={})
    return PlannerContext(
        household=household,
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=allergies or [],
        dislikes=[],
    )


async def test_discovery_scrape_stage_hard_blocks_scraped_raw_allergen() -> None:
    context = _unit_context(uuid.uuid4(), allergies=["peanuts"])
    url = "https://recipes.example.com/peanut-stew"
    search = StaticSearchProvider(
        [SearchResult(title="Safe sounding stew", url=url, snippet="A family dinner")]
    )

    discovery = await discover_recipes(
        context,
        search,  # type: ignore[arg-type]
        StubRecipeFetcher(
            {
                url: ScrapedRecipe(
                    url=url,
                    title="Safe sounding stew",
                    raw_ingredients=["1 cup peanut butter", "2 cups rice"],
                    instructions="Cook and serve.",
                )
            }
        ),
        desired_new=1,
    )

    assert discovery.scraped == {}
    assert discovery.results == []
    assert discovery.allowed_urls == set()
    clear_discovery_cache()


async def test_discovery_cache_isolated_by_household_and_safety_inputs() -> None:
    clear_discovery_cache()
    first = uuid.uuid4()
    second = uuid.uuid4()
    url = "https://recipes.example.com/chicken-rice"
    search = StaticSearchProvider(
        [SearchResult(title="Chicken rice", url=url, snippet="A safe chicken dinner")]
    )
    try:
        first_context = _unit_context(first)
        await discover_recipes(
            first_context,
            search,
            StubRecipeFetcher(),
            desired_new=1,  # type: ignore[arg-type]
        )
        calls_after_first = len(search.queries)
        await discover_recipes(
            first_context,
            search,
            StubRecipeFetcher(),
            desired_new=1,  # type: ignore[arg-type]
        )
        assert len(search.queries) == calls_after_first

        await discover_recipes(
            _unit_context(second),
            search,
            StubRecipeFetcher(),
            desired_new=1,  # type: ignore[arg-type]
        )
        assert len(search.queries) > calls_after_first

        calls_after_second_household = len(search.queries)
        await discover_recipes(
            _unit_context(first, allergies=["peanuts"]),
            search,
            StubRecipeFetcher(),  # type: ignore[arg-type]
            desired_new=1,
        )
        assert len(search.queries) > calls_after_second_household
    finally:
        clear_discovery_cache()


async def test_generate_requires_confirmed_allergies(client: AsyncClient) -> None:
    await _register(client, "gate@example.com", confirm_allergies=False)
    resp = await client.post("/api/v1/meal-plans/generate", json={})
    assert resp.status_code == 400
    assert "Confirm household allergies" in resp.json()["detail"]


async def test_generate_weekly_plan_mixes_favorites_candidates_overrides_and_deals(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "generate@example.com")
    favorites = await _seed_favorites(client)
    _store, deal = await _add_store_and_deal(client)
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        _week_fixture([meal["id"] for meal in favorites], deal_id=deal["id"]),
    )

    plan = await _generate(client, {"slot_overrides": {"0": "leftovers", "6": "eat_out"}})
    assert plan["status"] == "draft"
    assert len(plan["slots"]) == 7
    by_day = {slot["day_of_week"]: slot for slot in plan["slots"]}
    assert by_day[0]["slot_type"] == "leftovers"
    assert by_day[6]["slot_type"] == "eat_out"
    planned = [slot for day, slot in by_day.items() if day in {1, 2, 3, 4, 5}]
    assert all(slot["slot_type"] == "planned_meal" for slot in planned)
    assert {slot["meal"]["status"] for slot in planned} == {"active", "candidate"}
    candidates = [slot["meal"] for slot in planned if slot["meal"]["status"] == "candidate"]
    assert len(candidates) == 2
    assert candidates[0]["ingredient_count"] == 0
    assert candidates[0]["enrichment_status"] == "pending"
    assert candidates[0]["kid_variation_notes"] is None
    active_meals = [slot["meal"] for slot in planned if slot["meal"]["status"] == "active"]
    assert active_meals
    assert all(meal["recipe_summary"] for meal in active_meals)
    assert by_day[1]["matched_deals"][0]["id"] == deal["id"]
    assert by_day[1]["matched_deals"][0]["store_name"] == "Hannaford"
    assert plan["generation_summary"]["dinners_requested"] == 5
    assert plan["generation_summary"]["favorites_count"] == 3
    assert plan["generation_summary"]["new_meals_count"] == 2
    assert plan["generation_summary"]["deals_considered"] == 1
    planner_calls = [
        call
        for call in llm_provider.calls
        if "fast weekly dinner lineup planner" in call["system_prompt"]
    ]
    assert planner_calls
    assert all(call["temperature"] == 0.85 for call in planner_calls)
    assert all(call["presence_penalty"] == 0.35 for call in planner_calls)
    assert all(call["top_p"] == 0.92 for call in planner_calls)

    current = await client.get("/api/v1/meal-plans/current")
    assert current.status_code == 200
    assert current.json()["plan"]["id"] == plan["id"]
    summaries = await client.get("/api/v1/meal-plans")
    assert summaries.status_code == 200
    assert summaries.json()[0]["planned_dinner_count"] == 5


async def test_expired_deals_are_not_matched_after_valid_through(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "expiring-deal@example.com", dinners=2)
    favorites = await _seed_favorites(client, 2)
    week = current_week_start("America/New_York")
    valid_through = (week + timedelta(days=1)).isoformat()
    _store, deal = await _add_store_and_deal(client, valid_through=valid_through)
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {
            "slots": [
                _slot(
                    1,
                    existing_meal_id=favorites[0]["id"],
                    matched_deal_ids=[deal["id"]],
                ),
                _slot(
                    2,
                    existing_meal_id=favorites[1]["id"],
                    matched_deal_ids=[deal["id"]],
                ),
            ]
        },
    )

    plan = await _generate(client, {"dinners_count": 2})
    by_day = {slot["day_of_week"]: slot for slot in plan["slots"]}
    assert [item["id"] for item in by_day[1]["matched_deals"]] == [deal["id"]]
    assert by_day[2]["matched_deals"] == []


async def test_allergy_gate_filters_corpus_and_drops_allergenic_ai_meal(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "allergy@example.com", allergies=["peanuts"], dinners=2)
    unsafe = await _add_meal(
        client, "Peanut noodles", ingredients=["Peanut butter"], protein="peanut"
    )
    safe_one = await _add_meal(client, "Safe chicken")
    safe_two = await _add_meal(client, "Safe beef", protein="beef")
    allergenic_new = _new_meal("Peanut chicken")
    allergenic_new["brief_description"] = "Peanut butter chicken with noodles."
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {
            "slots": [
                _slot(1, existing_meal_id=unsafe["id"]),
                _slot(2, new_meal=allergenic_new),
            ]
        },
    )

    plan = await _generate(client, {"dinners_count": 2})
    titles = [slot["meal"]["title"] for slot in plan["slots"] if slot["meal"]]
    assert "Peanut noodles" not in titles
    assert "Peanut chicken" not in titles
    assert len(titles) == 2
    assert "Stub Recipe" in titles
    assert len({safe_one["title"], safe_two["title"]}.intersection(titles)) == 1
    warnings = plan["generation_summary"]["warnings"]
    assert any("conflicts with household allergies" in warning for warning in warnings)


async def test_hallucinated_new_meal_url_is_stripped(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "hallucinated@example.com", dinners=1)
    favorites = await _seed_favorites(client, 1)
    hallucinated = _new_meal("Hallucinated URL Meal", url="https://made-up.example.com/nope")
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {"slots": [_slot(1, new_meal=hallucinated), _slot(2, existing_meal_id=favorites[0]["id"])]},
    )
    plan = await _generate(client, {"dinners_count": 1, "new_meal_ratio": 1.0})
    slot = next(slot for slot in plan["slots"] if slot["day_of_week"] == 1)
    assert slot["meal"]["title"] == "Hallucinated URL Meal"
    assert slot["meal"]["source_url"] is None


async def test_llm_failure_preserves_existing_plan_and_empty_search_still_plans(
    client: AsyncClient,
    llm_provider: StubLLMProvider,
    search_provider: StubSearchProvider,
) -> None:
    await _register(client, "resilience@example.com")
    favorites = await _seed_favorites(client)
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", _week_fixture([meal["id"] for meal in favorites])
    )
    search_provider._results = []  # noqa: SLF001 - offline resilience fixture
    first = await _generate(client)
    assert len(first["slots"]) == 7

    llm_provider.error = LLMOutputError("invalid json")
    resp = await client.post("/api/v1/meal-plans/generate", json={})
    assert resp.status_code == 502
    current = (await client.get("/api/v1/meal-plans/current")).json()["plan"]
    assert current["id"] == first["id"]
    assert len(current["slots"]) == 7
    assert sum(slot["meal_id"] is not None for slot in current["slots"]) == 5


async def test_empty_replacement_preserves_existing_week(
    client: AsyncClient,
    llm_provider: StubLLMProvider,
    search_provider: StubSearchProvider,
) -> None:
    await _register(client, "empty-replacement@example.com")
    favorites = [
        await _add_meal(
            client,
            f"Peanut chicken {index}",
            ingredients=["Peanut butter"],
            protein="peanut",
        )
        for index in range(5)
    ]
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {"slots": [_slot(day, existing_meal_id=favorites[day - 1]["id"]) for day in range(1, 6)]},
    )
    first = await _generate(client)
    before = {
        slot["day_of_week"]: (slot["id"], slot["meal_id"])
        for slot in first["slots"]
        if slot["meal_id"] is not None
    }
    assert len(before) == 5

    resp = await client.patch("/api/v1/households/current", json={"allergies": ["peanuts"]})
    assert resp.status_code == 200, resp.text
    llm_provider.set_json_fixture("SlimPlannedWeekDraft", {"slots": []})
    search_provider._results = []  # noqa: SLF001 - offline resilience fixture
    resp = await client.post(
        "/api/v1/meal-plans/generate",
        json={"replace_locked": True, "avoid_current_plan": False},
    )
    assert resp.status_code == 409, resp.text
    assert "existing week was left unchanged" in resp.json()["detail"]

    current = (await client.get("/api/v1/meal-plans/current")).json()["plan"]
    assert current["id"] == first["id"]
    assert current["status"] == first["status"]
    after = {
        slot["day_of_week"]: (slot["id"], slot["meal_id"])
        for slot in current["slots"]
        if slot["meal_id"] is not None
    }
    assert after == before


async def test_single_night_reroll_changes_only_target_and_locked_plan_allows_edit(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "reroll@example.com")
    favorites = await _seed_favorites(client)
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", _week_fixture([meal["id"] for meal in favorites])
    )
    plan = await _generate(client)
    target = next(slot for slot in plan["slots"] if slot["slot_type"] == "planned_meal")
    before = {slot["id"]: slot["meal_id"] for slot in plan["slots"]}

    llm_provider.set_json_fixture(
        "SlimSingleSlotProposal",
        {
            "existing_meal_id": None,
            "new_meal": _new_meal("Rerolled Salmon", url="https://recipes.example.com/1"),
            "custom_kid_notes": "Plain salmon portion.",
            "custom_pre_prep_notes": "Thaw salmon in the morning. Preheat oven to 400°F.",
            "reasoning_badge": "Fresh reroll",
            "matched_deal_ids": [],
        },
    )
    resp = await client.post(
        f"/api/v1/meal-plans/{plan['id']}/slots/{target['id']}/reroll",
        json={"mode": "new"},
    )
    assert resp.status_code == 200, resp.text
    rerolled = resp.json()
    assert rerolled["id"] == target["id"]
    assert rerolled["meal"]["title"] == "Rerolled Salmon"
    assert rerolled["custom_kid_notes"] == "Plain salmon portion."
    assert rerolled["custom_pre_prep_notes"] == "Thaw salmon in the morning."

    after = (await client.get("/api/v1/meal-plans/current")).json()["plan"]
    for slot in after["slots"]:
        if slot["id"] == target["id"]:
            continue
        assert slot["meal_id"] == before[slot["id"]]

    assert (await client.post(f"/api/v1/meal-plans/{plan['id']}/lock")).status_code == 200
    locked_reroll = await client.post(
        f"/api/v1/meal-plans/{plan['id']}/slots/{target['id']}/reroll", json={}
    )
    assert locked_reroll.status_code == 200, locked_reroll.text


async def test_reroll_modes_reject_wrong_proposal_type(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "reroll-modes@example.com")
    favorites = await _seed_favorites(client, 4)
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", _week_fixture([meal["id"] for meal in favorites])
    )
    plan = await _generate(client)
    target = next(slot for slot in plan["slots"] if slot["day_of_week"] == 1)

    llm_provider.set_json_fixture(
        "SlimSingleSlotProposal",
        {
            "existing_meal_id": favorites[3]["id"],
            "new_meal": None,
            "custom_kid_notes": None,
            "custom_pre_prep_notes": None,
            "reasoning_badge": "Wrong type",
            "matched_deal_ids": [],
        },
    )
    resp = await client.post(
        f"/api/v1/meal-plans/{plan['id']}/slots/{target['id']}/reroll",
        json={"mode": "new"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["slot_type"] == "planned_meal"
    assert resp.json()["meal"]["title"] == "Stub Recipe"
    detail = await client.get(f"/api/v1/meals/{resp.json()['meal_id']}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["enrichment_status"] in {"pending", "ready", "failed"}

    llm_provider.set_json_fixture(
        "SlimSingleSlotProposal",
        {
            "existing_meal_id": None,
            "new_meal": _new_meal("Mode Mismatch Soup", url="https://recipes.example.com/1"),
            "custom_kid_notes": None,
            "custom_pre_prep_notes": None,
            "reasoning_badge": "Wrong type",
            "matched_deal_ids": [],
        },
    )
    resp = await client.post(
        f"/api/v1/meal-plans/{plan['id']}/slots/{target['id']}/reroll",
        json={"mode": "favorite"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["slot_type"] == "planned_meal"
    assert resp.json()["meal"]["status"] == "active"
    assert resp.json()["meal"]["title"] != "Mode Mismatch Soup"


async def test_manual_slot_edit_assigns_clears_and_switches_type(client: AsyncClient) -> None:
    await _register(client, "edit@example.com")
    favorite = await _add_meal(client, "Editable favorite")
    extra = await _add_meal(client, "Extra favorite")
    plan = await _generate(client, {"dinners_count": 1})
    slot = next(slot for slot in plan["slots"] if slot["day_of_week"] == 1)

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={
            "meal_id": extra["id"],
            "custom_kid_notes": "No sauce for kids.",
            "custom_pre_prep_notes": "Marinate tonight. Pat chicken dry.",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["meal_id"] == extra["id"]
    assert body["custom_kid_notes"] == "No sauce for kids."
    assert body["custom_pre_prep_notes"] == "Marinate tonight."

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={"meal_id": favorite["id"]},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["meal_id"] == favorite["id"]
    assert body["custom_kid_notes"] is None
    assert body["custom_pre_prep_notes"] is None
    assert body["reasoning_badge"] is None
    assert body["matched_deals"] == []

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={
            "custom_kid_notes": "No sauce for kids.",
            "custom_pre_prep_notes": "Marinate tonight.",
        },
    )
    assert resp.status_code == 200
    assert resp.json()["custom_kid_notes"] == "No sauce for kids."
    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={"custom_kid_notes": None, "custom_pre_prep_notes": None},
    )
    assert resp.status_code == 200
    assert resp.json()["custom_kid_notes"] is None
    assert resp.json()["custom_pre_prep_notes"] is None

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}", json={"slot_type": "leftovers"}
    )
    assert resp.status_code == 200
    assert resp.json()["slot_type"] == "leftovers"
    assert resp.json()["meal_id"] is None
    assert resp.json()["matched_deals"] == []

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={"slot_type": "planned_meal", "meal_id": favorite["id"]},
    )
    assert resp.status_code == 200
    assert resp.json()["slot_type"] == "planned_meal"
    assert resp.json()["meal_id"] == favorite["id"]


async def test_skip_undo_restore_preserves_slot_details(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "undo-restore@example.com")
    favorites = await _seed_favorites(client)
    _store, deal = await _add_store_and_deal(client)
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        _week_fixture([meal["id"] for meal in favorites], deal_id=deal["id"]),
    )
    plan = await _generate(client, {"dinners_count": 1})
    slot = next(slot for slot in plan["slots"] if slot["day_of_week"] == 1)
    assert [item["id"] for item in slot["matched_deals"]] == [deal["id"]]

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={
            "custom_kid_notes": "Serve sauce on the side.",
            "custom_pre_prep_notes": "Thaw chicken overnight.",
        },
    )
    assert resp.status_code == 200, resp.text
    slot = resp.json()

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={"slot_type": "skip"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["matched_deals"] == []

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={
            "slot_type": "planned_meal",
            "meal_id": slot["meal_id"],
            "custom_kid_notes": slot["custom_kid_notes"],
            "custom_pre_prep_notes": slot["custom_pre_prep_notes"],
            "reasoning_badge": slot["reasoning_badge"],
            "matched_deal_ids": [deal["id"]],
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["meal_id"] == slot["meal_id"]
    assert body["custom_kid_notes"] == "Serve sauce on the side."
    assert body["custom_pre_prep_notes"] == "Thaw chicken overnight."
    assert body["reasoning_badge"] == slot["reasoning_badge"]
    assert [item["id"] for item in body["matched_deals"]] == [deal["id"]]

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={"matched_deal_ids": [str(uuid.uuid4())]},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["matched_deals"] == []


async def test_manual_slot_edit_rejects_hard_allergen_meal(client: AsyncClient) -> None:
    await _register(client, "hard-allergen-edit@example.com", allergies=["peanut"], dinners=1)
    hard_meal = await _add_meal(client, "Peanut noodles", ingredients=["Peanut butter"])
    safe_meal = await _add_meal(client, "Safe chicken", ingredients=["Chicken"])
    plan = await _generate(client, {"dinners_count": 1})
    slot = plan["slots"][0]
    original_meal_id = slot["meal_id"]

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={"meal_id": hard_meal["id"]},
    )
    assert resp.status_code == 400
    assert resp.json()["detail"] == (
        "This meal conflicts with a household allergen and cannot be planned."
    )
    unchanged = await client.get("/api/v1/meal-plans/current")
    unchanged_slot = unchanged.json()["plan"]["slots"][0]
    assert unchanged_slot["meal_id"] == original_meal_id

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={"meal_id": safe_meal["id"]},
    )
    assert resp.status_code == 200, resp.text


async def test_manual_slot_edit_allows_non_blocking_person_allergen(client: AsyncClient) -> None:
    await _register(client, "soft-allergen-edit@example.com", allergies=[], dinners=1)
    resp = await client.post(
        "/api/v1/households/people",
        json={"name": "Emma", "role": "kid", "allergies": ["milk"], "block_household_plan": False},
    )
    assert resp.status_code == 201, resp.text
    dairy_meal = await _add_meal(client, "Cheesy pasta", ingredients=["Cheddar cheese"])
    plan = await _generate(client, {"dinners_count": 1})
    slot = plan["slots"][0]

    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
        json={"meal_id": dairy_meal["id"]},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["meal_id"] == dairy_meal["id"]


async def test_multi_week_regeneration_avoid_list_keeps_prior_titles(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "multiweek-variety@example.com", dinners=1)

    def weekly_fixture(title: str, url: str) -> dict:
        return {"slots": [_slot(1, new_meal=_new_meal(title, url=url))]}

    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", weekly_fixture("Week One Meal", "https://recipes.example.com/w1")
    )
    first = await _generate(client, {"dinners_count": 1, "new_meal_ratio": 1.0})
    first_slot = next(slot for slot in first["slots"] if slot["day_of_week"] == 1)
    assert first_slot["meal"]["title"] == "Week One Meal"
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", weekly_fixture("Week Two Meal", "https://recipes.example.com/w2")
    )
    await _generate(client, {"dinners_count": 1, "new_meal_ratio": 1.0})
    second_prompt = [
        call["user_prompt"] for call in llm_provider.calls if "[WEEK NOTES]" in call["user_prompt"]
    ][-1]
    assert "Week One Meal" in second_prompt

    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", weekly_fixture("Week Three Meal", "https://recipes.example.com/w3")
    )
    await _generate(client, {"dinners_count": 1, "new_meal_ratio": 1.0})
    third_prompt = [
        call["user_prompt"] for call in llm_provider.calls if "[WEEK NOTES]" in call["user_prompt"]
    ][-1]
    assert "Week One Meal" in third_prompt
    assert "Week Two Meal" in third_prompt
    assert third_prompt.index("[RECENTLY PLANNED OR SHOWN") < third_prompt.index("Week One Meal")


async def test_selectable_favorite_count_excludes_duplicate_titles_and_urls() -> None:
    shared_url = "https://recipes.example.com/shared"

    def favorite(title: str, source_url: str | None = None) -> Meal:
        return Meal(
            id=uuid.uuid4(),
            household_id=uuid.uuid4(),
            title=title,
            source_url=source_url,
            tags={},
            allergen_flags=[],
        )

    meals = [
        favorite("First", shared_url),
        favorite("Second", shared_url),
        favorite("First", "https://recipes.example.com/other"),
        favorite("Third"),
    ]

    assert _selectable_favorite_count(meals) == 2
    duplicate_pair_count = _selectable_favorite_count(meals[:2])
    assert duplicate_pair_count == 1
    assert desired_new_count(2, 0.0, duplicate_pair_count) == 1


def test_favorites_only_week_accounts_for_the_noodle_cap() -> None:
    favorites = [_unit_favorite("Beef Pasta"), _unit_favorite("Shrimp Dinner")]
    favorites[1].tags = {"summary": "Served over linguine"}
    assert desired_new_count(2, 0, _selectable_favorite_count(favorites)) == 1


@pytest.mark.parametrize("desired_new", [0, 1])
async def test_shared_url_does_not_waste_the_only_noodle_slot(desired_new: int) -> None:
    pasta, fish, udon = map(_unit_favorite, ["Beef Pasta", "Roast Cod", "Shrimp Udon"])
    pasta.source_url = fish.source_url = "https://recipes.example.com/shared"
    context = _unit_context(uuid.uuid4())
    context.eligible_favorites.extend([pasta, fish, udon])
    assert _selectable_favorite_count(context.eligible_favorites) == 2
    slots = [
        _slot(1, existing_meal_id=str(pasta.id)),
        _slot(2, existing_meal_id=str(udon.id)),
    ]
    if desired_new:
        slots.append(_slot(3, new_meal=_new_meal("Lamb Stew", url=None)))
    draft = SlimPlannedWeekDraft.model_validate({"slots": slots})
    llm = _SequenceLLM()
    choices, _, favorites, new = await _resolve_with_replacements(
        draft,
        llm,
        context,
        DiscoveryContext([], {}, set()),
        [slot.day_of_week for slot in draft.slots],
        desired_new,
        desired_new / len(slots),
        None,
        None,
    )
    assert (favorites, new) == (2, desired_new)
    assert {choice.meal_id for choice in choices.values() if choice.meal_id} == {fish.id, udon.id}
    assert not llm.calls


def test_canonical_url_key_tolerates_malformed_brackets() -> None:
    assert _canonical_url_key("https://[broken") == "https://[broken"


def test_canonical_url_key_preserves_case_sensitive_path_and_query() -> None:
    assert _canonical_url_key("HTTPS://RECIPES.EXAMPLE.com/Dinner") == _canonical_url_key(
        "https://recipes.example.com/Dinner"
    )
    assert _canonical_url_key("https://recipes.example.com/Dinner") != _canonical_url_key(
        "https://recipes.example.com/dinner"
    )
    assert _canonical_url_key("https://recipes.example.com/dinner?A=1") != _canonical_url_key(
        "https://recipes.example.com/dinner?a=1"
    )
    assert _canonical_url_key("https://recipes.example.com/dinner/") == _canonical_url_key(
        "https://recipes.example.com/dinner"
    )
    assert _canonical_url_key("https://recipes.example.com/dinner;v=1") != _canonical_url_key(
        "https://recipes.example.com/dinner;v=2"
    )


def test_avoid_merge_keeps_regeneration_ring_within_cap() -> None:
    current = [(uuid.uuid4(), f"Current {index}", None) for index in range(5)]
    ring = [(uuid.uuid4(), f"Ring {index}", None) for index in range(5)]
    recent = [(uuid.uuid4(), f"Recent {index}", None) for index in range(42)]

    merged = _merge_avoid_entries(current, ring, recent)

    assert len(merged) == 45
    assert [title for _meal_id, title, _url in merged].count("Ring 0") == 1
    assert {title for _meal_id, title, _url in merged} >= {f"Ring {index}" for index in range(5)}


def test_avoid_merge_keeps_distinct_urls_for_shared_titles() -> None:
    first = (uuid.uuid4(), "Shared Dinner", "https://recipes.example.com/one")
    second = (uuid.uuid4(), "Shared Dinner", "https://recipes.example.com/two")

    merged = _merge_avoid_entries([first, second])

    assert merged == [first, second]


def test_avoid_merge_dedupes_same_title_and_url_across_meal_records() -> None:
    shared_url = "https://recipes.example.com/shared"
    first = (uuid.uuid4(), "Shared Dinner", shared_url)
    second = (uuid.uuid4(), "Shared Dinner", shared_url)

    merged = _merge_avoid_entries([first, second])

    assert merged == [first]


async def test_regeneration_replaces_avoided_repeat_choice(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "avoided-repeat@example.com", dinners=1)
    repeated = await _add_meal(client, "Repeated Chicken")
    alternative = await _add_meal(client, "Alternative Chicken")
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {"slots": [_slot(1, existing_meal_id=repeated["id"])]},
    )

    first = await _generate(client, {"dinners_count": 1})
    second = await _generate(client, {"dinners_count": 1})

    first_slot = next(slot for slot in first["slots"] if slot["day_of_week"] == 1)
    second_slot = next(slot for slot in second["slots"] if slot["day_of_week"] == 1)
    assert first_slot["meal_id"] == repeated["id"]
    assert second_slot["meal_id"] == alternative["id"]


def test_regeneration_keeps_avoided_new_meal_when_no_alternative_exists() -> None:
    context = _unit_context(uuid.uuid4())
    repeated_new = _new_meal("Repeated Discovery", url="https://recipes.example.com/repeated")
    draft = SlimPlannedWeekDraft.model_validate({"slots": [_slot(1, new_meal=repeated_new)]})

    choices, warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1],
        avoid_entries=[(uuid.uuid4(), "Repeated Discovery", None)],
    )

    assert choices[1].slot_type == "planned_meal"
    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Repeated Discovery"
    assert "no fresh alternative" not in " ".join(warnings)


def test_avoided_favorite_prefers_distinct_discovery_over_repeat_fallback() -> None:
    context = _unit_context(uuid.uuid4())
    repeated = Meal(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        title="Repeated Favorite",
        tags={},
        allergen_flags=[],
    )
    context.eligible_favorites.append(repeated)
    distinct_url = "https://recipes.example.com/fresh-web"
    discovery = DiscoveryContext(
        results=[
            SearchResult(
                title="Fresh Web Dinner",
                url=distinct_url,
                snippet="Chicken and rice with vegetables.",
            )
        ],
        scraped={
            distinct_url: ScrapedRecipe(
                url=distinct_url,
                title="Fresh Web Dinner",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
                prep_minutes=10,
                cook_minutes=25,
            )
        },
        allowed_urls={distinct_url},
    )
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, existing_meal_id=str(repeated.id))]}
    )

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        discovery,
        [1],
        avoid_entries=[(repeated.id, "Repeated Favorite", None)],
    )

    assert choices[1].slot_type == "planned_meal"
    assert choices[1].meal_id is None
    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Fresh Web Dinner"


def test_avoided_favorite_title_uses_alternative_favorite() -> None:
    context = _unit_context(uuid.uuid4())
    repeated = Meal(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        title="Repeated Favorite",
        tags={},
        allergen_flags=[],
    )
    alternative = Meal(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        title="Alternative Favorite",
        tags={},
        allergen_flags=[],
    )
    context.eligible_favorites.extend([repeated, alternative])
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, existing_meal_id=str(repeated.id))]}
    )

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1],
        avoid_entries=[(uuid.uuid4(), "Repeated Favorite", None)],
    )

    assert choices[1].meal_id == alternative.id


def test_web_fallback_collision_reassigns_later_slot_without_duplicate() -> None:
    context = _unit_context(uuid.uuid4())
    repeated = Meal(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        title="Repeated Favorite",
        tags={},
        allergen_flags=[],
    )
    context.eligible_favorites.append(repeated)
    repeated_new = _new_meal("Repeated Favorite", url="https://recipes.example.com/repeated")
    later_new = _new_meal("Later Web Dinner", url="https://recipes.example.com/later-web")
    later_url = "https://recipes.example.com/later-web"
    safe_url = "https://recipes.example.com/safe-web"
    discovery = DiscoveryContext(
        results=[
            SearchResult(title="Later Web Dinner", url=later_url, snippet="A future collision."),
            SearchResult(title="Safe Web Dinner", url=safe_url, snippet="Chicken and rice."),
        ],
        scraped={
            later_url: ScrapedRecipe(
                url=later_url,
                title="Later Web Dinner",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
                prep_minutes=10,
                cook_minutes=25,
            ),
            safe_url: ScrapedRecipe(
                url=safe_url,
                title="Safe Web Dinner",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
                prep_minutes=10,
                cook_minutes=25,
            ),
        },
        allowed_urls={later_url, safe_url},
    )
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(1, existing_meal_id=str(repeated.id)),
                _slot(2, new_meal=repeated_new),
                _slot(3, new_meal=later_new),
            ]
        }
    )

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft, context, discovery, [1, 2, 3]
    )

    assert choices[2].new_meal is not None
    assert choices[2].new_meal.title == "Later Web Dinner"
    assert choices[3].new_meal is not None
    assert choices[3].new_meal.title == "Safe Web Dinner"


def test_duplicate_favorite_title_uses_distinct_alternative() -> None:
    context = _unit_context(uuid.uuid4())

    def favorite(title: str) -> Meal:
        return Meal(
            id=uuid.uuid4(),
            household_id=uuid.uuid4(),
            title=title,
            tags={},
            allergen_flags=[],
        )

    first = favorite("Shared Title")
    duplicate = favorite("Shared Title")
    alternative = favorite("Alternative Favorite")
    context.eligible_favorites.extend([first, duplicate, alternative])
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(1, existing_meal_id=str(first.id)),
                _slot(2, existing_meal_id=str(duplicate.id)),
            ]
        }
    )

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1, 2],
    )

    assert choices[1].meal_id == first.id
    assert choices[2].meal_id == alternative.id


def test_duplicate_favorite_title_uses_web_when_no_distinct_favorite() -> None:
    context = _unit_context(uuid.uuid4())

    def favorite(title: str) -> Meal:
        return Meal(
            id=uuid.uuid4(),
            household_id=uuid.uuid4(),
            title=title,
            tags={},
            allergen_flags=[],
        )

    first = favorite("Shared Title")
    duplicate = favorite("Shared Title")
    context.eligible_favorites.extend([first, duplicate])
    fresh_url = "https://recipes.example.com/fresh-web"
    discovery = DiscoveryContext(
        results=[
            SearchResult(
                title="Fresh Web Dinner",
                url=fresh_url,
                snippet="Chicken and rice with vegetables.",
            )
        ],
        scraped={
            fresh_url: ScrapedRecipe(
                url=fresh_url,
                title="Fresh Web Dinner",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
                prep_minutes=10,
                cook_minutes=25,
            )
        },
        allowed_urls={fresh_url},
    )
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(1, existing_meal_id=str(first.id)),
                _slot(2, existing_meal_id=str(duplicate.id)),
            ]
        }
    )

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft, context, discovery, [1, 2]
    )

    assert choices[1].meal_id == first.id
    assert choices[2].meal_id is None
    assert choices[2].new_meal is not None
    assert choices[2].new_meal.title == "Fresh Web Dinner"


def test_scraped_fallback_skips_avoided_source_url_when_renamed() -> None:
    context = _unit_context(uuid.uuid4())
    repeated_url = "https://recipes.example.com/repeated-source"
    distinct_url = "https://recipes.example.com/distinct-source"
    repeated = Meal(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        title="Repeated Favorite",
        source_url=repeated_url,
        tags={},
        allergen_flags=[],
    )
    context.eligible_favorites.append(repeated)
    discovery = DiscoveryContext(
        results=[
            SearchResult(
                title="Renamed Favorite",
                url=repeated_url,
                snippet="The same recipe under another title.",
            ),
            SearchResult(
                title="Distinct Web Dinner",
                url=distinct_url,
                snippet="A genuinely different chicken dinner.",
            ),
        ],
        scraped={
            repeated_url: ScrapedRecipe(
                url=repeated_url,
                title="Renamed Favorite",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
                prep_minutes=10,
                cook_minutes=25,
            ),
            distinct_url: ScrapedRecipe(
                url=distinct_url,
                title="Distinct Web Dinner",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
                prep_minutes=10,
                cook_minutes=25,
            ),
        },
        allowed_urls={repeated_url, distinct_url},
    )
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, existing_meal_id=str(repeated.id))]}
    )

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        discovery,
        [1],
        avoid_entries=[(repeated.id, "Repeated Favorite", repeated_url)],
    )

    assert choices[1].meal_id is None
    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Distinct Web Dinner"
    assert choices[1].new_meal.source_url == distinct_url


def test_planner_new_meal_rejects_avoided_source_url_when_renamed() -> None:
    context = _unit_context(uuid.uuid4())
    repeated_url = "https://recipes.example.com/repeated-source"
    distinct_url = "https://recipes.example.com/distinct-source"
    repeated = Meal(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        title="Repeated Favorite",
        source_url=repeated_url,
        tags={},
        allergen_flags=[],
    )
    context.eligible_favorites.append(repeated)
    renamed_new = _new_meal("Renamed Favorite", url=repeated_url)
    discovery = DiscoveryContext(
        results=[
            SearchResult(title="Renamed Favorite", url=repeated_url, snippet="Repeated recipe."),
            SearchResult(title="Distinct Web Dinner", url=distinct_url, snippet="Fresh dinner."),
        ],
        scraped={
            repeated_url: ScrapedRecipe(
                url=repeated_url,
                title="Renamed Favorite",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
                prep_minutes=10,
                cook_minutes=25,
            ),
            distinct_url: ScrapedRecipe(
                url=distinct_url,
                title="Distinct Web Dinner",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
                prep_minutes=10,
                cook_minutes=25,
            ),
        },
        allowed_urls={repeated_url, distinct_url},
    )
    draft = SlimPlannedWeekDraft.model_validate({"slots": [_slot(1, new_meal=renamed_new)]})

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        discovery,
        [1],
        avoid_entries=[(repeated.id, "Repeated Favorite", repeated_url)],
    )

    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Distinct Web Dinner"
    assert choices[1].new_meal.source_url == distinct_url


def test_regeneration_does_not_repeat_favorite_title_when_restoring_new_meal() -> None:
    context = _unit_context(uuid.uuid4())
    favorite = Meal(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        title="Repeated Discovery",
        tags={},
        allergen_flags=[],
    )
    context.eligible_favorites.append(favorite)
    repeated_new = _new_meal("Repeated Discovery", url="https://recipes.example.com/repeated")
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(1, existing_meal_id=str(favorite.id)),
                _slot(2, new_meal=repeated_new),
            ]
        }
    )

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1, 2],
        avoid_entries=[(uuid.uuid4(), "Repeated Discovery", None)],
    )

    assert choices[1].meal_id == favorite.id
    assert choices[2].slot_type == "skip"
    assert choices[2].new_meal is None


def test_duplicate_new_meal_title_falls_back_to_distinct_discovery_recipe() -> None:
    context = _unit_context(uuid.uuid4())
    favorite = Meal(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        title="Repeated Discovery",
        tags={},
        allergen_flags=[],
    )
    context.eligible_favorites.append(favorite)
    repeated_new = _new_meal("Repeated Discovery", url="https://recipes.example.com/repeated")
    distinct_url = "https://recipes.example.com/distinct"
    discovery = DiscoveryContext(
        results=[
            SearchResult(
                title="Distinct Dinner",
                url=distinct_url,
                snippet="Chicken and rice with vegetables.",
            )
        ],
        scraped={
            distinct_url: ScrapedRecipe(
                url=distinct_url,
                title="Distinct Dinner",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
                prep_minutes=10,
                cook_minutes=25,
            )
        },
        allowed_urls={distinct_url},
    )
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(1, existing_meal_id=str(favorite.id)),
                _slot(2, new_meal=repeated_new),
            ]
        }
    )

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft, context, discovery, [1, 2]
    )

    assert choices[1].meal_id == favorite.id
    assert choices[2].slot_type == "planned_meal"
    assert choices[2].new_meal is not None
    assert choices[2].new_meal.title == "Distinct Dinner"


async def test_regeneration_replaces_avoided_new_meal_title(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "avoided-new-title@example.com", dinners=1)
    alternative = await _add_meal(client, "Alternative Favorite")
    repeated_new = _new_meal("Repeated Discovery", url="https://recipes.example.com/repeated")
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", {"slots": [_slot(1, new_meal=repeated_new)]}
    )

    first = await _generate(client, {"dinners_count": 1, "new_meal_ratio": 1.0})
    second = await _generate(client, {"dinners_count": 1, "new_meal_ratio": 1.0})

    first_slot = next(slot for slot in first["slots"] if slot["day_of_week"] == 1)
    second_slot = next(slot for slot in second["slots"] if slot["day_of_week"] == 1)
    assert first_slot["meal"]["title"] == "Repeated Discovery"
    assert second_slot["meal"]["title"] == "Stub Recipe"
    assert second_slot["meal_id"] != alternative["id"]


async def test_lock_unlock_is_idempotent_and_regeneration_is_always_editable(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "lock@example.com")
    favorites = await _seed_favorites(client)
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", _week_fixture([meal["id"] for meal in favorites])
    )
    plan = await _generate(client)
    candidate_ids = [
        uuid.UUID(slot["meal_id"])
        for slot in plan["slots"]
        if slot["meal"] and slot["meal"]["status"] == "candidate"
    ]
    assert candidate_ids

    first_lock = await client.post(f"/api/v1/meal-plans/{plan['id']}/lock")
    assert first_lock.status_code == 200, first_lock.text
    assert first_lock.json()["status"] == "locked"
    locked_at = first_lock.json()["locked_at"]
    second_lock = await client.post(f"/api/v1/meal-plans/{plan['id']}/lock")
    assert second_lock.status_code == 200
    assert second_lock.json()["locked_at"] == locked_at

    async with TestSession() as session:
        for meal_id in candidate_ids:
            meal = await session.get(Meal, meal_id)
            assert meal is not None
            assert meal.status == "active"
            assert meal.times_planned == 1
            assert meal.last_planned_at is not None

    blocked = await client.post("/api/v1/meal-plans/generate", json={"replace_locked": False})
    assert blocked.status_code == 409
    replaced = await client.post("/api/v1/meal-plans/generate", json={})
    assert replaced.status_code == 201, replaced.text
    regeneration_prompts = [
        call["user_prompt"]
        for call in llm_provider.calls
        if "[RECENTLY PLANNED OR SHOWN — CHOOSE FRESH ALTERNATIVES]" in call["user_prompt"]
    ]
    assert regeneration_prompts
    assert "Family Favorite 0" in regeneration_prompts[-1]

    async with TestSession() as session:
        for favorite in favorites[:3]:
            meal = await session.get(Meal, uuid.UUID(favorite["id"]))
            assert meal is not None
            assert meal.times_planned == 1

    # Lock the replacement, then unlock to re-enable editing/rerolling.
    replacement_id = replaced.json()["id"]
    assert (await client.post(f"/api/v1/meal-plans/{replacement_id}/lock")).status_code == 200
    unlocked = await client.post(f"/api/v1/meal-plans/{replacement_id}/unlock")
    assert unlocked.status_code == 200
    assert unlocked.json()["status"] == "draft"
    slot = next(slot for slot in unlocked.json()["slots"] if slot["slot_type"] == "planned_meal")
    reroll = await client.post(
        f"/api/v1/meal-plans/{replacement_id}/slots/{slot['id']}/reroll", json={}
    )
    assert reroll.status_code == 200


async def test_planner_multi_tenant_isolation_and_adversarial_llm_ids(
    client_factory, llm_provider: StubLLMProvider
) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "planner-a@example.com")
        await _register(client_b, "planner-b@example.com")
        favorite_a = await _add_meal(client_a, "Household A secret meal")
        _store_a, deal_a = await _add_store_and_deal(client_a)
        favorites_b = await _seed_favorites(client_b, 4)

        # Household A creates a real plan.
        plan_a = await _generate(client_a, {"dinners_count": 1})
        slot_a = plan_a["slots"][1]

        # B cannot view or mutate A's plan/slots.
        assert (await client_b.post(f"/api/v1/meal-plans/{plan_a['id']}/lock")).status_code == 404
        assert (await client_b.post(f"/api/v1/meal-plans/{plan_a['id']}/unlock")).status_code == 404
        assert (
            await client_b.patch(
                f"/api/v1/meal-plans/{plan_a['id']}/slots/{slot_a['id']}",
                json={"slot_type": "skip"},
            )
        ).status_code == 404
        assert (
            await client_b.post(
                f"/api/v1/meal-plans/{plan_a['id']}/slots/{slot_a['id']}/reroll", json={}
            )
        ).status_code == 404

        # B cannot assign A's meal to one of B's own slots.
        plan_b = await _generate(client_b, {"dinners_count": 1})
        slot_b = plan_b["slots"][1]
        assign = await client_b.patch(
            f"/api/v1/meal-plans/{plan_b['id']}/slots/{slot_b['id']}",
            json={"meal_id": favorite_a["id"]},
        )
        assert assign.status_code == 400

        # A buggy/adversarial LLM cannot smuggle A's meal or deal ids into B's plan.
        # Directly mutate B's provider fixture through a new generation below.
        # (The fixture is shared per-test and scoped to this test's app overrides.)
        from app.core.deps import default_planned_week_fixture

        fixture = default_planned_week_fixture()
        fixture["slots"][0]["existing_meal_id"] = favorite_a["id"]
        fixture["slots"][0]["new_meal"] = None
        fixture["slots"][0]["matched_deal_ids"] = [deal_a["id"]]
        for slot in fixture["slots"][1:]:
            slot["existing_meal_id"] = favorite_a["id"]
        # Make B regenerate with this adversarial fixture.
        llm_provider.set_json_fixture("SlimPlannedWeekDraft", fixture)
        regenerated = await client_b.post("/api/v1/meal-plans/generate", json={})
        assert regenerated.status_code == 201, regenerated.text
        body = regenerated.json()
        assert all(slot.get("meal_id") != favorite_a["id"] for slot in body["slots"])
        assert all(
            all(deal["id"] != deal_a["id"] for deal in slot["matched_deals"])
            for slot in body["slots"]
        )
        assert favorites_b


async def test_generate_accepts_empty_week_and_lists_history(client: AsyncClient) -> None:
    await _register(client, "emptycurrent@example.com")
    week = date(2026, 12, 6).isoformat()
    resp = await client.get("/api/v1/meal-plans/current", params={"week_start": week})
    assert resp.status_code == 200
    assert resp.json() == {"week_start_date": week, "plan": None}
    assert (await client.get("/api/v1/meal-plans")).json() == []


async def test_hidden_allergens_hard_block_stage_one_corpus_and_stage_four_ai(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(
        client, "hidden-allergy@example.com", allergies=["fish", "tree nuts"], dinners=2
    )
    fishy = await _add_meal(
        client,
        "Chicken dinner",
        ingredients=["Chicken", "worcestershire sauce"],
        protein="chicken",
    )
    safe_one = await _add_meal(client, "Safe chicken")
    safe_two = await _add_meal(client, "Safe beef", protein="beef")
    pesto_new = _new_meal("Pasta night")
    pesto_new["brief_description"] = "Pasta tossed with basil pesto."
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {
            "slots": [
                _slot(1, existing_meal_id=fishy["id"]),
                _slot(2, new_meal=pesto_new),
            ]
        },
    )

    plan = await _generate(client, {"dinners_count": 2})
    titles = [slot["meal"]["title"] for slot in plan["slots"] if slot["meal"]]
    assert "Chicken dinner" not in titles
    assert "Pasta night" not in titles
    assert len(titles) == 2
    assert "Stub Recipe" in titles
    assert len({safe_one["title"], safe_two["title"]}.intersection(titles)) == 1
    assert any(
        "Pasta night" in warning and "household allergies" in warning
        for warning in plan["generation_summary"]["warnings"]
    )


async def test_reroll_conflict_preserves_existing_dinner_slot(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "reroll-preserve@example.com", dinners=1)
    favorite = await _add_meal(client, "Only Favorite")
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", {"slots": [_slot(1, existing_meal_id=favorite["id"])]}
    )
    plan = await _generate(client, {"dinners_count": 1})
    target = next(slot for slot in plan["slots"] if slot["day_of_week"] == 1)
    assert target["meal_id"] == favorite["id"]

    llm_provider.set_json_fixture(
        "SlimSingleSlotProposal",
        {
            "existing_meal_id": favorite["id"],
            "new_meal": None,
            "custom_kid_notes": None,
            "custom_pre_prep_notes": None,
            "reasoning_badge": "Duplicate choice",
            "matched_deal_ids": [],
        },
    )
    resp = await client.post(
        f"/api/v1/meal-plans/{plan['id']}/slots/{target['id']}/reroll",
        json={"mode": "favorite"},
    )

    assert resp.status_code == 409, resp.text
    assert "Could not find a distinct replacement dinner" in resp.json()["detail"]
    current = (await client.get("/api/v1/meal-plans/current")).json()["plan"]
    unchanged = next(slot for slot in current["slots"] if slot["id"] == target["id"])
    assert unchanged["slot_type"] == "planned_meal"
    assert unchanged["meal_id"] == favorite["id"]


async def test_reroll_accepts_new_meal_when_existing_id_is_invalid(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "reroll-independent@example.com", dinners=1)
    favorite = await _add_meal(client, "Current Dinner")
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", {"slots": [_slot(1, existing_meal_id=favorite["id"])]}
    )
    plan = await _generate(client, {"dinners_count": 1})
    target = next(slot for slot in plan["slots"] if slot["day_of_week"] == 1)

    llm_provider.set_json_fixture(
        "SlimSingleSlotProposal",
        {
            "existing_meal_id": favorite["id"],
            "new_meal": _new_meal("Independent New Recipe", url="https://recipes.example.com/1"),
            "custom_kid_notes": "Plain portion.",
            "custom_pre_prep_notes": None,
            "reasoning_badge": "Fresh scraped recipe",
            "matched_deal_ids": [],
        },
    )
    resp = await client.post(
        f"/api/v1/meal-plans/{plan['id']}/slots/{target['id']}/reroll",
        json={"mode": "any"},
    )

    assert resp.status_code == 200, resp.text
    assert resp.json()["meal"]["title"] == "Independent New Recipe"
    assert resp.json()["slot_type"] == "planned_meal"


async def test_reroll_new_fallback_skips_saved_recipe_copy(
    client: AsyncClient,
    llm_provider: StubLLMProvider,
    search_provider: StubSearchProvider,
    recipe_fetcher: StubRecipeFetcher,
) -> None:
    await _register(client, "reroll-copy-fallback@example.com", dinners=1)
    copied = await _add_meal(client, "Other Favorite")
    current = await _add_meal(client, "Current Dinner")
    assert copied["id"] != current["id"]
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", {"slots": [_slot(1, existing_meal_id=current["id"])]}
    )
    plan = await _generate(client, {"dinners_count": 1, "new_meal_ratio": 0.0})
    target = next(slot for slot in plan["slots"] if slot["day_of_week"] == 1)

    copy_url = "https://copy.example.com/copy-of-other-favorite"
    fresh_url = "https://fresh.example.com/fresh-replacement"
    search_provider._results = [  # noqa: SLF001 - offline fixture
        SearchResult(title="Other Favorite", url=copy_url, snippet="Saved recipe copy."),
        SearchResult(title="Fresh Replacement", url=fresh_url, snippet="Chicken and rice."),
    ]
    recipe_fetcher.fixtures.update(
        {
            copy_url: ScrapedRecipe(
                url=copy_url,
                title="Other Favorite",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
            ),
            fresh_url: ScrapedRecipe(
                url=fresh_url,
                title="Fresh Replacement",
                raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
                instructions="Cook and serve.",
            ),
        }
    )
    llm_provider.set_json_fixture(
        "SlimSingleSlotProposal",
        {
            "existing_meal_id": current["id"],
            "new_meal": None,
            "custom_kid_notes": None,
            "custom_pre_prep_notes": None,
            "reasoning_badge": "Wrong type",
            "matched_deal_ids": [],
        },
    )

    resp = await client.post(
        f"/api/v1/meal-plans/{plan['id']}/slots/{target['id']}/reroll",
        json={"mode": "new"},
    )

    assert resp.status_code == 200, resp.text
    assert resp.json()["meal"]["title"] == "Fresh Replacement"


def test_allergy_swap_fallback_ignores_unknown_and_ambiguous_warnings() -> None:
    warning_alert = PersonAllergenAlert(
        person_id="emma",
        person_name="Emma",
        role="kid",
        status="warning",
        matched_allergens=["milk"],
        hits=[
            AllergenHit(
                allergen="unknown",
                ingredient="No ingredient list yet",
                reason="No ingredient list yet",
                severity="warning",
            )
        ],
    )
    assessment = AllergenAssessment(
        status="warning", hits=[], detected_top9=[], person_alerts=[warning_alert]
    )

    assert _with_allergy_swap_fallback(assessment, None) is None

    warning_alert.hits = [
        AllergenHit(
            allergen="ambiguous",
            ingredient="noodles",
            reason="verify ingredients",
            severity="warning",
        )
    ]
    assert _with_allergy_swap_fallback(assessment, "Cook plain pasta.") == "Cook plain pasta."


def test_allergy_swap_fallback_prefers_ingredient_over_meal_title() -> None:
    title = "Garlic Butter Salmon and Broccoli"
    alert = PersonAllergenAlert(
        person_id="emma",
        person_name="Emma",
        role="kid",
        status="allergen_alert",
        matched_allergens=["milk"],
        hits=[
            AllergenHit(
                allergen="milk",
                ingredient=title,
                reason="butter in title",
                severity="confirmed",
            ),
            AllergenHit(
                allergen="milk",
                ingredient="Skillet salmon in a quick garlic butter sauce.",
                reason="butter in description",
                severity="confirmed",
            ),
            AllergenHit(
                allergen="milk",
                ingredient="3 tbsp butter",
                reason="butter ingredient",
                severity="confirmed",
            ),
        ],
    )
    assessment = AllergenAssessment(status="safe", hits=[], detected_top9=[], person_alerts=[alert])

    note = _with_allergy_swap_fallback(
        assessment,
        None,
        meal_title=title,
        meal_description="Skillet salmon in a quick garlic butter sauce.",
    )

    assert note == ("Allergy swap for Emma: make a milk-free portion (omit or swap 3 tbsp butter).")


def test_allergy_swap_fallback_names_all_confirmed_ingredients() -> None:
    alert = PersonAllergenAlert(
        person_id="emma",
        person_name="Emma",
        role="kid",
        status="allergen_alert",
        matched_allergens=["milk"],
        hits=[
            AllergenHit(
                allergen="milk", ingredient="1 cup cream", reason="cream", severity="confirmed"
            ),
            AllergenHit(
                allergen="milk",
                ingredient="1/2 cup parmesan cheese",
                reason="cheese",
                severity="confirmed",
            ),
            AllergenHit(
                allergen="milk", ingredient="2 tbsp butter", reason="butter", severity="confirmed"
            ),
        ],
    )
    assessment = AllergenAssessment(status="safe", hits=[], detected_top9=[], person_alerts=[alert])

    assert _with_allergy_swap_fallback(assessment, None) == (
        "Allergy swap for Emma: make a milk-free portion (omit or swap 1 cup cream, "
        "1/2 cup parmesan cheese, and 2 tbsp butter)."
    )


def test_allergy_swap_fallback_combines_multiple_allergens_into_one_portion() -> None:
    alert = PersonAllergenAlert(
        person_id="emma",
        person_name="Emma",
        role="kid",
        status="allergen_alert",
        matched_allergens=["milk", "wheat"],
        hits=[
            AllergenHit(
                allergen="milk", ingredient="1 cup cream", reason="cream", severity="confirmed"
            ),
            AllergenHit(
                allergen="wheat", ingredient="2 tbsp flour", reason="flour", severity="confirmed"
            ),
        ],
    )
    assessment = AllergenAssessment(status="safe", hits=[], detected_top9=[], person_alerts=[alert])

    assert _with_allergy_swap_fallback(assessment, None) == (
        "Allergy swap for Emma: make one portion free of milk and wheat "
        "(omit or swap 1 cup cream and 2 tbsp flour)."
    )


def test_non_dinner_discovery_filter_keeps_savory_exceptions() -> None:
    assert _is_non_dinner_candidate(
        "Slow Cooker No-Oven Sourdough Bread", "https://recipes.example.com/bread"
    )
    assert not _is_non_dinner_candidate(
        "Chicken Pot Pie", "https://recipes.example.com/chicken-pot-pie"
    )
    assert not _is_non_dinner_candidate(
        "Flatbread Pizza", "https://recipes.example.com/flatbread-pizza"
    )
    assert WEEKLY_LINEUP_MAX_TOKENS == 1400


def test_slim_proposal_caps_matched_deal_ids() -> None:
    payload = {
        "existing_meal_id": str(uuid.uuid4()),
        "new_meal": None,
        "custom_kid_notes": None,
        "custom_pre_prep_notes": None,
        "reasoning_badge": "Good fit",
        "matched_deal_ids": [str(uuid.uuid4()) for _ in range(4)],
    }
    with pytest.raises(ValueError, match="at most 3"):
        SlimSingleSlotProposal.model_validate(payload)
    payload["matched_deal_ids"] = payload["matched_deal_ids"][:3]
    assert len(SlimSingleSlotProposal.model_validate(payload).matched_deal_ids) == 3


def test_discovery_prompt_is_slim_and_lineup_prompt_avoids_recipe_detail() -> None:
    instructions = "  Preheat oven to 425°F.\n\nBake chicken for 25 minutes.  " + "x" * 650
    url = "https://recipes.example.com/safe-chicken"
    discovery = DiscoveryContext(
        results=[SearchResult(title="Safe Chicken", url=url, snippet="A safe recipe")],
        scraped={
            url: ScrapedRecipe(
                url=url,
                title="Safe Chicken",
                raw_ingredients=["1 lb chicken"],
                instructions=instructions,
                prep_minutes=10,
                cook_minutes=25,
            )
        },
        allowed_urls={url},
    )

    prompt = _discovery_prompt_lines(discovery)

    assert "ingredients=1 lb chicken" in prompt
    assert "instructions=" not in prompt
    assert "\n" not in prompt
    assert len(prompt) < 900
    assert "brief_description" in PLANNER_SYSTEM_PROMPT
    assert "do not write full ingredient lists" in PLANNER_SYSTEM_PROMPT


async def test_feedback_does_not_follow_replaced_slot_meal(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "feedback-replacement@example.com", dinners=1)
    original = await _add_meal(client, "Original Dinner")
    replacement = await _add_meal(client, "Replacement Dinner")
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft", {"slots": [_slot(1, existing_meal_id=original["id"])]}
    )
    plan = await _generate(client, {"dinners_count": 1})
    target = next(slot for slot in plan["slots"] if slot["day_of_week"] == 1)

    feedback = await client.post(
        f"/api/v1/meals/{original['id']}/feedback",
        json={"rating": "loved", "meal_plan_slot_id": target["id"]},
    )
    assert feedback.status_code == 201, feedback.text
    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{target['id']}",
        json={"meal_id": replacement["id"]},
    )
    assert resp.status_code == 200, resp.text

    current = (await client.get("/api/v1/meal-plans/current")).json()["plan"]
    replaced = next(slot for slot in current["slots"] if slot["id"] == target["id"])
    assert replaced["meal_id"] == replacement["id"]
    assert replaced["latest_feedback"] is None


async def test_generate_and_manual_assignment_track_distinct_planned_meals(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "tracking@example.com")
    favorites = await _seed_favorites(client)
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        _week_fixture(
            [meal["id"] for meal in favorites],
            new_meals=[
                _new_meal("Sheet Pan Salmon"),
                _new_meal("Lentil Rice Bowls", url="https://recipes.example.com/2"),
            ],
        ),
    )

    plan = await _generate(client)
    planned_ids = [uuid.UUID(slot["meal_id"]) for slot in plan["slots"] if slot["meal_id"]]
    assert planned_ids
    async with TestSession() as session:
        for meal_id in planned_ids:
            meal = await session.get(Meal, meal_id)
            assert meal is not None
            assert meal.times_planned == 1
            assert meal.last_planned_at is not None

    target = next(slot for slot in plan["slots"] if slot["day_of_week"] == 1)
    resp = await client.patch(
        f"/api/v1/meal-plans/{plan['id']}/slots/{target['id']}",
        json={"meal_id": favorites[3]["id"]},
    )
    assert resp.status_code == 200, resp.text
    async with TestSession() as session:
        meal = await session.get(Meal, uuid.UUID(favorites[3]["id"]))
        assert meal is not None
        assert meal.times_planned == 1
        assert meal.last_planned_at is not None

    kept = next(slot for slot in plan["slots"] if slot["day_of_week"] == 2)
    feedback = await client.post(
        f"/api/v1/meals/{kept['meal_id']}/feedback",
        json={"rating": "loved", "meal_plan_slot_id": kept["id"]},
    )
    assert feedback.status_code == 201, feedback.text

    regenerated = await _generate(client, {"avoid_current_plan": False})
    kept_after = next(slot for slot in regenerated["slots"] if slot["day_of_week"] == 2)
    assert kept_after["id"] == kept["id"]
    assert kept_after["latest_feedback"]["rating"] == "loved"
    async with TestSession() as session:
        for favorite in favorites[1:3]:
            meal = await session.get(Meal, uuid.UUID(favorite["id"]))
            assert meal is not None
            assert meal.times_planned == 1


def _harden4_discovery(
    title: str,
    url: str,
    *,
    ingredients: list[str] | None = None,
    extra_result: SearchResult | None = None,
) -> DiscoveryContext:
    results = [SearchResult(title=title, url=url, snippet=f"{title} with rice and vegetables.")]
    if extra_result is not None:
        results.append(extra_result)
    return DiscoveryContext(
        results=results,
        scraped={
            url: ScrapedRecipe(
                url=url,
                title=title,
                raw_ingredients=ingredients or ["1 lb chicken", "2 cups rice"],
                instructions="Cook and serve.",
                prep_minutes=10,
                cook_minutes=25,
            )
        },
        allowed_urls={url},
    )


@pytest.mark.parametrize("omit_slot", [True, False])
def test_stage4_web_fallback_fills_omitted_or_unknown_llm_day(omit_slot: bool) -> None:
    context = _unit_context(uuid.uuid4())
    url = "https://recipes.example.com/friday-web-dinner"
    discovery = _harden4_discovery("Friday Web Dinner", url)
    slots = [] if omit_slot else [_slot(1, existing_meal_id=str(uuid.uuid4()))]
    draft = SlimPlannedWeekDraft.model_validate({"slots": slots})

    choices, warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft, context, discovery, [1]
    )

    assert choices[1].slot_type == "planned_meal"
    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Friday Web Dinner"
    assert "Could not find enough distinct meals" not in " ".join(warnings)


def test_stage4_relaxes_avoid_for_scraped_web_before_skipping() -> None:
    context = _unit_context(uuid.uuid4())
    url = "https://recipes.example.com/recent-web-dinner"
    discovery = _harden4_discovery("Recent Web Dinner", url)
    draft = SlimPlannedWeekDraft.model_validate({"slots": []})

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        discovery,
        [1],
        avoid_entries=[(None, "Recent Web Dinner", url)],
    )

    assert choices[1].slot_type == "planned_meal"
    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Recent Web Dinner"


def test_stage4_relaxed_web_still_enforces_hard_allergens_and_uses_safe_result() -> None:
    context = _unit_context(uuid.uuid4(), allergies=["peanuts"])
    peanut_url = "https://recipes.example.com/peanut-dinner"
    safe_url = "https://recipes.example.com/safe-dinner"
    discovery = _harden4_discovery(
        "Peanut Dinner",
        peanut_url,
        ingredients=["1 cup peanut butter", "2 cups rice"],
        extra_result=SearchResult(
            title="Safe Rice Dinner",
            url=safe_url,
            snippet="Chicken and rice with vegetables.",
        ),
    )
    draft = SlimPlannedWeekDraft.model_validate({"slots": []})

    choices, warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        discovery,
        [1],
        avoid_entries=[(None, "Peanut Dinner", peanut_url)],
    )

    assert choices[1].slot_type == "planned_meal"
    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Safe Rice Dinner"
    assert choices[1].new_meal.source_url == safe_url
    assert "conflicts with household allergies" in " ".join(warnings)


def test_stage4_discovery_fallback_skips_overlong_recipe_urls() -> None:
    context = _unit_context(uuid.uuid4())
    long_url = "https://recipes.example.com/" + "x" * 1000
    safe_url = "https://recipes.example.com/safe-dinner"
    discovery = DiscoveryContext(
        results=[
            SearchResult(title="Long URL Dinner", url=long_url, snippet="Chicken and rice."),
            SearchResult(title="Safe Rice Dinner", url=safe_url, snippet="Chicken and rice."),
        ],
        scraped={},
        allowed_urls={long_url, safe_url},
    )
    draft = SlimPlannedWeekDraft.model_validate({"slots": []})

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft, context, discovery, [1]
    )

    assert choices[1].slot_type == "planned_meal"
    assert choices[1].new_meal is not None
    assert choices[1].new_meal.source_url == safe_url


def test_stage4_warning_copy_matches_hard_allergy_configuration() -> None:
    empty = DiscoveryContext(results=[], scraped={}, allowed_urls=set())
    draft = SlimPlannedWeekDraft.model_validate({"slots": []})

    no_allergy_context = _unit_context(uuid.uuid4())
    _choices, warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft, no_allergy_context, empty, [1]
    )
    assert "Could not find enough distinct meals to fill every dinner night." in warnings
    assert "safe" not in " ".join(warnings).lower()

    allergy_context = _unit_context(uuid.uuid4(), allergies=["peanuts"])
    _choices, allergy_warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft, allergy_context, empty, [1]
    )
    assert "Not enough safe meals were available to fill every dinner night" in allergy_warnings


class _FixedRandom(random.Random):
    def __init__(self, value: float) -> None:
        self.value = value

    def random(self) -> float:
        return self.value


def test_probabilistic_fractional_ratio_rounding_and_endpoints() -> None:
    assert desired_new_count(5, 0.5, 5, rng=_FixedRandom(0.49)) == 3
    assert desired_new_count(5, 0.5, 5, rng=_FixedRandom(0.5)) == 2
    assert desired_new_count(5, 0.0, 5, rng=_FixedRandom(0.1)) == 0
    assert desired_new_count(5, 0.99, 5, rng=_FixedRandom(0.9)) == 5
    assert desired_new_count(5, 0.0, 3, rng=_FixedRandom(0.9)) == 2


def _unit_favorite(title: str) -> Meal:
    return Meal(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        title=title,
        tags={},
        allergen_flags=[],
    )


def _scraped_dinner(url: str, title: str) -> ScrapedRecipe:
    return ScrapedRecipe(
        url=url,
        title=title,
        raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
        instructions="Cook and serve.",
        prep_minutes=10,
        cook_minutes=25,
    )


def _web_discovery(url: str = "https://recipes.example.com/fresh-web") -> DiscoveryContext:
    return DiscoveryContext(
        results=[SearchResult(title="Fresh Web Dinner", url=url, snippet="Chicken and rice.")],
        scraped={url: _scraped_dinner(url, "Fresh Web Dinner")},
        allowed_urls={url},
    )


def test_ratio_zero_rejects_draft_new_meals_and_preserves_favorites() -> None:
    context = _unit_context(uuid.uuid4())
    first = _unit_favorite("First Favorite")
    second = _unit_favorite("Second Favorite")
    context.eligible_favorites.extend([first, second])
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(1, new_meal=_new_meal("Draft New Meal")),
                _slot(2, existing_meal_id=str(second.id)),
            ]
        }
    )

    choices, _warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        _web_discovery(),
        [1, 2],
        desired_new=0,
    )

    assert favorites_count == 2
    assert new_count == 0
    assert {choices[1].meal_id, choices[2].meal_id} == {first.id, second.id}


def test_mixed_ratio_overlay_produces_exact_favorite_new_split() -> None:
    context = _unit_context(uuid.uuid4())
    first = _unit_favorite("First Favorite")
    second = _unit_favorite("Second Favorite")
    context.eligible_favorites.extend([first, second])
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(1, existing_meal_id=str(first.id)),
                _slot(2, existing_meal_id=str(second.id)),
            ]
        }
    )

    choices, _warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        _web_discovery(),
        [1, 2],
        desired_new=1,
    )

    assert favorites_count == 1
    assert new_count == 1
    assert sum(choice.new_meal is not None for choice in choices.values()) == 1
    assert sum(choice.meal_id is not None for choice in choices.values()) == 1


def test_ratio_zero_shortage_warning_does_not_blame_new_ratio() -> None:
    context = _unit_context(uuid.uuid4())
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, existing_meal_id=str(uuid.uuid4()))]}
    )

    choices, warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1],
        desired_new=1,
        ratio=0.0,
    )

    assert choices[1].slot_type == "skip"
    assert favorites_count == 0
    assert new_count == 0
    assert "Could not find enough distinct meals" in " ".join(warnings)
    assert "new-meal ratio" not in " ".join(warnings)


def test_ratio_repair_tries_all_nights_before_relaxing_similarity() -> None:
    context = _unit_context(uuid.uuid4())
    chicken_pasta = _unit_favorite("Chicken Pasta")
    beef_chili = _unit_favorite("Beef Chili")
    context.eligible_favorites.extend([chicken_pasta, beef_chili])
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(1, existing_meal_id=str(chicken_pasta.id)),
                _slot(2, existing_meal_id=str(beef_chili.id)),
            ]
        }
    )
    url = "https://recipes.example.com/baked-chicken-pasta"
    discovery = DiscoveryContext(
        results=[SearchResult(title="Baked Chicken Pasta", url=url, snippet="Chicken pasta.")],
        scraped={url: _scraped_dinner(url, "Baked Chicken Pasta")},
        allowed_urls={url},
    )

    choices, warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        discovery,
        [1, 2],
        desired_new=1,
    )

    assert favorites_count == 1
    assert new_count == 1
    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Baked Chicken Pasta"
    assert choices[2].meal_id == beef_chili.id
    assert warnings == []


def test_ratio_one_hundred_replaces_favorites_when_safe_web_candidates_exist() -> None:
    context = _unit_context(uuid.uuid4())
    favorite = _unit_favorite("Saved Favorite")
    context.eligible_favorites.append(favorite)
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, existing_meal_id=str(favorite.id))]}
    )

    choices, _warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        _web_discovery(),
        [1],
        desired_new=1,
    )

    assert favorites_count == 0
    assert new_count == 1
    assert choices[1].meal_id is None
    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Fresh Web Dinner"


def test_ratio_one_hundred_does_not_use_favorites_without_hard_allergies() -> None:
    context = _unit_context(uuid.uuid4())
    favorite = _unit_favorite("Saved Favorite")
    context.eligible_favorites.append(favorite)
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, existing_meal_id=str(favorite.id))]}
    )

    choices, warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1],
        desired_new=1,
    )

    assert favorites_count == 0
    assert new_count == 0
    assert choices[1].slot_type == "skip"
    assert "unfilled nights were left empty rather than using favorites" in " ".join(warnings)


def test_ratio_one_hundred_allows_favorite_only_after_hard_allergen_exhaustion() -> None:
    context = _unit_context(uuid.uuid4(), allergies=["peanuts"])
    favorite = _unit_favorite("Saved Favorite")
    context.eligible_favorites.append(favorite)
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, existing_meal_id=str(favorite.id))]}
    )

    choices, _warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1],
        desired_new=1,
    )

    assert favorites_count == 1
    assert new_count == 0
    assert choices[1].meal_id == favorite.id


def test_mixed_ratio_rounded_all_new_keeps_favorite_when_no_new_candidate() -> None:
    context = _unit_context(uuid.uuid4())
    favorite = _unit_favorite("Saved Favorite")
    context.eligible_favorites.append(favorite)
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, existing_meal_id=str(favorite.id))]}
    )

    choices, _warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1],
        desired_new=1,
        ratio=0.95,
    )

    assert choices[1].meal_id == favorite.id
    assert favorites_count == 1
    assert new_count == 0


def test_discovery_copy_of_saved_favorite_does_not_count_as_new() -> None:
    context = _unit_context(uuid.uuid4())
    url = "https://recipes.example.com/fresh-web"
    favorite = _unit_favorite("Fresh Web Dinner")
    favorite.source_url = url
    context.eligible_favorites.append(favorite)
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, existing_meal_id=str(favorite.id))]}
    )

    choices, _warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        _web_discovery(url),
        [1],
        desired_new=1,
        ratio=1.0,
    )

    assert choices[1].new_meal is None
    assert choices[1].slot_type == "skip"
    assert favorites_count == 0
    assert new_count == 0


def test_all_new_ratio_relaxes_avoided_web_recipe_before_leaving_night_empty() -> None:
    context = _unit_context(uuid.uuid4())
    url = "https://recipes.example.com/fresh-web"
    favorite = _unit_favorite("Saved Favorite")
    context.eligible_favorites.append(favorite)
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, existing_meal_id=str(favorite.id))]}
    )

    choices, _warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        _web_discovery(url),
        [1],
        avoid_entries=[(uuid.uuid4(), "Fresh Web Dinner", url)],
        desired_new=1,
        ratio=1.0,
    )

    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Fresh Web Dinner"
    assert favorites_count == 0
    assert new_count == 1


async def test_discovery_skips_search_entirely_at_zero_desired_new() -> None:
    search = RecordingSearchProvider()

    discovery = await discover_recipes(
        _unit_context(uuid.uuid4()),
        search,  # type: ignore[arg-type]
        StubRecipeFetcher(),
        desired_new=0,
    )

    assert search.queries == []
    assert discovery.results == []


class UniqueDomainSearchProvider:
    def __init__(self) -> None:
        self.queries: list[str] = []

    async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]:
        index = len(self.queries)
        self.queries.append(query)
        return [
            SearchResult(
                title=f"{query} dinner {row}",
                url=f"https://q{index}r{row}.example.com/dinner",
                snippet="Chicken and rice.",
            )
            for row in range(max_results)
        ]


async def test_rich_discovery_uses_four_queries_and_fetches_up_to_eight_candidates() -> None:
    clear_discovery_cache()
    context = _unit_context(uuid.uuid4())
    context.profile = SimpleNamespace(
        deterministic=SimpleNamespace(
            preferred_cuisines=["italian", "mexican", "thai"],
            people=[],
            hard_allergies=[],
            household_dislikes=[],
            dietary_notes=None,
            household_name="Planner House",
        ),
        llm_brief=SimpleNamespace(search_query_themes=[]),
    )
    search = UniqueDomainSearchProvider()
    fetcher = StubRecipeFetcher()
    try:
        discovery = await discover_recipes(
            context,
            search,  # type: ignore[arg-type]
            fetcher,
            desired_new=3,
            rng=random.Random(7),  # noqa: S311 - deterministic offline test ordering
        )
    finally:
        clear_discovery_cache()

    assert len(search.queries) == 4
    assert len(set(search.queries)) == 4
    cuisine_hits = {
        cuisine
        for cuisine in ("italian", "mexican", "thai")
        if any(cuisine in query for query in search.queries)
    }
    assert cuisine_hits == {"italian", "mexican", "thai"}
    assert len(fetcher.fetched_urls) == 8
    assert len(discovery.results) >= 8


def test_ratio_prompt_contracts_and_hundred_percent_favorite_reference() -> None:
    context = _unit_context(uuid.uuid4())
    favorite = _unit_favorite("Saved Favorite")
    favorite.id = uuid.uuid4()
    context.eligible_favorites.append(favorite)
    discovery = DiscoveryContext(results=[], scraped={}, allowed_urls=set())

    zero_prompt = _weekly_prompt(
        context, discovery, planned_days=[1, 2], desired_new=0, notes=None, ratio=0.0
    )
    mixed_prompt = _weekly_prompt(
        context, discovery, planned_days=[1, 2], desired_new=1, notes=None, ratio=0.5
    )
    hundred_prompt = _weekly_prompt(
        context, discovery, planned_days=[1, 2], desired_new=2, notes=None, ratio=1.0
    )

    assert "Use exactly 0 new meals" in zero_prompt
    assert "Use exactly 1 new meals and exactly 1 favorites" in mixed_prompt
    assert "Use exactly 2 new meals and 0 favorites" in hundred_prompt
    assert "[FAVORITES TASTE SUMMARY — DO NOT SELECT]" in hundred_prompt
    taste_block = hundred_prompt.split("[FAVORITES TASTE SUMMARY — DO NOT SELECT]\n", 1)[1].split(
        "\n[WEB-DISCOVERED RECIPE CANDIDATES]", 1
    )[0]
    assert "id=" not in taste_block


def test_planner_system_prompt_contains_exact_anti_cliche_rule() -> None:
    prompt = _planner_system_prompt(_unit_context(uuid.uuid4()))

    assert PLANNER_SYSTEM_PROMPT in prompt
    assert (
        "Never start two dinner titles in the same week with the same opening word; avoid filler "
        "adjectives like Classic, Easy, Quick, Simple, Homemade; vary formats across the week—"
        "skillet, bowl/stir-fry, roasted/sheet-pan, soup/stew, pasta/noodle, tacos/wraps."
    ) in prompt


def test_rejected_new_meal_repairs_in_place_with_web_new_before_favorite() -> None:
    context = _unit_context(uuid.uuid4())
    first = _unit_favorite("First Favorite")
    second = _unit_favorite("Second Favorite")
    context.eligible_favorites.extend([first, second])
    repeated_new = _new_meal("Repeated Discovery", url="https://recipes.example.com/repeated")
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(1, new_meal=repeated_new),
                _slot(2, existing_meal_id=str(second.id)),
            ]
        }
    )

    choices, _warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        _web_discovery(),
        [1, 2],
        avoid_entries=[(uuid.uuid4(), "Repeated Discovery", None)],
        desired_new=1,
    )

    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Fresh Web Dinner"
    assert choices[2].meal_id in {first.id, second.id}
    assert favorites_count == 1
    assert new_count == 1


def test_meal_similarity_signature_detects_protein_archetype_and_core_tokens() -> None:
    signature = _meal_similarity_signature("Slow Cooker Pork Carnitas Tacos")

    assert signature.protein == "pork"
    assert signature.archetype == "tacos"
    assert signature.core_tokens == frozenset({"pork", "carnitas", "tacos"})
    assert _meal_similarity_signature("Chicken Club Sandwich").archetype == "burgers_sandwiches"
    assert _is_too_similar_in_week(
        _meal_similarity_signature("Garlic Honey Baked Salmon"),
        [_meal_similarity_signature("Honey Garlic Glazed Salmon")],
    )


def test_within_week_duplicate_pork_tacos_use_distinct_favorite_without_warning_noise() -> None:
    context = _unit_context(uuid.uuid4())
    favorite = _unit_favorite("Beef Chili")
    context.eligible_favorites.append(favorite)
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(
                    1,
                    new_meal=_new_meal(
                        "Slow Cooker Pork Carnitas Tacos", url="https://recipes.example.com/pork-1"
                    ),
                ),
                _slot(
                    2,
                    new_meal=_new_meal(
                        "Crispy Pulled Pork Tacos", url="https://recipes.example.com/pork-2"
                    ),
                ),
            ]
        }
    )

    choices, warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1, 2],
    )

    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Slow Cooker Pork Carnitas Tacos"
    assert choices[2].meal_id == favorite.id
    assert choices[2].new_meal is None
    assert warnings == []


def test_within_week_duplicate_chicken_pasta_uses_distinct_web_fallback() -> None:
    context = _unit_context(uuid.uuid4())
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(
                    1,
                    new_meal=_new_meal(
                        "Chicken Alfredo Pasta", url="https://recipes.example.com/pasta-1"
                    ),
                ),
                _slot(
                    2,
                    new_meal=_new_meal(
                        "Baked Chicken Pasta", url="https://recipes.example.com/pasta-2"
                    ),
                ),
            ]
        }
    )

    choices, warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft, context, _web_discovery(), [1, 2]
    )

    assert choices[1].new_meal is not None
    assert choices[1].new_meal.title == "Chicken Alfredo Pasta"
    assert choices[2].new_meal is not None
    assert choices[2].new_meal.title == "Fresh Web Dinner"
    assert warnings == []


def test_within_week_high_overlap_salmon_titles_use_safe_alternative() -> None:
    context = _unit_context(uuid.uuid4())
    favorite = _unit_favorite("Beef Chili")
    context.eligible_favorites.append(favorite)
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(
                    1,
                    new_meal=_new_meal(
                        "Honey Garlic Glazed Salmon", url="https://recipes.example.com/salmon-1"
                    ),
                ),
                _slot(
                    2,
                    new_meal=_new_meal(
                        "Garlic Honey Baked Salmon", url="https://recipes.example.com/salmon-2"
                    ),
                ),
            ]
        }
    )

    choices, warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1, 2],
    )

    assert choices[1].new_meal is not None
    assert choices[2].meal_id == favorite.id
    assert warnings == []


def test_within_week_similarity_relaxes_only_when_no_safe_alternative_exists() -> None:
    context = _unit_context(uuid.uuid4())
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(
                    1,
                    new_meal=_new_meal(
                        "Slow Cooker Pork Carnitas Tacos", url="https://recipes.example.com/pork-1"
                    ),
                ),
                _slot(
                    2,
                    new_meal=_new_meal(
                        "Crispy Pulled Pork Tacos", url="https://recipes.example.com/pork-2"
                    ),
                ),
            ]
        }
    )

    choices, warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1, 2],
    )

    assert choices[1].slot_type == "planned_meal"
    assert choices[2].slot_type == "planned_meal"
    assert choices[2].new_meal is not None
    assert choices[2].new_meal.title == "Crispy Pulled Pork Tacos"
    assert warnings == []


def _timed_favorite(title: str, prep: int, cook: int) -> Meal:
    meal = _unit_favorite(title)
    meal.prep_minutes = prep
    meal.cook_minutes = cook
    return meal


def test_strict_all_new_restores_rejected_similar_new_meal_before_empty_night() -> None:
    context = _unit_context(uuid.uuid4())
    context.eligible_favorites.append(_unit_favorite("Beef Chili"))
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(
                    1,
                    new_meal=_new_meal(
                        "Slow Cooker Pork Carnitas Tacos", url="https://recipes.example.com/pork-1"
                    ),
                ),
                _slot(
                    2,
                    new_meal=_new_meal(
                        "Crispy Pulled Pork Tacos", url="https://recipes.example.com/pork-2"
                    ),
                ),
            ]
        }
    )

    choices, warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1, 2],
        desired_new=2,
    )

    assert favorites_count == 0
    assert new_count == 2
    assert choices[2].slot_type == "planned_meal"
    assert choices[2].new_meal is not None
    assert choices[2].new_meal.title == "Crispy Pulled Pork Tacos"
    assert warnings == []


def test_decluster_consecutive_proteins_separates_identical_main_proteins() -> None:
    context = _unit_context(uuid.uuid4())
    meals = [
        _timed_favorite("Pork Tenderloin", 10, 20),
        _timed_favorite("Pulled Pork Bowl", 10, 20),
        _timed_favorite("Baked Salmon", 10, 20),
        _timed_favorite("Chicken Stir Fry", 10, 20),
        _timed_favorite("Beef Chili", 10, 20),
    ]
    context.eligible_favorites.extend(meals)
    days = [1, 2, 3, 4, 5]
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(day, existing_meal_id=str(meal.id))
                for day, meal in zip(days, meals, strict=True)
            ]
        }
    )

    choices, warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        days,
    )

    assert {choices[day].meal_id for day in days} == {meal.id for meal in meals}
    signatures = {
        day: _meal_similarity_signature(context.eligible_by_id[choices[day].meal_id].title)
        for day in days
    }
    assert all(
        not (
            signatures[day].protein is not None
            and signatures[day].protein == signatures[day + 1].protein
        )
        and not (
            signatures[day].archetype is not None
            and signatures[day].archetype == signatures[day + 1].archetype
        )
        for day in days[:-1]
    )
    assert warnings == []


def test_decluster_consecutive_proteins_keeps_weekday_note_pinned() -> None:
    context = _unit_context(uuid.uuid4())
    meals = [
        _timed_favorite("Pork Tenderloin", 10, 20),
        _timed_favorite("Baked Salmon", 10, 20),
        _timed_favorite("Pulled Pork Bowl", 10, 20),
        _timed_favorite("Chicken Stir Fry", 10, 20),
        _timed_favorite("Chicken Pasta", 10, 20),
    ]
    context.eligible_favorites.extend(meals)
    days = [1, 2, 3, 4, 5]
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(day, existing_meal_id=str(meal.id))
                for day, meal in zip(days, meals, strict=True)
            ]
        }
    )

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        days,
        notes="quick 30-min meal Tuesday",
    )

    assert choices[2].meal_id == meals[1].id
    signatures = {
        day: _meal_similarity_signature(context.eligible_by_id[choices[day].meal_id].title)
        for day in days
    }
    assert all(
        signatures[day].protein is not None
        and signatures[day].protein != signatures[day + 1].protein
        for day in days[:-1]
    )


def test_weekday_notes_do_not_match_food_words() -> None:
    assert _pinned_days_from_notes("use up sun-dried tomatoes and salmon") == set()


def test_strict_all_new_hard_allergies_keep_distinct_favorite_without_dual_choice() -> None:
    context = _unit_context(uuid.uuid4(), allergies=["peanuts"])
    favorite = _unit_favorite("Beef Chili")
    context.eligible_favorites.append(favorite)
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(
                    1,
                    new_meal=_new_meal(
                        "Slow Cooker Pork Carnitas Tacos", url="https://recipes.example.com/pork-1"
                    ),
                ),
                _slot(
                    2,
                    new_meal=_new_meal(
                        "Crispy Pulled Pork Tacos", url="https://recipes.example.com/pork-2"
                    ),
                ),
            ]
        }
    )

    choices, _warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1, 2],
        desired_new=2,
    )

    assert favorites_count == 1
    assert new_count == 1
    assert choices[2].meal_id == favorite.id
    assert choices[2].new_meal is None


def test_strict_all_new_hard_allergies_restore_distinct_recent_new_meal() -> None:
    context = _unit_context(uuid.uuid4(), allergies=["peanuts"])
    context.eligible_favorites.append(_unit_favorite("Beef Chili"))
    recent_url = "https://recipes.example.com/chicken-stir-fry"
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(
                    1,
                    new_meal=_new_meal("Baked Salmon", url="https://recipes.example.com/salmon"),
                ),
                _slot(
                    2,
                    new_meal=_new_meal("Chicken Stir Fry", url=recent_url),
                ),
            ]
        }
    )

    choices, _warnings, favorites_count, new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        [1, 2],
        avoid_entries=[(None, "Chicken Stir Fry", recent_url)],
        desired_new=2,
    )

    assert favorites_count == 0
    assert new_count == 2
    assert choices[2].meal_id is None
    assert choices[2].new_meal is not None
    assert choices[2].new_meal.title == "Chicken Stir Fry"


def test_decluster_consecutive_proteins_drops_expired_deals_on_destination_day() -> None:
    context = _unit_context(uuid.uuid4())
    deal_id = uuid.uuid4()
    context.deals.append(
        SimpleNamespace(
            id=deal_id,
            valid_through=context.week_start_date + timedelta(days=2),
        )
    )
    meals = [
        _timed_favorite("Pork Tenderloin", 10, 20),
        _timed_favorite("Pulled Pork Bowl", 10, 20),
        _timed_favorite("Baked Salmon", 10, 20),
    ]
    context.eligible_favorites.extend(meals)
    days = [1, 2, 3]
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(days[0], existing_meal_id=str(meals[0].id)),
                _slot(
                    days[1],
                    existing_meal_id=str(meals[1].id),
                    matched_deal_ids=[str(deal_id)],
                ),
                _slot(days[2], existing_meal_id=str(meals[2].id)),
            ]
        }
    )

    choices, _warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        days,
    )

    assert choices[3].meal_id == meals[1].id
    assert choices[3].matched_deal_ids == []


def test_decluster_consecutive_proteins_preserves_day_time_budgets() -> None:
    context = _unit_context(uuid.uuid4())
    meals = [
        _timed_favorite("Pork Tenderloin", 10, 30),
        _timed_favorite("Pulled Pork Bowl", 15, 30),
        _timed_favorite("Baked Salmon", 10, 20),
        _timed_favorite("Chicken Stir Fry", 10, 20),
        _timed_favorite("Beef Chili", 10, 20),
    ]
    context.eligible_favorites.extend(meals)
    days = [1, 2, 3, 4, 5]
    budgets = {1: 45, 2: 45, 3: 30, 4: 30, 5: 45}
    context.day_schedules = {
        day: DayScheduleConfig(max_active_minutes=budget) for day, budget in budgets.items()
    }
    draft = SlimPlannedWeekDraft.model_validate(
        {
            "slots": [
                _slot(day, existing_meal_id=str(meal.id))
                for day, meal in zip(days, meals, strict=True)
            ]
        }
    )

    choices, warnings, _favorites, _new_count = _resolve_weekly_choices(
        draft,
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        days,
    )

    for day in days:
        meal = context.eligible_by_id[choices[day].meal_id]
        active = (meal.prep_minutes or 0) + (meal.cook_minutes or 0)
        assert active <= budgets[day]
    signatures = {
        day: _meal_similarity_signature(context.eligible_by_id[choices[day].meal_id].title)
        for day in days
    }
    assert all(
        signatures[day].protein is not None
        and signatures[day].protein != signatures[day + 1].protein
        for day in days[:-1]
    )
    assert not any("minute budget" in warning for warning in warnings)


async def test_six_nearest_plans_preserve_summary_flavors_and_tenant_scope() -> None:
    week = date(2027, 1, 3)
    household = Household(name="Test")
    other = Household(name="Other")
    async with TestSession() as db:
        db.add_all([household, other])
        await db.flush()
        ctx = AuthContext(
            user_id=uuid.uuid4(), household_id=household.id, email="", display_name="", role="owner"
        )
        for lag in range(8):
            plan = MealPlan(household_id=household.id, week_start_date=week - timedelta(weeks=lag))
            meal = Meal(
                household_id=household.id,
                title=f"Dinner {lag}",
                tags={"summary": "Marry Me sauce" if lag == 3 else "Honey soy garlic"},
            )
            db.add_all([plan, meal])
            await db.flush()
            db.add(
                MealPlanSlot(
                    household_id=household.id, meal_plan_id=plan.id, meal_id=meal.id, day_of_week=1
                )
            )
        db.add(MealPlan(household_id=other.id, week_start_date=week + timedelta(weeks=1)))
        await db.flush()
        entries = await _recent_plan_avoid_entries(db, ctx, week)
        assert [meal.title for meal in entries] == [f"Dinner {n}" for n in range(1, 7)]
        assert [meal.soft for meal in entries] == [False] * 3 + [True] * 3
        assert entries[2].flavors == {"creamy_tuscan"}
        assert entries[3].flavors == {"honey_garlic", "honey_soy"}


@pytest.mark.parametrize(
    ("first", "second"),
    [
        ("Honey Garlic Pork Chops", "Honey Garlic Chicken Skillet"),
        ("Sweet Garlic Salmon", "Honey Soy Garlic Beef"),
        ("Creamy Tuscan Chicken", "Creamy Tuscan Salmon"),
        ("Creamy Garlic Tuscan Sausage Skillet", "Creamy Tuscan White Pasta"),
        ("Marry Me Chickpeas", "Creamy Tuscan Cod"),
        ("Chicken Fajitas", "Beef Fajitas"),
        ("Chickpea Coconut Curry", "Chickpea and Spinach Coconut Curry"),
    ],
)
def test_flavor_clones_rejected_across_proteins_and_weeks(first: str, second: str) -> None:
    previous = _meal_similarity_signature(first)
    candidate = _meal_similarity_signature(second)
    assert _is_too_similar_in_week(candidate, [previous])
    assert _is_too_similar_in_week(candidate, [], recent_flavors=previous.flavors)


@pytest.mark.parametrize(
    ("first", "second", "flavor"),
    [
        ("Beef with soy sauce, ginger and garlic", "Soy-ginger stir fry", "ginger_soy"),
        ("Garlic and rosemary", "Rosemary, thyme and garlic", "rosemary_garlic"),
        ("Spinach in sun-dried tomato cream", "Creamy tomato and spinach", "tomato_spinach_cream"),
    ],
)
def test_brief_ingredient_phrasing_preserves_sauce_identity(
    first: str, second: str, flavor: str
) -> None:
    previous = _meal_similarity_signature("Dinner", {"summary": first})
    candidate = _meal_similarity_signature("Salmon", description=second)
    assert flavor in previous.flavors & candidate.flavors
    assert _is_too_similar_in_week(candidate, [], recent_flavors=previous.flavors)


def test_brief_formats_leads_and_distinct_sauce_controls() -> None:
    assert not _is_too_similar_in_week(
        _meal_similarity_signature("Teriyaki Chicken"),
        [_meal_similarity_signature("Chicken Tikka Masala")],
    )
    assert _is_too_similar_in_week(
        _meal_similarity_signature("Crispy Beef"), [_meal_similarity_signature("Crispy Cod")]
    )
    assert _meal_similarity_signature("Buffalo Turkey Meatballs").protein == "turkey"
    assert _meal_similarity_signature("Chicken Meatballs").protein == "chicken"
    assert (
        "creamy_tuscan"
        in _meal_similarity_signature(
            "Pork", description="Spinach with sun-dried tomatoes in cream"
        ).flavors
    )
    for title in ("Beef Stroganoff", "Mushroom Ragu"):
        sig = _meal_similarity_signature(title, description="Over egg noodles")
        assert sig.archetype == "pasta_noodles"
        assert _is_too_similar_in_week(_meal_similarity_signature("Pork Lo Mein"), [sig])


async def test_recent_discovery_filters_cached_title_url_and_brief_before_prompt() -> None:
    context = _unit_context(uuid.uuid4())
    rows = [
        SearchResult(title=title, url=f"https://site{index}.example/recipe", snippet=brief)
        for index, (title, brief) in enumerate(
            [
                ("Baked Salmon", ""),
                ("Renamed Dinner", ""),
                ("Chicken", "Sweet garlic glaze"),
                ("Lamb Souvlaki", "Oregano"),
            ]
        )
    ]
    search = StubSearchProvider(results=rows)
    fetcher = StubRecipeFetcher()
    assert len((await discover_recipes(context, search, fetcher, desired_new=1)).results) == 4
    context.avoid_entries = [
        (None, "Baked Salmon", rows[1].url + "/"),
        (None, "Honey Garlic Pork", None),
    ]
    fresh = await discover_recipes(context, search, fetcher, desired_new=1)
    assert fresh.results[0] == rows[3]
    prompt = _weekly_prompt(context, fresh, planned_days=[1], desired_new=1, notes=None)
    assert rows[3].url in prompt
    assert all(row.url not in prompt for row in rows[:3])


def test_soft_flavor_yields_to_fresh_but_precedes_exact_identity() -> None:
    context = _unit_context(uuid.uuid4())
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, new_meal=_new_meal("Teriyaki Pork"))]}
    )
    avoid = [PlannedMeal(None, "Teriyaki Beef", None, frozenset({"teriyaki"}), soft=True)]
    for exact in (False, True):
        if exact:
            avoid.append((None, "Fresh Web Dinner", None))
        choices, _, _, _ = _resolve_weekly_choices(
            draft, context, _web_discovery(), [1], avoid, desired_new=1
        )
        assert choices[1].new_meal.title == ("Teriyaki Pork" if exact else "Fresh Web Dinner")


class _SequenceLLM(StubLLMProvider):
    def __init__(self, *drafts: list[dict]) -> None:
        super().__init__()
        self.drafts = iter(drafts)

    async def complete_json(self, **kwargs):
        self.set_json_fixture("SlimPlannedWeekDraft", {"slots": next(self.drafts)})
        return await super().complete_json(**kwargs)


async def test_incomplete_week_retries_once_naming_missing_days() -> None:
    slots = [_slot(day, new_meal=_new_meal(f"Dinner {day}")) for day in range(1, 6)]
    llm = _SequenceLLM(slots[:1], slots)
    draft = await _complete_weekly_draft(
        llm,
        _unit_context(uuid.uuid4()),
        DiscoveryContext([], {}, set()),
        planned_days=[1, 2, 3, 4, 5],
        desired_new=5,
        notes=None,
    )
    assert [slot.day_of_week for slot in draft.slots] == [1, 2, 3, 4, 5]
    assert len(llm.calls) == 2
    assert "Missing weekdays: Tuesday, Wednesday, Thursday, Friday" in llm.calls[1]["user_prompt"]


@pytest.mark.parametrize("rejected", ["Honey Garlic Pork", "Honey Garlic Chicken", None])
async def test_empty_search_single_targeted_replacement_preserves_locked_days(
    rejected: str | None,
) -> None:
    context = _unit_context(uuid.uuid4())
    context.avoid_entries = [(None, "Honey Garlic Pork", None)]
    slots = [_slot(1, new_meal=_new_meal("Maple Dijon Salmon", url=None))]
    if rejected:
        slots.append(_slot(5, new_meal=_new_meal(rejected, url=None)))
    draft = SlimPlannedWeekDraft.model_validate({"slots": slots})
    llm = _SequenceLLM(
        [_slot(5, new_meal=_new_meal("Beef Chili")), _slot(1, new_meal=_new_meal("Wrong Day"))]
    )
    choices, _, favorites, new = await _resolve_with_replacements(
        draft, llm, context, DiscoveryContext([], {}, set()), [1, 5], 2, 1.0, None, None
    )
    assert len(llm.calls) == 1 and llm.calls[0]["max_tokens"] == 700
    prompt = llm.calls[0]["user_prompt"]
    assert "ONLY for 5=Friday" in prompt and "maple dijon salmon" in prompt
    assert "RECENT FLAVOR PROFILES" in prompt and "honey garlic" in prompt
    assert choices[1].new_meal.title == "Maple Dijon Salmon"
    assert choices[5].new_meal.title == "Beef Chili"
    assert (favorites, new) == (0, 2)


async def test_search_title_flavor_survives_a_generic_scraped_title() -> None:
    context = _unit_context(uuid.uuid4())
    context.avoid_entries = [(None, "Honey Garlic Pork", None)]
    url = "https://recipes.example.com/chicken"
    discovery = await discover_recipes(
        context,
        StubSearchProvider(results=[SearchResult(title="Honey Garlic Chicken", url=url)]),
        StubRecipeFetcher({url: _scraped_dinner(url, "Roast Chicken")}),
        desired_new=1,
    )
    llm = _SequenceLLM([_slot(1, new_meal=_new_meal("Beef Stew", url=None))])
    choices, _, _, _ = await _resolve_with_replacements(
        SlimPlannedWeekDraft(slots=[]), llm, context, discovery, [1], 1, 1.0, None, None
    )
    assert len(llm.calls) == 1
    assert choices[1].new_meal.title == "Beef Stew"


async def test_failed_replacement_can_use_safe_recent_web_dinner() -> None:
    context = _unit_context(uuid.uuid4(), allergies=["peanuts"])
    url = "https://recipes.example.com/fish"
    context.avoid_entries = [(None, "Baked Salmon", url)]
    discovery = await discover_recipes(
        context,
        StubSearchProvider(results=[SearchResult(title="Baked Salmon", url=url)]),
        StubRecipeFetcher({url: _scraped_dinner(url, "Baked Salmon")}),
        desired_new=1,
    )
    llm = _SequenceLLM([_slot(1, new_meal=_new_meal("Peanut Chicken"))])
    choices, _, _, _ = await _resolve_with_replacements(
        SlimPlannedWeekDraft(slots=[]), llm, context, discovery, [1], 1, 1.0, None, None
    )
    assert len(llm.calls) == 1
    assert choices[1].new_meal.title == "Baked Salmon"


async def test_noodle_swap_cannot_lock_a_recent_flavor() -> None:
    context = _unit_context(uuid.uuid4())
    pasta, cod = _unit_favorite("Beef Pasta"), _unit_favorite("Honey Garlic Cod")
    pasta.source_url = cod.source_url = "https://recipes.example.com/shared"
    context.eligible_favorites.extend([pasta, cod])
    context.avoid_entries = [(None, "Honey Garlic Pork", None)]
    slots = [
        _slot(1, existing_meal_id=str(pasta.id)),
        _slot(2, new_meal=_new_meal("Shrimp Udon", url=None)),
    ]
    llm = _SequenceLLM([_slot(2, new_meal=_new_meal("Lamb Stew", url=None))])
    choices, _, favorites, new = await _resolve_with_replacements(
        SlimPlannedWeekDraft.model_validate({"slots": slots}),
        llm,
        context,
        DiscoveryContext([], {}, set()),
        [1, 2],
        1,
        0.5,
        None,
        None,
    )
    assert len(llm.calls) == 1
    assert "ONLY for 2=Tuesday" in llm.calls[0]["user_prompt"]
    assert (favorites, new) == (1, 1)
    assert choices[1].meal_id == pasta.id
    assert choices[2].new_meal.title == "Lamb Stew"


async def test_repair_balances_excess_new_dinners_before_locking() -> None:
    context = _unit_context(uuid.uuid4())
    first, second = _unit_favorite("Lamb Stew"), _unit_favorite("Turkey Burgers")
    context.eligible_favorites.extend([first, second])
    slots = [
        _slot(day, new_meal=_new_meal(title, url=None))
        for day, title in enumerate(["Maple Dijon Salmon", "Steak Tacos", "Steak Tacos"], 1)
    ]
    llm = _SequenceLLM([_slot(3, existing_meal_id=str(second.id))])
    choices, _, favorites, new = await _resolve_with_replacements(
        SlimPlannedWeekDraft.model_validate({"slots": slots}),
        llm,
        context,
        DiscoveryContext([], {}, set()),
        [1, 2, 3],
        1,
        0.33,
        None,
        None,
    )
    assert (favorites, new) == (2, 1)
    assert choices[1].meal_id == first.id
    assert choices[3].meal_id == second.id
    assert "monday: lamb stew" in llm.calls[0]["user_prompt"].lower()


async def test_replacement_revalidates_allergy_and_never_retries_again() -> None:
    context = _unit_context(uuid.uuid4(), allergies=["peanuts"])
    llm = _SequenceLLM([_slot(5, new_meal=_new_meal("Peanut Chicken"))])
    choices, warnings, _, _ = await _resolve_with_replacements(
        SlimPlannedWeekDraft(slots=[]),
        llm,
        context,
        DiscoveryContext([], {}, set()),
        [5],
        1,
        1.0,
        None,
        None,
    )
    assert len(llm.calls) == 1
    assert choices[5].slot_type == "skip"
    assert "conflicts with household allergies" in " ".join(warnings)


def test_six_week_rotation_scopes_all_sites_and_varies_q2() -> None:
    context = _unit_context(uuid.uuid4())
    sites = [f"food{index}.example" for index in range(8)]
    context.household.settings_json = {"preferred_recipe_sites": sites}
    context.avoid_entries = [(None, "Pork Carnitas", None)]
    context.profile = SimpleNamespace(
        deterministic=SimpleNamespace(
            preferred_cuisines=[],
            people=[],
            hard_allergies=[],
            household_dislikes=[],
            dietary_notes=None,
            household_name="Planner House",
        ),
        llm_brief=SimpleNamespace(
            search_query_themes=[
                "baked fish",
                "quick mexican pork carnitas",
                "lentil stew",
                "beef pie",
            ]
        ),
    )
    seen = []
    themes = []
    rng = random.Random(23)  # noqa: S311
    for _ in range(6):
        queries = _rich_search_queries(context, 5, None, rng)
        assert len(queries) == 4
        assert all(q.count("site:") == 2 for q in queries[:2])
        assert all("site:" not in q for q in queries[2:])
        seen.extend(re.findall(r"site:([\w.]+)", " ".join(queries)))
        themes.append(queries[1].split(") ")[1])
        context.week_start_date += timedelta(weeks=1)
    assert all(seen.count(site) == 3 for site in sites)
    assert all(left != right for left, right in zip(themes, themes[1:], strict=False))
    assert len(set(themes)) == 3
    assert "carnitas" not in " ".join(themes)

    # Two consecutive stale themes used to fall back to the same third theme.
    context.profile.llm_brief.search_query_themes = [
        "pork carnitas",
        "teriyaki chicken",
        "baked fish",
        "lamb stew",
    ]
    context.avoid_entries = [(None, "Pork Carnitas", None), (None, "Teriyaki Beef", None)]
    for _ in range(6):
        query = _rich_search_queries(context, 5, None, rng)[1]
        expected = ("baked fish", "lamb stew")[(context.week_start_date.toordinal() // 7) % 2]
        assert expected in query
        context.week_start_date += timedelta(weeks=1)

    context.profile.llm_brief.search_query_themes = ["baked fish", "pork carnitas", "lamb stew"]
    queries = []
    for _ in range(4):
        queries.append(_rich_search_queries(context, 5, None, rng)[1].split(") ")[1])
        context.week_start_date += timedelta(weeks=1)
    assert "carnitas" not in " ".join(queries)
    assert len(set(queries)) == 3


async def test_failed_coverage_retry_keeps_valid_dinners_for_repair() -> None:
    monday = _slot(1, new_meal=_new_meal("Pork Tenderloin"))
    llm = _SequenceLLM([monday], [{"day_of_week": 5}])
    draft = await _complete_weekly_draft(
        llm,
        _unit_context(uuid.uuid4()),
        DiscoveryContext([], {}, set()),
        planned_days=[1, 5],
        desired_new=2,
        notes=None,
    )
    assert [slot.day_of_week for slot in draft.slots] == [1]


async def test_renamed_recent_url_triggers_replacement_even_if_link_is_stripped() -> None:
    context = _unit_context(uuid.uuid4())
    url = "https://recipes.example.com/dal"
    context.avoid_entries = [(None, "Red Lentil Dal", url)]
    draft = SlimPlannedWeekDraft.model_validate(
        {"slots": [_slot(1, new_meal=_new_meal("Lentil Stew", url=url + "/#recipe"))]}
    )
    llm = _SequenceLLM([_slot(1, new_meal=_new_meal("Balsamic Pork", url=None))])
    choices, _, _, _ = await _resolve_with_replacements(
        draft, llm, context, DiscoveryContext([], {}, set()), [1], 1, 1.0, None, None
    )
    assert len(llm.calls) == 1
    assert choices[1].new_meal.title == "Balsamic Pork"
