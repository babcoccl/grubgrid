"""Phase 3C: rotating breakfast and school lunch routines."""

from httpx import AsyncClient

from tests.test_household_people import _add_person, _register
from tests.test_product_memory import _add_meal, _add_store, _generate_plan


async def _create_routine(client: AsyncClient, **overrides: object) -> dict:
    payload: dict[str, object] = {
        "period": "school_lunch",
        "title": "Emma's School Lunchbox",
        "active_days": [5, 1, 2, 3, 4, 1],
        "items": [
            {
                "display_name": "Apples",
                "quantity": 1,
                "unit": "count",
                "category": "produce",
                "per_occurrence": True,
            },
            {
                "display_name": "Breakfast cereal — Frosted Flakes",
                "quantity": 1,
                "unit": "box",
                "category": "pantry",
                "per_occurrence": False,
            },
        ],
    }
    payload.update(overrides)
    resp = await client.post("/api/v1/routines", json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_routines_crud_presets_and_tenant_isolation(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "routine-a@example.com")
        await _register(client_b, "routine-b@example.com")
        person = await _add_person(client_a, name="Emma", allergies=[])
        store = await _add_store(client_a)

        resp = await client_a.get("/api/v1/routines/presets")
        assert resp.status_code == 200
        assert {preset["slug"] for preset in resp.json()} == {
            "weekday-cereal",
            "weekend-breakfast",
            "school-lunchbox",
        }

        routine = await _create_routine(client_a, person_id=person["id"])
        assert routine["active_days"] == [1, 2, 3, 4, 5]
        assert routine["person_name"] == "Emma"
        assert routine["items"][0]["canonical_name"] == "apples"

        resp = await client_a.patch(
            f"/api/v1/routines/{routine['id']}",
            json={
                "is_active": False,
                "items": [{"display_name": "Milk", "default_store_id": store["id"]}],
            },
        )
        assert resp.status_code == 200, resp.text
        updated = resp.json()
        assert updated["is_active"] is False
        assert updated["items"] == [
            {**updated["items"][0], "display_name": "Milk", "store_name": "Hannaford"}
        ]

        resp = await client_b.get("/api/v1/routines")
        assert resp.json() == []
        resp = await client_b.patch(f"/api/v1/routines/{routine['id']}", json={"title": "Hack"})
        assert resp.status_code == 404
        resp = await client_b.delete(f"/api/v1/routines/{routine['id']}")
        assert resp.status_code == 404

        resp = await client_a.delete(f"/api/v1/routines/{routine['id']}")
        assert resp.status_code == 204
        assert (await client_a.get("/api/v1/routines")).json() == []


async def test_routine_item_quantity_precision_rejected(client: AsyncClient) -> None:
    await _register(client, "routine-validation@example.com")
    resp = await client.post(
        "/api/v1/routines",
        json={
            "period": "breakfast",
            "title": "Precision",
            "active_days": [1],
            "items": [{"display_name": "Milk", "quantity": 0.001}],
        },
    )
    assert resp.status_code == 422

    resp = await client.post(
        "/api/v1/routines",
        json={
            "period": "breakfast",
            "title": "Long name",
            "active_days": [1],
            "items": [{"display_name": "x" * 161}],
        },
    )
    assert resp.status_code == 422


async def test_cross_tenant_person_and_store_rejected(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "routine-owner@example.com")
        await _register(client_b, "routine-other@example.com")
        person_b = await _add_person(client_b, name="Leo", allergies=[])
        store_b = await _add_store(client_b)

        resp = await client_a.post(
            "/api/v1/routines",
            json={
                "period": "breakfast",
                "title": "Bad",
                "person_id": person_b["id"],
                "active_days": [1],
            },
        )
        assert resp.status_code in (400, 404)
        resp = await client_a.post(
            "/api/v1/routines",
            json={
                "period": "breakfast",
                "title": "Bad",
                "active_days": [1],
                "items": [{"display_name": "Milk", "default_store_id": store_b["id"]}],
            },
        )
        assert resp.status_code in (400, 404)


async def test_routine_shopping_expansion_merge_links_and_exclusions(client: AsyncClient) -> None:
    await _register(client, "routine-shopping@example.com")
    person = await _add_person(client, name="Emma", allergies=[])
    routine = await _create_routine(client, person_id=person["id"])
    inactive = await _create_routine(
        client,
        title="Paused Routine",
        is_active=False,
        items=[{"display_name": "Paused item", "quantity": 1}],
    )
    assert inactive["is_active"] is False

    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Breakfast cereal — Frosted Flakes",
            "product_url": "https://www.hannaford.com/product/frosted-flakes/1",
            "product_label": "Frosted Flakes",
        },
    )
    assert resp.status_code == 200, resp.text

    resp = await client.post("/api/v1/shopping-lists/generate", json={"allow_staples_only": True})
    assert resp.status_code == 201, resp.text
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    apples = items["apples"]
    assert apples["quantity"] == 5.0
    assert apples["unit"] == "count"
    assert apples["source_type"] == "routine"
    assert apples["source_routine_titles"] == ["Emma's School Lunchbox"]
    cereal = items["breakfast cereal — frosted flakes"]
    assert cereal["quantity"] == 1.0
    assert cereal["unit"] == "box"
    assert cereal["preferred_product_url"] == "https://www.hannaford.com/product/frosted-flakes/1"
    assert "paused item" not in items

    resp = await client.post(
        "/api/v1/shopping-lists/generate",
        json={"allow_staples_only": True, "include_routines": False},
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["items"] == []

    resp = await client.patch(f"/api/v1/routines/{routine['id']}", json={"is_active": True})
    assert resp.status_code == 200
    meal = await _add_meal(client, "Milk Dinner", "milk")
    await _generate_plan(client, meal["id"])
    resp = await client.post(
        "/api/v1/routines",
        json={
            "period": "breakfast",
            "title": "Weekday Cereal",
            "active_days": [1, 2, 3, 4, 5],
            "items": [{"display_name": "Milk", "quantity": 1, "unit": "gallon"}],
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    milk = next(row for row in resp.json()["items"] if row["canonical_name"] == "milk")
    assert milk["source_type"] == "meal"
    assert milk["source_meal_titles"] == ["Milk Dinner"]
    assert milk["source_routine_titles"] == ["Weekday Cereal"]
