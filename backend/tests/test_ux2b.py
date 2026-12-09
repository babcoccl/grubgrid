"""UX2-B: enable_kid_forks household setting, recipe_summary, planner kid fork gating."""

from datetime import date

from httpx import AsyncClient

from app.households.models import Household
from app.meals.models import Meal
from app.planner.engine import (
    PlannerContext,
    _meal_prompt_lines,
    _planner_system_prompt,
    _taste_profile,
    _weekly_prompt,
)
from tests.test_planner import _add_meal, _generate


async def _register(client: AsyncClient, email: str) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "UX2B House",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.patch(
        "/api/v1/households/current",
        json={"default_dinners_per_week": 5, "allergies": [], "confirm_allergies": True},
    )
    assert resp.status_code == 200, resp.text


async def test_enable_kid_forks_defaults_true_and_persists_false(client: AsyncClient) -> None:
    await _register(client, "kidtoggle@example.com")

    resp = await client.get("/api/v1/auth/me")
    assert resp.status_code == 200
    assert resp.json()["household"]["enable_kid_forks"] is True

    resp = await client.patch("/api/v1/households/current", json={"enable_kid_forks": False})
    assert resp.status_code == 200, resp.text
    assert resp.json()["enable_kid_forks"] is False

    resp = await client.get("/api/v1/auth/me")
    assert resp.json()["household"]["enable_kid_forks"] is False
    resp = await client.get("/api/v1/households/current")
    assert resp.json()["enable_kid_forks"] is False

    # Other settings in settings_json are preserved alongside the toggle.
    resp = await client.patch(
        "/api/v1/households/current",
        json={"preferred_recipe_sites": ["budgetbytes.com"]},
    )
    assert resp.status_code == 200
    resp = await client.get("/api/v1/households/current")
    assert resp.json()["enable_kid_forks"] is False
    assert resp.json()["preferred_recipe_sites"] == ["budgetbytes.com"]

    resp = await client.patch("/api/v1/households/current", json={"enable_kid_forks": True})
    assert resp.status_code == 200
    assert resp.json()["enable_kid_forks"] is True


async def test_recipe_summary_from_instructions_components_and_raw_input(
    client: AsyncClient,
) -> None:
    await _register(client, "summary@example.com")

    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Sheet Pan Chicken",
            "auto_enrich": False,
            "components": [
                {
                    "role": "main",
                    "name": "Sheet pan chicken",
                    "instructions": "Roast everything at 425F until crisp. Then rest and serve.",
                }
            ],
            "ingredients": [{"display_name": "Chicken thighs", "category": "meat"}],
        },
    )
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]

    resp = await client.get("/api/v1/meals")
    assert resp.status_code == 200
    summaries = {meal["id"]: meal for meal in resp.json()}
    assert summaries[meal_id]["recipe_summary"] == "Roast everything at 425F until crisp."

    resp = await client.get(f"/api/v1/meals/{meal_id}")
    assert resp.json()["recipe_summary"] == "Roast everything at 425F until crisp."

    # No instructions anywhere: falls back to comma-joined component names.
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Component Names Meal",
            "auto_enrich": False,
            "components": [
                {"role": "main", "name": "Baked ziti"},
                {"role": "side", "name": "Garlic bread"},
            ],
            "ingredients": [{"display_name": "Pasta", "category": "pantry"}],
        },
    )
    assert resp.status_code == 201, resp.text
    names_id = resp.json()["id"]

    # No components at all: falls back to truncated raw_input.
    long_input = "Taco night with all the fixings. " * 10
    resp = await client.post(
        "/api/v1/meals",
        json={"title": "Raw Input Meal", "raw_input": long_input, "auto_enrich": False},
    )
    assert resp.status_code == 201, resp.text
    raw_id = resp.json()["id"]

    resp = await client.get("/api/v1/meals", params={"status": "all"})
    summaries = {meal["id"]: meal for meal in resp.json()}
    assert summaries[names_id]["recipe_summary"] == "Baked ziti, Garlic bread"
    raw_summary = summaries[raw_id]["recipe_summary"]
    assert raw_summary is not None
    assert len(raw_summary) <= 140
    assert raw_summary.endswith("…")


async def test_recipe_summary_strips_leading_step_numbers(client: AsyncClient) -> None:
    await _register(client, "numbered@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Numbered Steps Meal",
            "auto_enrich": False,
            "components": [
                {
                    "role": "main",
                    "name": "Baked chicken",
                    "instructions": (
                        "Step 1. Preheat the oven to 425F. Step 2. Bake for 25 minutes."
                    ),
                }
            ],
            "ingredients": [{"display_name": "Chicken", "category": "meat"}],
        },
    )
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]
    resp = await client.get(f"/api/v1/meals/{meal_id}")
    assert resp.json()["recipe_summary"] == "Preheat the oven to 425F."


async def test_recipe_summary_preserves_leading_quantity(client: AsyncClient) -> None:
    await _register(client, "quantity@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Quantity Lead Meal",
            "auto_enrich": False,
            "components": [
                {
                    "role": "main",
                    "name": "Marinated chicken",
                    "instructions": "1 hour before serving, marinate the chicken. Then grill.",
                }
            ],
            "ingredients": [{"display_name": "Chicken", "category": "meat"}],
        },
    )
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]
    resp = await client.get(f"/api/v1/meals/{meal_id}")
    assert resp.json()["recipe_summary"] == "1 hour before serving, marinate the chicken."


async def test_recipe_summary_uses_names_when_no_main_component(client: AsyncClient) -> None:
    await _register(client, "sides@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Sides Only Meal",
            "auto_enrich": False,
            "components": [
                {"role": "side", "name": "Garlic bread", "instructions": "Bake until golden."},
                {"role": "side", "name": "Caesar salad"},
            ],
            "ingredients": [{"display_name": "Bread", "category": "bakery"}],
        },
    )
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]
    resp = await client.get(f"/api/v1/meals/{meal_id}")
    assert resp.json()["recipe_summary"] == "Garlic bread, Caesar salad"


def _kid_fork_context(enable: bool) -> PlannerContext:
    household = Household(name="House", settings_json={"enable_kid_forks": enable})
    meal = Meal(
        title="Tacos",
        source_type="text_casual",
        kid_variation_notes="Plain beef for kids.",
        tags={"proteins": ["beef"], "cuisines": ["mexican"], "cooking_methods": []},
        allergen_flags=[],
        prep_minutes=10,
        cook_minutes=20,
    )
    return PlannerContext(
        household=household,
        week_start_date=date(2026, 12, 7),
        deals=[],
        eligible_favorites=[meal],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
    )


def test_planner_prompts_include_kid_fork_guidance_when_enabled() -> None:
    context = _kid_fork_context(True)
    prompt = _weekly_prompt(
        context, _empty_discovery(), planned_days=[1], desired_new=0, notes=None
    )
    assert "kid forks" in _taste_profile(context.eligible_favorites, enable_kid_forks=True)
    assert "kid_fork=" in _meal_prompt_lines(context)
    assert "kid_variation_notes" not in _planner_system_prompt(context)
    assert "kid forks" in prompt


def test_planner_prompts_omit_kid_fork_guidance_when_disabled() -> None:
    context = _kid_fork_context(False)
    prompt = _weekly_prompt(
        context, _empty_discovery(), planned_days=[1], desired_new=0, notes=None
    )
    assert "kid forks" not in prompt
    assert "kid forks" not in _taste_profile(context.eligible_favorites, enable_kid_forks=False)
    assert "kid_fork=" not in _meal_prompt_lines(context)
    system = _planner_system_prompt(context)
    assert "kid_variation_notes" not in system
    assert "hours-ahead or night-before" in system
    assert "preheating the oven" in system


async def test_generate_plan_suppresses_custom_kid_notes_when_disabled(
    client: AsyncClient,
) -> None:
    await _register(client, "kidplan@example.com")
    await client.patch("/api/v1/households/current", json={"enable_kid_forks": False})
    await _add_meal(client, "Chicken Rice Bowls")

    plan = await _generate(client)
    slots = plan["slots"] if "slots" in plan else plan.get("days", [])
    assert slots, plan
    for slot in slots:
        assert slot.get("custom_kid_notes") in (None, "")


def _empty_discovery():
    from app.planner.engine import DiscoveryContext

    return DiscoveryContext(results=[], scraped={}, allowed_urls=set())
