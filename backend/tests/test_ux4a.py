"""UX4-A: unhandled-500 CORS resilience and minimal quick routine item creation."""

from collections.abc import AsyncIterator

from httpx import AsyncClient

from app.core.database import get_db
from app.main import app
from tests.test_household_people import _add_person, _register
from tests.test_product_memory import _add_meal, _generate_plan


async def test_unhandled_500_preserves_cors_and_sanitizes(client: AsyncClient) -> None:
    async def exploding_db() -> AsyncIterator[None]:
        raise RuntimeError("simulated post-redeploy failure")
        yield  # pragma: no cover

    app.dependency_overrides[get_db] = exploding_db
    try:
        resp = await client.get("/api/v1/health/ready", headers={"Origin": "http://localhost:5173"})
    finally:
        app.dependency_overrides.pop(get_db, None)

    assert resp.status_code == 500
    assert resp.json() == {"detail": "Internal server error"}
    assert "simulated" not in resp.text
    assert resp.headers["access-control-allow-origin"] == "http://localhost:5173"


async def test_minimal_quick_add_lunch_items_flow_to_shopping_list(client: AsyncClient) -> None:
    await _register(client, "ux4a-quickadd@example.com")
    emma = await _add_person(client, name="Emma", allergies=[])
    resp = await client.post(
        "/api/v1/routines",
        json={
            "period": "school_lunch",
            "title": "Emma's School Lunch",
            "person_id": emma["id"],
            "active_days": [1, 2, 3, 4, 5],
            "items": [
                {"display_name": "Sandwich bread", "item_role": "main"},
                {"display_name": "Peanut butter", "item_role": "main"},
                {"display_name": "Apples", "item_role": "snack"},
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    routine = resp.json()
    assert [item["display_name"] for item in routine["items"]] == [
        "Sandwich bread",
        "Peanut butter",
        "Apples",
    ]
    assert all(item["quantity"] is None and item["unit"] is None for item in routine["items"])

    meal = await _add_meal(client, "Quick Add Dinner")
    plan = await _generate_plan(client, meal["id"])

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    names = {row["canonical_name"] for row in resp.json()["items"]}
    assert {"sandwich bread", "peanut butter", "apples"} <= names

    # Flip Emma to school_plus_snacks on every weekday: pack-only main items drop
    # out entirely while snack items keep flowing in.
    for day in (1, 2, 3, 4, 5):
        resp = await client.put(
            f"/api/v1/meal-plans/{plan['id']}/days/{day}/lunch",
            json={"person_id": emma["id"], "mode": "school_plus_snacks"},
        )
        assert resp.status_code == 200, resp.text
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    names = {row["canonical_name"] for row in resp.json()["items"]}
    assert "apples" in names
    assert "sandwich bread" not in names
    assert "peanut butter" not in names
