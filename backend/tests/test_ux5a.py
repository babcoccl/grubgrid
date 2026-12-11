"""UX5-A: kid-fork enrichment prompt contract + remembered custom breakfast/lunch options."""

from httpx import AsyncClient

from app.meals.enrichment import _enrichment_user_prompt
from tests.test_product_memory import _add_meal, _generate_plan, _register


def test_enrichment_prompt_requests_kid_notes_for_all_recipes_when_enabled() -> None:
    prompt = _enrichment_user_prompt("Sheet Pan Chicken", None, "\nScraped ingredients: chicken")
    assert "Always provide a concise, dish-specific kid_variation_notes tip" in prompt
    assert "Never repeat generic boilerplate" in prompt


def test_enrichment_prompt_disables_kid_notes_when_disabled() -> None:
    prompt = _enrichment_user_prompt("Tacos", None, enable_kid_forks=False)
    assert "Set kid_variation_notes to null" in prompt


async def test_custom_breakfast_option_remembered(client: AsyncClient) -> None:
    await _register(client, "ux5a-breakfast@example.com")
    meal = await _add_meal(client, "UX5A Dinner")
    plan = await _generate_plan(client, meal["id"])

    resp = await client.put(
        f"/api/v1/meal-plans/{plan['id']}/days/1/breakfast",
        json={"mode": "options", "options_text": "Avocado toast"},
    )
    assert resp.status_code == 200, resp.text

    resp = await client.get("/api/v1/households/current")
    assert resp.status_code == 200
    assert "Avocado toast" in resp.json()["custom_breakfast_options"]

    # Default presets are never remembered
    resp = await client.put(
        f"/api/v1/meal-plans/{plan['id']}/days/2/breakfast",
        json={"mode": "options", "options_text": "Cereal, Avocado toast"},
    )
    assert resp.status_code == 200, resp.text
    resp = await client.get("/api/v1/households/current")
    options = resp.json()["custom_breakfast_options"]
    assert options.count("Avocado toast") == 1
    assert "Cereal" not in options


async def test_custom_lunch_notes_remembered_and_hydrated(client: AsyncClient) -> None:
    await _register(client, "ux5a-lunch@example.com")
    resp = await client.post(
        "/api/v1/households/people",
        json={"name": "Emma", "role": "kid", "allergies": []},
    )
    assert resp.status_code in (200, 201), resp.text
    emma = resp.json()
    meal = await _add_meal(client, "UX5A Lunch Dinner")
    plan = await _generate_plan(client, meal["id"])

    resp = await client.put(
        f"/api/v1/meal-plans/{plan['id']}/days/1/lunch",
        json={"person_id": emma["id"], "mode": "pack", "notes": "Thermos pasta"},
    )
    assert resp.status_code == 200, resp.text

    resp = await client.get("/api/v1/households/current")
    assert "Thermos pasta" in resp.json()["custom_lunch_options"]

    resp = await client.get("/api/v1/meal-plans/current")
    assert resp.status_code == 200, resp.text
    slots = resp.json()["plan"]["slots"]
    monday = next(slot for slot in slots if slot["day_of_week"] == 1)
    emma_lunch = None
    for lunch in monday["lunches"]:
        if lunch["person_id"] == emma["id"]:
            emma_lunch = lunch
    assert emma_lunch["notes"] == "Thermos pasta"


async def test_patch_household_updates_custom_options(client: AsyncClient) -> None:
    await _register(client, "ux5a-patch@example.com")
    resp = await client.patch(
        "/api/v1/households/current",
        json={
            "custom_breakfast_options": ["Avocado toast", " avocado  TOAST ", "", "x" * 61],
            "custom_lunch_options": ["Thermos pasta"],
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["custom_breakfast_options"] == ["Avocado toast"]
    assert body["custom_lunch_options"] == ["Thermos pasta"]

    resp = await client.patch("/api/v1/households/current", json={"custom_lunch_options": []})
    assert resp.status_code == 200, resp.text
    assert resp.json()["custom_lunch_options"] == []

    resp = await client.get("/api/v1/households/current")
    assert resp.json()["custom_breakfast_options"] == ["Avocado toast"]
    assert resp.json()["custom_lunch_options"] == []
