"""Phase 4A: daily breakfast overrides and per-kid school lunch modes."""

import uuid

from httpx import AsyncClient

from tests.test_household_people import _add_person, _register
from tests.test_product_memory import _add_meal, _generate_plan


async def _create_routine(client: AsyncClient, **overrides: object) -> dict:
    payload: dict[str, object] = {
        "period": "breakfast",
        "title": "Weekday Cereal",
        "active_days": [1, 2, 3, 4, 5],
        "items": [
            {"display_name": "Cereal", "quantity": 1, "unit": "box", "per_occurrence": False},
            {"display_name": "Oatmeal", "quantity": 1, "unit": "box", "per_occurrence": False},
        ],
    }
    payload.update(overrides)
    resp = await client.post("/api/v1/routines", json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_breakfast_hydration_override_reset_and_tenant_isolation(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "p4a-bfast-a@example.com")
        await _register(client_b, "p4a-bfast-b@example.com")
        await _create_routine(client_a)
        meal = await _add_meal(client_a, "Dinner One")
        casserole = await _add_meal(client_a, "Breakfast Casserole", "Eggs")
        other_meal = await _add_meal(client_b, "Other Household Meal")
        plan = await _generate_plan(client_a, meal["id"])

        resp = await client_a.get("/api/v1/meal-plans/current")
        assert resp.status_code == 200
        slots = {slot["day_of_week"]: slot for slot in resp.json()["plan"]["slots"]}
        monday = slots[1]["breakfast"]
        assert monday is not None
        assert monday["mode"] == "options"
        assert monday["is_override"] is False
        assert "Cereal" in monday["options_text"]
        assert slots[0]["breakfast"] is None  # Sunday not covered by weekday routine

        # Cross-tenant meal_id rejected
        resp = await client_a.put(
            f"/api/v1/meal-plans/{plan['id']}/days/0/breakfast",
            json={"mode": "prepared_meal", "meal_id": other_meal["id"]},
        )
        assert resp.status_code in (400, 404), resp.text

        # Invalid day rejected
        resp = await client_a.put(
            f"/api/v1/meal-plans/{plan['id']}/days/7/breakfast",
            json={"mode": "skip"},
        )
        assert resp.status_code in (400, 422), resp.text

        # Valid prepared-meal override
        resp = await client_a.put(
            f"/api/v1/meal-plans/{plan['id']}/days/0/breakfast",
            json={"mode": "prepared_meal", "meal_id": casserole["id"]},
        )
        assert resp.status_code == 200, resp.text
        sunday = resp.json()["breakfast"]
        assert sunday["mode"] == "prepared_meal"
        assert sunday["meal_title"] == "Breakfast Casserole"
        assert sunday["is_override"] is True

        # Other household sees nothing
        resp = await client_b.put(
            f"/api/v1/meal-plans/{plan['id']}/days/0/breakfast",
            json={"mode": "skip"},
        )
        assert resp.status_code == 404

        # Reset to default
        resp = await client_a.put(
            f"/api/v1/meal-plans/{plan['id']}/days/0/breakfast",
            json={"mode": "options", "reset_to_default": True},
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["breakfast"] is None

        # Reset Monday falls back to routine
        resp = await client_a.put(
            f"/api/v1/meal-plans/{plan['id']}/days/1/breakfast",
            json={"mode": "skip"},
        )
        assert resp.json()["breakfast"]["mode"] == "skip"
        resp = await client_a.put(
            f"/api/v1/meal-plans/{plan['id']}/days/1/breakfast",
            json={"mode": "options", "reset_to_default": True},
        )
        assert resp.json()["breakfast"]["is_override"] is False
        assert resp.json()["breakfast"]["mode"] == "options"


async def test_lunch_hydration_cycle_and_tenant_isolation(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "p4a-lunch-a@example.com")
        await _register(client_b, "p4a-lunch-b@example.com")
        emma = await _add_person(client_a, name="Emma", allergies=[])
        leo = await _add_person(client_b, name="Leo", allergies=[])
        await _create_routine(
            client_a,
            period="school_lunch",
            title="School Lunchbox",
            person_id=emma["id"],
            items=[{"display_name": "Turkey wrap", "quantity": 1, "per_occurrence": True}],
        )
        meal = await _add_meal(client_a, "Dinner Two")
        plan = await _generate_plan(client_a, meal["id"])

        resp = await client_a.get("/api/v1/meal-plans/current")
        slots = {slot["day_of_week"]: slot for slot in resp.json()["plan"]["slots"]}
        monday_lunches = slots[1]["lunches"]
        assert len(monday_lunches) == 1
        assert monday_lunches[0]["person_name"] == "Emma"
        assert monday_lunches[0]["mode"] == "pack"
        assert monday_lunches[0]["is_override"] is False
        assert "Turkey wrap" in (monday_lunches[0]["summary"] or "")
        assert slots[0]["lunches"] == []  # Sunday hidden

        # Cross-tenant person rejected
        resp = await client_a.put(
            f"/api/v1/meal-plans/{plan['id']}/days/2/lunch",
            json={"person_id": leo["id"], "mode": "off"},
        )
        assert resp.status_code in (400, 404), resp.text

        # Valid override
        resp = await client_a.put(
            f"/api/v1/meal-plans/{plan['id']}/days/2/lunch",
            json={"person_id": emma["id"], "mode": "school_plus_snacks"},
        )
        assert resp.status_code == 200, resp.text
        lunch = next(row for row in resp.json()["lunches"] if row["person_id"] == emma["id"])
        assert lunch["mode"] == "school_plus_snacks"
        assert lunch["is_override"] is True

        resp = await client_b.put(
            f"/api/v1/meal-plans/{plan['id']}/days/2/lunch",
            json={"person_id": None, "mode": "off"},
        )
        assert resp.status_code == 404

        # Bogus person_id rejected
        resp = await client_a.put(
            f"/api/v1/meal-plans/{plan['id']}/days/2/lunch",
            json={"person_id": str(uuid.uuid4()), "mode": "off"},
        )
        assert resp.status_code in (400, 404)


async def test_prepared_breakfast_merges_into_shopping_list(client: AsyncClient) -> None:
    await _register(client, "p4a-shopping-bfast@example.com")
    meal = await _add_meal(client, "Dinner Three")
    casserole = await _add_meal(client, "Breakfast Casserole", "Casserole eggs")
    plan = await _generate_plan(client, meal["id"])

    resp = await client.put(
        f"/api/v1/meal-plans/{plan['id']}/days/0/breakfast",
        json={"mode": "prepared_meal", "meal_id": casserole["id"]},
    )
    assert resp.status_code == 200, resp.text

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    assert "casserole eggs" in items
    assert items["casserole eggs"]["source_type"] == "meal"


async def test_school_lunch_main_vs_snack_scaling(client: AsyncClient) -> None:
    await _register(client, "p4a-scaling@example.com")
    emma = await _add_person(client, name="Emma", allergies=[])
    resp = await client.post(
        "/api/v1/routines",
        json={
            "period": "school_lunch",
            "title": "Emma Lunchbox",
            "person_id": emma["id"],
            "active_days": [1, 2, 3, 4, 5],
            "items": [
                {
                    "display_name": "Turkey wrap",
                    "quantity": 1,
                    "per_occurrence": True,
                    "item_role": "main",
                },
                {
                    "display_name": "Apple",
                    "quantity": 1,
                    "per_occurrence": True,
                    "item_role": "snack",
                },
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    meal = await _add_meal(client, "Dinner Four")
    plan = await _generate_plan(client, meal["id"])

    # Baseline: 5 pack days -> 5 wraps, 5 apples
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    assert items["turkey wrap"]["quantity"] == 5.0
    assert items["apple"]["quantity"] == 5.0

    # Flip Tue/Fri to school_plus_snacks, Wed off -> 2 wraps (Mon/Thu), 4 apples
    for day, mode in ((2, "school_plus_snacks"), (5, "school_plus_snacks"), (3, "off")):
        resp = await client.put(
            f"/api/v1/meal-plans/{plan['id']}/days/{day}/lunch",
            json={"person_id": emma["id"], "mode": mode},
        )
        assert resp.status_code == 200, resp.text

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    assert items["turkey wrap"]["quantity"] == 2.0
    assert items["apple"]["quantity"] == 4.0


async def test_school_lunch_weekly_package_main_snack_roles(client: AsyncClient) -> None:
    await _register(client, "p4a-weekly-pkg@example.com")
    emma = await _add_person(client, name="Emma", allergies=[])
    resp = await client.post(
        "/api/v1/routines",
        json={
            "period": "school_lunch",
            "title": "Emma Lunchbox",
            "person_id": emma["id"],
            "active_days": [1, 2, 3, 4, 5],
            "items": [
                {
                    "display_name": "Sandwich bread",
                    "quantity": 1,
                    "unit": "loaf",
                    "per_occurrence": False,
                    "item_role": "main",
                },
                {
                    "display_name": "Yogurt tubes",
                    "quantity": 1,
                    "unit": "box",
                    "per_occurrence": False,
                    "item_role": "snack",
                },
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    meal = await _add_meal(client, "Dinner Five")
    plan = await _generate_plan(client, meal["id"])

    for day in (1, 2, 3, 4, 5):
        resp = await client.put(
            f"/api/v1/meal-plans/{plan['id']}/days/{day}/lunch",
            json={"person_id": emma["id"], "mode": "school_plus_snacks"},
        )
        assert resp.status_code == 200, resp.text

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    canonicals = {row["canonical_name"] for row in resp.json()["items"]}
    assert "sandwich bread" not in canonicals
    assert "yogurt tubes" in canonicals


async def test_item_role_defaults_and_preset_tags(client: AsyncClient) -> None:
    await _register(client, "p4a-roles@example.com")
    resp = await client.get("/api/v1/routines/presets")
    assert resp.status_code == 200
    preset = next(p for p in resp.json() if p["slug"] == "school-lunchbox")
    roles = {item["display_name"]: item["item_role"] for item in preset["items"]}
    assert roles["Apples"] == "snack"
    assert roles["Pretzel snack packs"] == "snack"
    assert roles["Yogurt tubes"] == "snack"
    assert roles["Sliced turkey"] == "main"
    assert roles["Sandwich bread"] == "main"

    resp = await client.post(
        "/api/v1/routines",
        json={
            "period": "school_lunch",
            "title": "Defaults",
            "active_days": [1],
            "items": [{"display_name": "Chips", "quantity": 1}],
        },
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["items"][0]["item_role"] == "main"


async def test_household_show_breakfast_lunch_toggle(client: AsyncClient) -> None:
    await _register(client, "p4a-toggle@example.com")
    resp = await client.get("/api/v1/households/current")
    assert resp.json()["show_breakfast_lunch_on_week"] is True
    resp = await client.patch(
        "/api/v1/households/current", json={"show_breakfast_lunch_on_week": False}
    )
    assert resp.status_code == 200, resp.text
    resp = await client.get("/api/v1/households/current")
    assert resp.json()["show_breakfast_lunch_on_week"] is False


async def test_breakfast_skip_decrements_per_occurrence_routine(client: AsyncClient) -> None:
    await _register(client, "p4a-bfast-skip@example.com")
    resp = await client.post(
        "/api/v1/routines",
        json={
            "period": "breakfast",
            "title": "Weekday Milk",
            "active_days": [1, 2, 3, 4, 5],
            "items": [
                {
                    "display_name": "Orange juice",
                    "quantity": 1,
                    "unit": "cup",
                    "per_occurrence": True,
                }
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    meal = await _add_meal(client, "Dinner Six")
    plan = await _generate_plan(client, meal["id"])

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    assert items["orange juice"]["quantity"] == 5.0

    resp = await client.put(
        f"/api/v1/meal-plans/{plan['id']}/days/1/breakfast",
        json={"mode": "skip"},
    )
    assert resp.status_code == 200
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    assert items["orange juice"]["quantity"] == 4.0


async def test_sibling_pack_preserved_on_household_routine(client: AsyncClient) -> None:
    """Devin Review finding 1: one kid flipping to school_plus_snacks must not drop
    packed-lunch mains for siblings still defaulting to pack on a shared routine."""
    await _register(client, "p4a-siblings@example.com")
    emma = await _add_person(client, name="Emma", allergies=[])
    await _add_person(client, name="Leo", allergies=[])
    resp = await client.post(
        "/api/v1/routines",
        json={
            "period": "school_lunch",
            "title": "Household Lunchbox",
            "person_id": None,
            "active_days": [1, 2, 3, 4, 5],
            "items": [
                {
                    "display_name": "Turkey wrap",
                    "quantity": 1,
                    "per_occurrence": True,
                    "item_role": "main",
                }
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    meal = await _add_meal(client, "Dinner Seven")
    plan = await _generate_plan(client, meal["id"])

    # Emma buys school lunch Tuesday; Leo has no override and still packs.
    resp = await client.put(
        f"/api/v1/meal-plans/{plan['id']}/days/2/lunch",
        json={"person_id": emma["id"], "mode": "school_plus_snacks"},
    )
    assert resp.status_code == 200, resp.text

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    # Leo still packs all 5 days -> wraps must not drop to 4.
    assert items["turkey wrap"]["quantity"] == 5.0


async def test_deleted_prepared_breakfast_meal_restores_routine_scaling(
    client: AsyncClient,
) -> None:
    """Devin Review finding 4: deleting the prepared breakfast meal (FK SET NULL)
    must not keep suppressing that day's per-occurrence breakfast routine items."""
    await _register(client, "p4a-deleted-bfast@example.com")
    resp = await client.post(
        "/api/v1/routines",
        json={
            "period": "breakfast",
            "title": "Weekday Juice",
            "active_days": [1],
            "items": [
                {
                    "display_name": "Orange juice",
                    "quantity": 1,
                    "unit": "cup",
                    "per_occurrence": True,
                }
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    meal = await _add_meal(client, "Dinner Eight")
    casserole = await _add_meal(client, "Breakfast Casserole", "Casserole eggs")
    plan = await _generate_plan(client, meal["id"])

    resp = await client.put(
        f"/api/v1/meal-plans/{plan['id']}/days/1/breakfast",
        json={"mode": "prepared_meal", "meal_id": casserole["id"]},
    )
    assert resp.status_code == 200, resp.text
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    assert "orange juice" not in items  # suppressed while casserole assigned

    resp = await client.delete(f"/api/v1/meals/{casserole['id']}")
    assert resp.status_code in (200, 204), resp.text

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    assert items["orange juice"]["quantity"] == 1.0  # routine item restored


async def test_pending_prepared_breakfast_blocks_shopping_generate(client: AsyncClient) -> None:
    """Devin Review finding 3: a prepared breakfast meal with unfinished/failed
    recipe preparation must block shopping generation like dinner meals do."""
    import uuid as _uuid

    from app.meals.models import Meal as _Meal
    from tests.conftest import TestSession as _TestSession

    await _register(client, "p4a-pending-bfast@example.com")
    meal = await _add_meal(client, "Dinner Nine")
    casserole = await _add_meal(client, "Breakfast Casserole", "Casserole eggs")
    plan = await _generate_plan(client, meal["id"])
    resp = await client.put(
        f"/api/v1/meal-plans/{plan['id']}/days/0/breakfast",
        json={"mode": "prepared_meal", "meal_id": casserole["id"]},
    )
    assert resp.status_code == 200, resp.text

    async with _TestSession() as session:
        row = await session.get(_Meal, _uuid.UUID(casserole["id"]))
        assert row is not None
        row.enrichment_status = "pending"
        await session.commit()

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 409, resp.text
