"""ONBOARD-1: stock_mode staples, expanded starter pack, pantry auto-check."""

import uuid

from httpx import AsyncClient

from app.shopping.normalizer import matches_pantry_on_hand
from tests.test_shopping_and_feedback import (
    _add_meal,
    _generate_plan,
    _register,
)


async def test_starter_pack_expanded_unique_and_filterable(client: AsyncClient) -> None:
    await _register(client, "starter-pack@example.com")
    resp = await client.get("/api/v1/staples/starter-pack")
    assert resp.status_code == 200
    items = resp.json()
    assert len(items) >= 55
    canonicals = [" ".join(item["display_name"].strip().lower().split()) for item in items]
    assert len(canonicals) == len(set(canonicals))
    modes = {item["stock_mode"] for item in items}
    assert modes == {"buy_regularly", "always_on_hand"}
    groups = {item["staple_group"] for item in items}
    assert {"oils_vinegars", "spices", "condiments", "baking_dry"} <= groups

    resp = await client.get("/api/v1/staples/starter-pack?stock_mode=always_on_hand")
    assert resp.status_code == 200
    pantry_items = resp.json()
    assert pantry_items
    assert all(item["stock_mode"] == "always_on_hand" for item in pantry_items)
    assert len(pantry_items) >= 40
    assert all(item["cadence"] == "as_needed" for item in pantry_items)

    resp = await client.get("/api/v1/staples/starter-pack?stock_mode=buy_regularly")
    assert resp.status_code == 200
    buy_items = resp.json()
    assert buy_items
    assert all(item["stock_mode"] == "buy_regularly" for item in buy_items)
    names = {item["display_name"] for item in buy_items}
    assert {"Milk", "Eggs", "Sandwich bread"} <= names
    # Pure pantry items must not appear in the buy-regularly list.
    assert "Olive oil" not in names
    assert "Salt" not in names


async def test_staple_stock_mode_crud_and_defaults(client: AsyncClient) -> None:
    await _register(client, "stock-mode@example.com")

    # Omitted stock_mode defaults to buy_regularly.
    resp = await client.post("/api/v1/staples", json={"display_name": "Milk"})
    assert resp.status_code == 201, resp.text
    assert resp.json()["stock_mode"] == "buy_regularly"

    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Olive oil",
            "stock_mode": "always_on_hand",
            "cadence": "as_needed",
        },
    )
    assert resp.status_code == 201, resp.text
    oil = resp.json()
    assert oil["stock_mode"] == "always_on_hand"

    # Bulk persists stock_mode.
    resp = await client.post(
        "/api/v1/staples/bulk",
        json={
            "items": [
                {"display_name": "Salt", "stock_mode": "always_on_hand"},
                {"display_name": "Eggs"},
            ]
        },
    )
    assert resp.status_code == 201
    created = {item["display_name"]: item for item in resp.json()["created"]}
    assert created["Salt"]["stock_mode"] == "always_on_hand"
    assert created["Eggs"]["stock_mode"] == "buy_regularly"

    # Invalid stock_mode rejected.
    resp = await client.post(
        "/api/v1/staples", json={"display_name": "Bad", "stock_mode": "sometimes"}
    )
    assert resp.status_code == 422

    # PATCH updates stock_mode.
    resp = await client.patch(f"/api/v1/staples/{oil['id']}", json={"stock_mode": "buy_regularly"})
    assert resp.status_code == 200
    assert resp.json()["stock_mode"] == "buy_regularly"
    resp = await client.patch(f"/api/v1/staples/{oil['id']}", json={"stock_mode": "always_on_hand"})
    assert resp.status_code == 200
    assert resp.json()["stock_mode"] == "always_on_hand"

    # List filter.
    resp = await client.get("/api/v1/staples?stock_mode=always_on_hand")
    names = {item["display_name"] for item in resp.json()}
    assert names == {"Olive oil", "Salt"}
    resp = await client.get("/api/v1/staples?stock_mode=buy_regularly")
    names = {item["display_name"] for item in resp.json()}
    assert names == {"Milk", "Eggs"}


def test_pantry_normalizer_modifier_matching() -> None:
    pantry = {"olive oil", "salt", "black pepper", "soy sauce", "all-purpose flour", "butter"}
    assert matches_pantry_on_hand("olive oil", pantry)
    assert matches_pantry_on_hand("extra virgin olive oil", pantry)
    assert matches_pantry_on_hand("kosher salt", pantry)
    assert matches_pantry_on_hand("sea salt", pantry)
    assert matches_pantry_on_hand("freshly ground black pepper", pantry)
    assert matches_pantry_on_hand("low sodium soy sauce", pantry)
    assert matches_pantry_on_hand("all-purpose flour", pantry)
    assert matches_pantry_on_hand("unsalted butter", pantry)
    # No false positives.
    assert not matches_pantry_on_hand("boiled eggs", pantry)
    assert not matches_pantry_on_hand("chicken breast", pantry)
    assert not matches_pantry_on_hand("coconut flour", pantry)
    assert not matches_pantry_on_hand("oil", {"olive oil"})
    assert not matches_pantry_on_hand("oil", pantry)
    assert not matches_pantry_on_hand("salt and vinegar chips", pantry)
    assert not matches_pantry_on_hand("anything", set())


async def _plan_with_meal(client: AsyncClient, ingredients: list[dict]) -> None:
    meal = await _add_meal(client, f"Meal {uuid.uuid4().hex[:6]}", ingredients)
    await _generate_plan(client, [meal["id"]])


async def test_always_on_hand_not_auto_added_and_pantry_autocheck(client: AsyncClient) -> None:
    await _register(client, "pantry-autocheck@example.com")
    # Active always_on_hand staples with no recipe calling for them: never auto-added.
    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Olive oil",
            "stock_mode": "always_on_hand",
            "cadence": "as_needed",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Kosher salt box",
            "stock_mode": "always_on_hand",
            "cadence": "weekly",
        },
    )
    assert resp.status_code == 201, resp.text

    resp = await client.post("/api/v1/shopping-lists/generate", json={"allow_staples_only": True})
    assert resp.status_code == 201, resp.text
    assert resp.json()["items"] == []

    # Recipe ingredients matching pantry staples auto-check to have_at_home.
    await _plan_with_meal(
        client,
        [
            {"display_name": "Extra virgin olive oil", "quantity": 2.0, "unit": "tbsp"},
            {"display_name": "Chicken breast", "quantity": 1.0, "unit": "lb"},
        ],
    )
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    items = {item["canonical_name"]: item for item in resp.json()["items"]}
    oil = items["extra virgin olive oil"]
    assert oil["status"] == "have_at_home"
    assert oil["in_pantry"] is True
    chicken = items["chicken breast"]
    assert chicken["status"] == "needed"
    assert chicken["in_pantry"] is False
    # The pantry staples themselves are never auto-added as buy rows.
    assert "olive oil" not in items or items.get("olive oil", {}).get("source_type") != "staple"
    assert "kosher salt box" not in items


async def test_pantry_modifier_matching_end_to_end(client: AsyncClient) -> None:
    await _register(client, "pantry-modifiers@example.com")
    for name in ("Salt", "Black pepper", "All-purpose flour"):
        resp = await client.post(
            "/api/v1/staples",
            json={"display_name": name, "stock_mode": "always_on_hand", "cadence": "as_needed"},
        )
        assert resp.status_code == 201, resp.text

    await _plan_with_meal(
        client,
        [
            {"display_name": "Kosher salt", "quantity": 1.0, "unit": "tsp"},
            {"display_name": "Freshly ground black pepper", "quantity": 1.0, "unit": "tsp"},
            {"display_name": "All-purpose flour", "quantity": 2.0, "unit": "cup"},
            {"display_name": "Boiled eggs", "quantity": 2.0, "unit": "count"},
        ],
    )
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    items = {item["canonical_name"]: item for item in resp.json()["items"]}
    for canonical in ("kosher salt", "freshly ground black pepper", "all-purpose flour"):
        assert items[canonical]["status"] == "have_at_home", canonical
        assert items[canonical]["in_pantry"] is True, canonical
    # "oil" in pantry never false-matches unrelated items like boiled eggs.
    assert items["boiled eggs"]["status"] == "needed"
    assert items["boiled eggs"]["in_pantry"] is False


async def test_user_needed_override_preserved_on_regenerate(client: AsyncClient) -> None:
    await _register(client, "pantry-override@example.com")
    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Olive oil",
            "stock_mode": "always_on_hand",
            "cadence": "as_needed",
        },
    )
    assert resp.status_code == 201, resp.text
    await _plan_with_meal(
        client,
        [{"display_name": "Extra virgin olive oil", "quantity": 2.0, "unit": "tbsp"}],
    )
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    shopping = resp.json()
    oil = next(
        item for item in shopping["items"] if item["canonical_name"] == "extra virgin olive oil"
    )
    assert oil["status"] == "have_at_home"

    # User ran out: flip back to needed.
    resp = await client.patch(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{oil['id']}",
        json={"status": "needed"},
    )
    assert resp.status_code == 200

    # Refresh must not re-hide it.
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    oil = next(
        item for item in resp.json()["items"] if item["canonical_name"] == "extra virgin olive oil"
    )
    assert oil["status"] == "needed"
    # Still badged as a pantry item so the user understands the linkage.
    assert oil["in_pantry"] is True


async def test_buy_regularly_staple_overlap_not_autochecked(client: AsyncClient) -> None:
    await _register(client, "pantry-staple-overlap@example.com")
    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Olive oil",
            "stock_mode": "always_on_hand",
            "cadence": "as_needed",
        },
    )
    assert resp.status_code == 201, resp.text
    # Milk is a buy_regularly staple AND a recipe ingredient: must stay needed.
    resp = await client.post("/api/v1/staples", json={"display_name": "Milk", "cadence": "weekly"})
    assert resp.status_code == 201, resp.text
    resp = await client.post(
        "/api/v1/staples",
        json={"display_name": "Butter", "stock_mode": "always_on_hand", "cadence": "as_needed"},
    )
    assert resp.status_code == 201, resp.text

    await _plan_with_meal(
        client,
        [
            {"display_name": "Milk", "quantity": 1.0, "unit": "cup"},
            {"display_name": "Unsalted butter", "quantity": 2.0, "unit": "tbsp"},
        ],
    )
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    items = {item["canonical_name"]: item for item in resp.json()["items"]}
    assert items["milk"]["status"] == "needed"
    assert items["unsalted butter"]["status"] == "have_at_home"


async def test_pantry_tenant_isolation(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "pantry-a@example.com")
        await _register(client_b, "pantry-b@example.com")

        # Household B keeps olive oil always on hand; household A does not.
        resp = await client_b.post(
            "/api/v1/staples",
            json={
                "display_name": "Olive oil",
                "stock_mode": "always_on_hand",
                "cadence": "as_needed",
            },
        )
        assert resp.status_code == 201, resp.text

        for client, email in ((client_a, "a"), (client_b, "b")):
            await _plan_with_meal(
                client,
                [{"display_name": "Extra virgin olive oil", "quantity": 1.0, "unit": "tbsp"}],
            )
            resp = await client.post("/api/v1/shopping-lists/generate", json={})
            assert resp.status_code == 201, resp.text
            oil = next(
                item
                for item in resp.json()["items"]
                if item["canonical_name"] == "extra virgin olive oil"
            )
            if email == "a":
                assert oil["status"] == "needed"
                assert oil["in_pantry"] is False
            else:
                assert oil["status"] == "have_at_home"
                assert oil["in_pantry"] is True


def test_pantry_normalizer_varieties_and_slash_aliases() -> None:
    # Distinct varieties sharing a stripped base must never match.
    assert not matches_pantry_on_hand("dark chocolate chips", {"white chocolate chips"})
    assert not matches_pantry_on_hand("brown rice", {"white rice"})
    # Variety tokens are never stripped: conservative misses are acceptable,
    # false positives are not.
    assert not matches_pantry_on_hand("rice", {"white rice"})
    assert matches_pantry_on_hand("white rice", {"white rice"})
    # Modifier variants of the same base product match in both directions.
    assert matches_pantry_on_hand("unbleached all-purpose flour", {"all-purpose flour"})
    assert matches_pantry_on_hand("all-purpose flour", {"unbleached all-purpose flour"})
    # Compressed leading modifiers are not standalone ingredients.
    assert not matches_pantry_on_hand("vegetable / chicken broth", {"vegetable / canola oil"})
    # Salted is variety-significant; unsalted butter still matches a plain butter pantry.
    assert not matches_pantry_on_hand("unsalted butter", {"salted butter"})
    assert matches_pantry_on_hand("unsalted butter", {"butter"})
    assert not matches_pantry_on_hand("salted butter", {"unsalted butter"})
    # ...but a generic recipe ingredient is covered by a specific pantry variety.
    assert matches_pantry_on_hand("butter", {"salted butter"})
    assert matches_pantry_on_hand("butter", {"unsalted butter"})
    # Slash alternatives are judged per alternative: a pantry stocking both
    # varieties covers either recipe line.
    assert matches_pantry_on_hand("salted butter", {"salted / unsalted butter"})
    assert matches_pantry_on_hand("unsalted butter", {"salted / unsalted butter"})
    # ...but a pantry stocking only the opposing variety still conflicts.
    assert not matches_pantry_on_hand("unsalted butter", {"ghee / salted butter"})
    # Slash-combined pantry presets cover each alternative ingredient.
    assert matches_pantry_on_hand("canola oil", {"vegetable / canola oil"})
    assert matches_pantry_on_hand("vegetable oil", {"vegetable / canola oil"})
    assert matches_pantry_on_hand("panko", {"breadcrumbs / panko"})
    assert matches_pantry_on_hand("breadcrumbs", {"breadcrumbs / panko"})
    # ...without bleeding into unrelated ingredients.
    assert not matches_pantry_on_hand("sesame oil", {"vegetable / canola oil"})
    assert not matches_pantry_on_hand("vegetable broth", {"vegetable / canola oil"})


async def test_pantry_restock_survives_regeneration(client: AsyncClient) -> None:
    await _register(client, "pantry-restock@example.com")
    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Olive oil",
            "stock_mode": "always_on_hand",
            "cadence": "as_needed",
        },
    )
    assert resp.status_code == 201, resp.text
    staple = resp.json()

    # One-off restock: explicit add-to-list for the pantry staple.
    resp = await client.post(f"/api/v1/staples/{staple['id']}/add-to-list")
    assert resp.status_code == 200, resp.text

    resp = await client.get("/api/v1/shopping-lists/current")
    assert resp.status_code == 200
    shopping = resp.json()["shopping_list"]
    assert shopping is not None
    oil = next(item for item in shopping["items"] if item["canonical_name"] == "olive oil")

    # Regeneration must not drop the explicit restock request.
    resp = await client.post("/api/v1/shopping-lists/generate", json={"allow_staples_only": True})
    assert resp.status_code == 201, resp.text
    items = [item for item in resp.json()["items"] if item["canonical_name"] == "olive oil"]
    assert len(items) == 1
    assert items[0]["source_type"] == "manual"
    assert items[0]["status"] == oil["status"]
