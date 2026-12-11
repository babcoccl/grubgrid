import random
import uuid
from datetime import date

from httpx import AsyncClient

from app.households.models import Household
from app.households.profile import (
    HouseholdProfile,
    HouseholdProfileBrief,
    HouseholdProfileFacts,
    ProfileDinnerNightFact,
    ProfilePersonFact,
)
from app.meals.models import Meal
from app.planner.engine import DiscoveryContext, PlannerContext, _search_queries, _weekly_prompt
from tests.conftest import ClientFactory


async def register(client: AsyncClient, email: str) -> dict:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "Profile House",
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_cuisine_catalog_and_preferred_cuisine_normalization(client: AsyncClient) -> None:
    await register(client, "cuisines@example.com")

    resp = await client.get("/api/v1/households/cuisines")
    assert resp.status_code == 200
    catalog = resp.json()
    assert len(catalog) == 14
    assert {item["slug"] for item in catalog} >= {"italian", "mexican", "soups_stews"}
    assert (
        next(item for item in catalog if item["slug"] == "mexican")["label"] == "Mexican / Tex-Mex"
    )

    resp = await client.patch(
        "/api/v1/households/current",
        json={
            "preferred_cuisines": [
                "Italian",
                "mexican",
                "Mexican / Tex-Mex",
                "healthy bowls",
                "American Classics",
            ]
        },
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["preferred_cuisines"] == [
        "italian",
        "mexican",
        "healthy_bowls",
        "american",
    ]

    resp = await client.get("/api/v1/auth/me")
    assert resp.json()["household"]["preferred_cuisines"] == [
        "italian",
        "mexican",
        "healthy_bowls",
        "american",
    ]

    resp = await client.patch(
        "/api/v1/households/current", json={"preferred_cuisines": ["martian"]}
    )
    assert resp.status_code == 422


async def _seed_profile_facts(client: AsyncClient) -> str:
    resp = await client.patch(
        "/api/v1/households/current",
        json={
            "allergies": ["peanut"],
            "dislikes": ["mushrooms"],
            "dietary_notes": "Keep weeknights simple",
            "appliances": ["oven", "slow cooker"],
            "preferred_recipe_sites": ["budgetbytes.com"],
            "preferred_cuisines": ["italian", "mexican"],
            "confirm_allergies": True,
        },
    )
    assert resp.status_code == 200, resp.text

    resp = await client.post(
        "/api/v1/households/people",
        json={
            "name": "Alex",
            "role": "adult",
            "allergies": [],
            "likes": ["pasta"],
            "dislikes": [],
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.post(
        "/api/v1/households/people",
        json={
            "name": "Emma",
            "role": "kid",
            "allergies": ["milk"],
            "block_household_plan": True,
            "likes": ["tacos"],
            "dislikes": ["spicy food"],
        },
    )
    assert resp.status_code == 201, resp.text
    person_id = resp.json()["id"]

    resp = await client.put(
        "/api/v1/households/schedule",
        json={
            "days": [
                {
                    "day_of_week": 1,
                    "default_slot_type": "planned_meal",
                    "max_active_minutes": 30,
                    "preferred_appliances": ["oven"],
                    "allow_pre_prep": True,
                    "schedule_label": "Soccer night",
                }
            ]
        },
    )
    assert resp.status_code == 200, resp.text

    resp = await client.post(
        "/api/v1/households/stores",
        json={"name": "Hannaford", "chain_slug": "hannaford"},
    )
    assert resp.status_code == 201, resp.text

    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Olive oil",
            "category": "pantry",
            "stock_mode": "always_on_hand",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.post(
        "/api/v1/staples",
        json={"display_name": "Milk", "category": "dairy", "stock_mode": "buy_regularly"},
    )
    assert resp.status_code == 201, resp.text

    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Baked Ziti",
            "auto_enrich": False,
            "tags": {"proteins": ["beef"], "cuisines": ["italian"], "cooking_methods": ["oven"]},
        },
    )
    assert resp.status_code == 201, resp.text
    return person_id


async def test_household_profile_generation_exact_facts_and_persistence(
    client: AsyncClient,
) -> None:
    await register(client, "profile-generate@example.com")
    await _seed_profile_facts(client)

    resp = await client.post("/api/v1/households/profile/generate")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["schema_version"] == 1
    assert body["brief_source"] == "llm"
    assert body["updated_at"] is not None
    assert body["llm_brief"]["cooking_persona"]

    facts = body["deterministic"]
    assert facts["household_name"] == "Profile House"
    assert facts["adults_count"] == 1
    assert facts["kids_count"] == 1
    assert [person["name"] for person in facts["people"]] == ["Alex", "Emma"]
    assert facts["people"][1]["allergies"] == ["milk"]
    assert facts["people"][1]["block_household_plan"] is True
    assert facts["hard_allergies"] == ["peanut", "milk"]
    assert facts["household_dislikes"] == ["mushrooms"]
    assert facts["dietary_notes"] == "Keep weeknights simple"
    assert facts["appliances"] == ["oven", "slow_cooker"]
    assert facts["dinner_nights"] == [
        {
            "day_of_week": 1,
            "day_name": "Monday",
            "max_active_minutes": 30,
            "schedule_label": "Soccer night",
        },
        *[
            {
                "day_of_week": day,
                "day_name": day_name,
                "max_active_minutes": None,
                "schedule_label": None,
            }
            for day, day_name in enumerate(["Tuesday", "Wednesday", "Thursday", "Friday"], start=2)
        ],
    ]
    assert facts["preferred_cuisines"] == ["italian", "mexican"]
    assert facts["preferred_recipe_sites"] == ["budgetbytes.com"]
    assert facts["pantry_on_hand"] == ["Olive oil"]
    assert facts["stores"] == ["Hannaford"]
    assert facts["favorite_meal_titles"] == ["Baked Ziti"]

    resp = await client.get("/api/v1/households/profile")
    assert resp.status_code == 200
    assert resp.json()["deterministic"] == facts
    assert resp.json()["llm_brief"] == body["llm_brief"]


async def test_household_profile_llm_failure_falls_back_and_never_500s(
    client: AsyncClient, llm_provider
) -> None:
    await register(client, "profile-fallback@example.com")
    llm_provider.error = RuntimeError("model offline")

    resp = await client.post("/api/v1/households/profile/generate")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["brief_source"] == "fallback"
    assert body["llm_brief"]["cooking_persona"]
    assert body["llm_brief"]["weeknight_strategy"]
    assert 3 <= len(body["llm_brief"]["search_query_themes"]) <= 6
    assert [day["day_of_week"] for day in body["deterministic"]["dinner_nights"]] == [1, 2, 3, 4, 5]

    resp = await client.put(
        "/api/v1/households/schedule",
        json={
            "days": [
                {
                    "day_of_week": 1,
                    "default_slot_type": "skip",
                    "max_active_minutes": None,
                    "preferred_appliances": [],
                    "allow_pre_prep": True,
                    "schedule_label": None,
                }
            ]
        },
    )
    assert resp.status_code == 200, resp.text
    resp = await client.get("/api/v1/households/profile")
    assert [day["day_of_week"] for day in resp.json()["deterministic"]["dinner_nights"]] == [
        2,
        3,
        4,
        5,
    ]


async def test_household_profile_deterministic_facts_refresh_immediately(
    client: AsyncClient,
) -> None:
    await register(client, "profile-fresh@example.com")
    person_id = await _seed_profile_facts(client)
    resp = await client.post("/api/v1/households/profile/generate")
    assert resp.status_code == 200
    assert resp.json()["deterministic"]["hard_allergies"] == ["peanut", "milk"]

    resp = await client.patch("/api/v1/households/current", json={"allergies": ["cashew"]})
    assert resp.status_code == 200
    resp = await client.patch(
        f"/api/v1/households/people/{person_id}",
        json={"allergies": ["egg"], "block_household_plan": True},
    )
    assert resp.status_code == 200

    resp = await client.get("/api/v1/households/profile")
    assert resp.status_code == 200
    facts = resp.json()["deterministic"]
    assert facts["hard_allergies"] == ["cashew", "egg"]
    assert facts["people"][1]["allergies"] == ["egg"]


async def test_household_profile_tenant_isolation(client_factory: ClientFactory) -> None:
    async with client_factory() as alpha, client_factory() as beta:
        await register(alpha, "profile-a@example.com")
        await register(beta, "profile-b@example.com")
        await _seed_profile_facts(alpha)

        alpha_profile = (await alpha.post("/api/v1/households/profile/generate")).json()
        beta_profile = (await beta.get("/api/v1/households/profile")).json()
        assert alpha_profile["deterministic"]["people"]
        assert beta_profile["deterministic"]["people"] == []
        assert beta_profile["deterministic"]["hard_allergies"] == []

        beta_generate = (await beta.post("/api/v1/households/profile/generate")).json()
        alpha_after = (await alpha.get("/api/v1/households/profile")).json()
        assert beta_generate["deterministic"]["household_name"] == "Profile House"
        assert beta_generate["deterministic"]["people"] == []
        assert alpha_after["deterministic"]["people"] == alpha_profile["deterministic"]["people"]


def _profile_for_planner() -> HouseholdProfile:
    facts = HouseholdProfileFacts(
        household_name="Planner House",
        adults_count=2,
        kids_count=1,
        people=[
            ProfilePersonFact(
                name="Emma",
                role="kid",
                allergies=[],
                block_household_plan=False,
                likes=["pasta"],
                dislikes=[],
            )
        ],
        hard_allergies=[],
        household_dislikes=[],
        dietary_notes=None,
        appliances=["oven"],
        dinner_nights=[
            ProfileDinnerNightFact(
                day_of_week=1, day_name="Monday", max_active_minutes=30, schedule_label=None
            )
        ],
        preferred_cuisines=["italian"],
        preferred_recipe_sites=[],
        pantry_on_hand=["Olive oil", "Salt"],
        stores=[],
        favorite_meal_titles=[],
    )
    brief = HouseholdProfileBrief(
        cooking_persona="Practical Italian-leaning family kitchen.",
        weeknight_strategy="Use fast oven dinners.",
        flavor_directions=["italian"],
        kid_friendly_strategy="Keep sauce on the side.",
        protein_rotation_hints=["chicken"],
        search_query_themes=["easy italian baked chicken dinner"],
    )
    return HouseholdProfile(deterministic=facts, llm_brief=brief)


def test_planner_search_themes_never_leak_private_profile_details() -> None:
    profile = _profile_for_planner()
    profile.deterministic.household_name = "Family Kitchen"
    profile.deterministic.hard_allergies = ["peanut"]
    profile.llm_brief.search_query_themes = [
        "Family Kitchen weeknight dinner",
        "Emma peanut friendly dinner",
        "easy italian baked chicken dinner",
    ]
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
        profile=profile,
    )

    queries = _search_queries(context, desired_new=1, rng=random.Random(1))  # noqa: S311

    assert queries[0] == "easy italian baked chicken dinner recipe"
    assert all("emma" not in query.lower() for query in queries)
    assert all("peanut" not in query.lower() for query in queries)
    assert all("family kitchen" not in query.lower() for query in queries)


def test_planner_short_household_name_is_redacted_from_themes() -> None:
    profile = _profile_for_planner()
    profile.deterministic.household_name = "Al"
    profile.llm_brief.search_query_themes = [
        "Al family dinner",
        "easy italian baked chicken dinner",
    ]
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
        profile=profile,
    )

    queries = _search_queries(context, desired_new=1, rng=random.Random(1))  # noqa: S311

    assert queries[0] == "easy italian baked chicken dinner recipe"
    assert all(" al " not in f" {query.lower()} " for query in queries)


def test_planner_single_generic_household_name_does_not_block_themes() -> None:
    profile = _profile_for_planner()
    profile.deterministic.household_name = "Family"
    profile.llm_brief.search_query_themes = ["easy family weeknight dinner"]
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
        profile=profile,
    )

    queries = _search_queries(context, desired_new=1, rng=random.Random(1))  # noqa: S311

    assert queries[0] == "italian easy family weeknight dinner recipe"


def test_planner_family_household_name_does_not_block_family_themes() -> None:
    profile = _profile_for_planner()
    profile.deterministic.household_name = "The Smith Family"
    profile.llm_brief.search_query_themes = ["easy family weeknight dinner"]
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
        profile=profile,
    )

    queries = _search_queries(context, desired_new=1, rng=random.Random(1))  # noqa: S311

    assert queries[0] == "italian easy family weeknight dinner recipe"


def test_planner_theme_fallback_retains_favorite_protein() -> None:
    profile = _profile_for_planner()
    profile.llm_brief.search_query_themes = ["easy italian baked dinner"]
    favorite = Meal(title="Beef tacos", tags={"proteins": ["beef"]})
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[favorite],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
        profile=profile,
    )

    queries = _search_queries(context, desired_new=1, rng=random.Random(1))  # noqa: S311

    assert queries[0] == "easy italian baked dinner recipe"
    assert "beef" in queries[1]
    assert "chicken" not in queries[1]


def test_planner_theme_partial_cuisine_match_still_uses_selected_cuisine() -> None:
    profile = _profile_for_planner()
    profile.deterministic.preferred_cuisines = ["italian", "comfort"]
    profile.llm_brief.search_query_themes = ["comforting weeknight dinners"]
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
        profile=profile,
    )

    queries = _search_queries(context, desired_new=1)

    assert queries[0] == "italian comforting weeknight dinners recipe"


def test_planner_theme_does_not_blend_two_preferred_cuisines() -> None:
    profile = _profile_for_planner()
    profile.deterministic.preferred_cuisines = ["mexican", "italian"]
    profile.llm_brief.search_query_themes = ["easy italian baked dinner"]
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
        profile=profile,
    )

    queries = _search_queries(context, desired_new=1)

    assert queries[0] == "easy italian baked dinner recipe"
    assert "mexican" not in queries[0]


def test_planner_theme_queries_retain_preferred_cuisine_for_sale_rerolls() -> None:
    profile = _profile_for_planner()
    profile.llm_brief.search_query_themes = ["quick family dinner"]
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
        profile=profile,
    )

    queries = _search_queries(context, desired_new=1, rng=random.Random(1))  # noqa: S311
    sale_reroll_queries = ["easy family dinner chicken recipe sale", *queries]

    assert queries[0] == "italian quick family dinner recipe"
    assert any("italian" in query for query in sale_reroll_queries[:2])


def test_planner_stage_two_and_weekly_prompt_use_household_profile() -> None:
    profile = _profile_for_planner()
    context = PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json={}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
        profile=profile,
    )

    queries = _search_queries(
        context,
        desired_new=1,
        rng=random.Random(1),  # noqa: S311
    )
    assert any("easy italian baked chicken dinner" in query for query in queries)
    assert any("italian" in query for query in queries)

    prompt = _weekly_prompt(
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        planned_days=[1],
        desired_new=1,
        notes=None,
    )
    assert "[HOUSEHOLD PROFILE CONTRACT]" in prompt
    assert '"preferred_cuisines":["italian"]' in prompt
    assert '"pantry_on_hand":["Olive oil","Salt"]' in prompt
    assert "Practical Italian-leaning family kitchen" in prompt
    assert "[HARD ALLERGY EXCLUSIONS]" in prompt
