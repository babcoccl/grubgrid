import uuid

from httpx import AsyncClient

from app.adapters.exports.base import ExportItem
from app.adapters.exports.search_links import StoreSearchExportAdapter, build_item_search_url
from app.meals.models import Meal
from app.shopping.aggregator import IngredientInput, aggregate_items, normalize_unit
from tests.conftest import ClientFactory, TestSession


async def _register(client: AsyncClient, email: str) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "Shopping House",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.patch(
        "/api/v1/households/current",
        json={"default_dinners_per_week": 5, "allergies": [], "confirm_allergies": True},
    )
    assert resp.status_code == 200, resp.text


async def _add_hannaford(client: AsyncClient) -> dict:
    resp = await client.post(
        "/api/v1/households/stores",
        json={
            "name": "Hannaford",
            "chain_slug": "hannaford",
            "is_primary_curbside": True,
            "search_url_template": "https://www.hannaford.com/search?keyword={query}",
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _add_meal(
    client: AsyncClient,
    title: str,
    ingredients: list[dict],
) -> dict:
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": title,
            "auto_enrich": False,
            "tags": {"proteins": ["beef"], "cuisines": [], "cooking_methods": []},
            "components": [{"role": "main", "name": title}],
            "ingredients": ingredients,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _slot(day: int, meal_id: str) -> dict:
    return {
        "day_of_week": day,
        "existing_meal_id": meal_id,
        "new_meal": None,
        "custom_kid_notes": None,
        "custom_pre_prep_notes": None,
        "reasoning_badge": "Favorite",
        "matched_deal_ids": [],
    }


async def _generate_plan(client: AsyncClient, meal_ids: list[str]) -> dict:
    fixture = {"slots": [_slot(index + 1, meal_ids[index % len(meal_ids)]) for index in range(5)]}
    # The stub LLM fixture is overridden per-test via the planner engine; simplest path:
    # use the engine's own fixture by monkeypatching through dependency override is complex,
    # so create the plan through the real generate endpoint with the fixture injected.
    from app.core.deps import get_llm_provider
    from app.main import app

    provider = app.dependency_overrides.get(get_llm_provider, get_llm_provider)()
    provider.set_json_fixture("SlimPlannedWeekDraft", fixture)
    resp = await client.post(
        "/api/v1/meal-plans/generate",
        json={"dinners_count": len(meal_ids), "new_meal_ratio": 0.0},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _add_staple(client: AsyncClient, **kwargs) -> dict:
    resp = await client.post("/api/v1/staples", json={"display_name": "Milk", **kwargs})
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_normalize_unit_synonyms() -> None:
    assert normalize_unit("LBS") == "lb"
    assert normalize_unit("cups") == "cup"
    assert normalize_unit("packages") == "pack"
    assert normalize_unit("ea") == "count"
    assert normalize_unit(None) is None
    assert normalize_unit("sprigs") == "sprigs"


def test_aggregator_sums_compatible_units() -> None:
    items = aggregate_items(
        [
            IngredientInput("ground beef", "Ground beef", 1.0, "lb", "meat", "meal", uuid.uuid4()),
            IngredientInput("ground beef", "Ground beef", 1.5, "lbs", "meat", "meal", uuid.uuid4()),
            IngredientInput("salt", "Salt", 2.0, None, "pantry", "staple"),
            IngredientInput("salt", "Salt", 1.0, None, "pantry", "staple"),
        ]
    )
    beef = next(item for item in items if item.canonical_name == "ground beef")
    assert beef.quantity == 2.5
    assert beef.unit == "lb"
    assert beef.quantity_display == "2.5 lb"
    assert len(beef.source_meal_ids) == 2
    salt = next(item for item in items if item.canonical_name == "salt")
    assert salt.quantity == 3.0
    assert salt.unit is None
    assert salt.quantity_display == "3"


def test_hardened_unit_aliases_and_dozen_count_merge() -> None:
    assert normalize_unit("whole") == "count"
    assert normalize_unit("pieces") == "count"
    items = aggregate_items(
        [
            IngredientInput("eggs", "Eggs", 2.0, "whole", "dairy", "meal", uuid.uuid4()),
            IngredientInput("eggs", "Eggs", 1.0, "dozen", "dairy", "staple"),
        ]
    )
    assert len(items) == 1
    assert items[0].quantity_display == "14 count"
    assert items[0].quantity == 14.0
    assert items[0].unit == "count"

    standalone = aggregate_items([IngredientInput("eggs", "Eggs", 1.0, "dozen", "dairy", "staple")])
    assert standalone[0].quantity_display == "1 dozen"


def test_compound_salt_and_pepper_splits_and_merges() -> None:
    meal_id = uuid.uuid4()
    items = aggregate_items(
        [
            IngredientInput(
                "salt and black pepper",
                "Salt and black pepper",
                1.0,
                "tsp",
                "pantry",
                "meal",
                meal_id,
                None,
                "https://www.hannaford.com/product/salt-pepper-blend/1",
            ),
            IngredientInput("salt", "Salt", 1.0, "tsp", "pantry", "meal", uuid.uuid4()),
            IngredientInput(
                "black pepper", "Black Pepper", 2.0, "tsp", "pantry", "meal", uuid.uuid4()
            ),
        ]
    )
    salt = next(item for item in items if item.canonical_name == "salt")
    pepper = next(item for item in items if item.canonical_name == "black pepper")
    assert salt.quantity_display == "2 tsp"
    assert pepper.quantity_display == "3 tsp"
    assert salt.preferred_product_url is None
    assert pepper.preferred_product_url is None
    assert meal_id in salt.source_meal_ids
    assert meal_id in pepper.source_meal_ids


def test_aggregator_preserves_incompatible_units() -> None:
    items = aggregate_items(
        [
            IngredientInput("flour", "Flour", 1.0, "lb", "pantry", "meal", uuid.uuid4()),
            IngredientInput("flour", "Flour", 2.0, "cups", "pantry", "meal", uuid.uuid4()),
        ]
    )
    assert len(items) == 1
    assert items[0].quantity is None
    assert items[0].unit is None
    assert items[0].quantity_display == "1 lb + 2 cup"


def test_aggregator_merges_meal_and_staple() -> None:
    meal_id = uuid.uuid4()
    url = "https://www.hannaford.com/product/milk"
    items = aggregate_items(
        [
            IngredientInput("milk", "Milk", 1.0, "gallon", "dairy", "meal", meal_id),
            IngredientInput("milk", "Milk", 1.0, "gallons", "dairy", "staple", None, None, url),
        ]
    )
    assert len(items) == 1
    item = items[0]
    assert item.source_type == "meal"
    assert item.quantity == 2.0
    assert item.preferred_product_url == url
    assert item.source_meal_ids == [meal_id]


def test_search_export_adapter_links_and_formatting() -> None:
    template = "https://www.hannaford.com/search?keyword={query}"
    assert (
        build_item_search_url("Ground beef 80/20", template)
        == "https://www.hannaford.com/search?keyword=Ground+beef+80%2F20"
    )
    assert build_item_search_url("Milk", None) is None
    assert build_item_search_url("Milk", "javascript:alert(1)") is None
    assert build_item_search_url("Milk", template, "https://www.hannaford.com/p/1") == (
        "https://www.hannaford.com/p/1"
    )
    adapter = StoreSearchExportAdapter()
    result = adapter.export_items(
        store_name="Hannaford",
        items=[
            ExportItem(display_name="Ground beef", quantity=2.0, unit="lb"),
            ExportItem(display_name="Cheese sticks"),
        ],
        search_url_template=template,
    )
    assert "- Ground beef (2 lb)" in result.content
    assert "- Cheese sticks" in result.content
    assert any("keyword=Ground+beef" in link for link in result.links)


async def test_generate_requires_meal_plan(client: AsyncClient) -> None:
    await _register(client, "noplan@example.com")
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 404


async def test_generate_staples_only_without_meal_plan(client: AsyncClient) -> None:
    await _register(client, "staples-only@example.com")
    await _add_staple(client, display_name="Milk", cadence="weekly")
    await _add_staple(client, display_name="Bread", cadence="as_needed")

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 404

    resp = await client.post("/api/v1/shopping-lists/generate", json={"allow_staples_only": True})
    assert resp.status_code == 201, resp.text
    shopping = resp.json()
    assert shopping["meal_plan_id"] is None
    assert sorted(item["canonical_name"] for item in shopping["items"]) == ["bread", "milk"]
    assert shopping["items"][0]["source_type"] == "staple"

    item = next(entry for entry in shopping["items"] if entry["canonical_name"] == "milk")
    resp = await client.patch(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{item['id']}",
        json={"status": "have_at_home"},
    )
    assert resp.status_code == 200
    resp = await client.post(
        f"/api/v1/shopping-lists/{shopping['id']}/items",
        json={"display_name": "Paper towels", "category": "household"},
    )
    assert resp.status_code == 201
    resp = await client.post("/api/v1/shopping-lists/generate", json={"allow_staples_only": True})
    assert resp.status_code == 201
    items = resp.json()["items"]
    assert (
        next(entry for entry in items if entry["canonical_name"] == "milk")["status"]
        == "have_at_home"
    )
    assert any(
        entry["source_type"] == "manual" and entry["display_name"] == "Paper towels"
        for entry in items
    )


async def test_first_planned_list_reuses_staples_only_list(client: AsyncClient) -> None:
    await _register(client, "staples-transition@example.com")
    await _add_staple(client, display_name="Milk", cadence="weekly")
    resp = await client.post("/api/v1/shopping-lists/generate", json={"allow_staples_only": True})
    assert resp.status_code == 201, resp.text
    original = resp.json()
    milk = next(item for item in original["items"] if item["canonical_name"] == "milk")
    resp = await client.patch(
        f"/api/v1/shopping-lists/{original['id']}/items/{milk['id']}",
        json={"status": "have_at_home"},
    )
    assert resp.status_code == 200
    resp = await client.post(
        f"/api/v1/shopping-lists/{original['id']}/items",
        json={"display_name": "Paper towels", "category": "household"},
    )
    assert resp.status_code == 201

    meal = await _add_meal(
        client,
        "Tacos",
        [{"display_name": "Ground beef", "quantity": 1.0, "unit": "lb", "category": "meat"}],
    )
    plan = await _generate_plan(client, [meal["id"]])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    shopping = resp.json()
    assert shopping["id"] == original["id"]
    assert shopping["meal_plan_id"] == plan["id"]
    items = {item["canonical_name"]: item for item in shopping["items"]}
    assert items["milk"]["status"] == "have_at_home"
    assert "paper towels" in items
    assert "ground beef" in items


async def test_completed_staple_reopens_when_plan_needs_more(client: AsyncClient) -> None:
    await _register(client, "staples-quantity@example.com")
    await _add_staple(
        client,
        display_name="Milk",
        cadence="weekly",
        default_quantity=1.0,
        default_unit="gallon",
        category="dairy",
    )
    resp = await client.post("/api/v1/shopping-lists/generate", json={"allow_staples_only": True})
    assert resp.status_code == 201, resp.text
    original = resp.json()
    milk = next(item for item in original["items"] if item["canonical_name"] == "milk")
    resp = await client.patch(
        f"/api/v1/shopping-lists/{original['id']}/items/{milk['id']}",
        json={"status": "purchased"},
    )
    assert resp.status_code == 200

    meal = await _add_meal(
        client,
        "Milk pancakes",
        [{"display_name": "Milk", "quantity": 2.0, "unit": "gallon", "category": "dairy"}],
    )
    await _generate_plan(client, [meal["id"]])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    shopping = resp.json()
    milk = next(item for item in shopping["items"] if item["canonical_name"] == "milk")
    assert milk["status"] == "needed"

    resp = await client.get(f"/api/v1/shopping-lists/{shopping['id']}/export")
    assert resp.status_code == 200, resp.text
    assert "Milk" in resp.json()["full_text"]


async def test_starred_deal_wins_over_unstarred_same_ingredient(client: AsyncClient) -> None:
    await _register(client, "featured-deal@example.com")
    hannaford = await _add_hannaford(client)
    resp = await client.post(
        "/api/v1/households/stores", json={"name": "Aldi", "chain_slug": "aldi"}
    )
    assert resp.status_code == 201, resp.text
    aldi = resp.json()
    meal = await _add_meal(
        client,
        "Tacos",
        [{"display_name": "Ground beef", "quantity": 1.0, "unit": "lb", "category": "meat"}],
    )
    await _generate_plan(client, [meal["id"]])
    for store, price, featured in (
        (hannaford, "$4.99/lb", False),
        (aldi, "$2.99/lb", True),
    ):
        resp = await client.post(
            "/api/v1/deals",
            json={
                "store_id": store["id"],
                "item_name": "Ground beef",
                "normalized_ingredient": "ground beef",
                "sale_price_text": price,
                "is_featured": featured,
            },
        )
        assert resp.status_code == 201, resp.text

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    beef = next(item for item in resp.json()["items"] if item["canonical_name"] == "ground beef")
    assert beef["deal_badge"] == "Aldi $2.99/lb"
    assert beef["store_id"] == aldi["id"]


async def test_generate_merges_meals_staples_deals_and_stores(client: AsyncClient) -> None:
    await _register(client, "gen@example.com")
    store = await _add_hannaford(client)
    beef_ing = {"display_name": "Ground beef", "quantity": 1.0, "unit": "lb", "category": "meat"}
    meal = await _add_meal(client, "Tacos", [beef_ing])
    chili = await _add_meal(
        client,
        "Chili",
        [{"display_name": "Ground beef", "quantity": 1.5, "unit": "lbs", "category": "meat"}],
    )
    staple = await _add_staple(
        client,
        display_name="Eggs",
        default_quantity=1.0,
        default_unit="dozen",
        category="dairy",
    )
    await _add_staple(client, display_name="Bread", cadence="as_needed")
    inactive = await _add_staple(client, display_name="Soda", is_active=False)
    assert inactive["is_active"] is False
    resp = await client.post(
        "/api/v1/deals",
        json={
            "store_id": store["id"],
            "item_name": "Ground beef",
            "normalized_ingredient": "ground beef",
            "sale_price_text": "$3.99/lb",
        },
    )
    assert resp.status_code == 201, resp.text

    plan = await _generate_plan(client, [meal["id"], chili["id"]])
    assert plan["id"]

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    shopping = resp.json()
    names = {item["canonical_name"]: item for item in shopping["items"]}
    assert "ground beef" in names
    beef = names["ground beef"]
    # 1 lb + 1.5 lbs summed across both dinners
    assert beef["quantity"] == 2.5
    assert beef["unit"] == "lb"
    assert "Tacos" in beef["source_meal_titles"]
    assert beef["deal_badge"] == "Hannaford $3.99/lb"
    assert beef["store_id"] == store["id"]
    assert "hannaford.com/search?keyword=" in (beef["store_search_url"] or "")
    assert "eggs" in names
    assert names["eggs"]["quantity_display"] == "1 dozen"
    assert "bread" in names  # UX2-C: all cadences included by default
    assert "soda" not in names  # inactive excluded
    assert staple["id"]

    # include as-needed staples when requested
    resp = await client.post(
        "/api/v1/shopping-lists/generate",
        json={"staple_cadences": ["weekly", "biweekly", "as_needed"]},
    )
    assert resp.status_code == 201, resp.text
    names = {item["canonical_name"]: item for item in resp.json()["items"]}
    assert "bread" in names


async def test_generate_rejects_blocked_allergen_meals_until_replaced(
    client: AsyncClient,
) -> None:
    await _register(client, "blocked-shopping@example.com")
    safe = await _add_meal(
        client,
        "Tacos",
        [{"display_name": "Ground beef", "quantity": 1.0, "unit": "lb", "category": "meat"}],
    )
    blocked_dinner = await _add_meal(
        client,
        "Caesar chicken",
        [
            {"display_name": "Chicken", "category": "meat"},
            {"display_name": "Caesar dressing", "category": "pantry"},
        ],
    )
    blocked_breakfast = await _add_meal(
        client,
        "Caesar breakfast casserole",
        [
            {"display_name": "Casserole eggs", "category": "dairy"},
            {"display_name": "Caesar dressing", "category": "pantry"},
        ],
    )
    plan = await _generate_plan(client, [safe["id"], blocked_dinner["id"]])
    resp = await client.put(
        f"/api/v1/meal-plans/{plan['id']}/days/0/breakfast",
        json={"mode": "prepared_meal", "meal_id": blocked_breakfast["id"]},
    )
    assert resp.status_code == 200, resp.text
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text

    resp = await client.patch("/api/v1/households/current", json={"allergies": ["fish"]})
    assert resp.status_code == 200, resp.text
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 409, resp.text
    detail = resp.json()["detail"]
    assert "Replace allergy-blocked planned meals" in detail
    assert "Caesar chicken" in detail
    assert "Caesar breakfast casserole" in detail
    current = await client.get("/api/v1/shopping-lists/current")
    assert current.status_code == 200, current.text
    current_names = {item["canonical_name"] for item in current.json()["shopping_list"]["items"]}
    assert "ground beef" in current_names

    for slot in plan["slots"]:
        if slot["meal_id"] == blocked_dinner["id"]:
            resp = await client.patch(
                f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
                json={"slot_type": "skip"},
            )
            assert resp.status_code == 200, resp.text
    resp = await client.put(
        f"/api/v1/meal-plans/{plan['id']}/days/0/breakfast",
        json={"mode": "skip"},
    )
    assert resp.status_code == 200, resp.text

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    names = {item["canonical_name"] for item in resp.json()["items"]}
    assert "ground beef" in names
    assert "chicken" not in names
    assert "caesar dressing" not in names
    assert "casserole eggs" not in names


async def test_generate_honors_person_allergen_block_mode(client: AsyncClient) -> None:
    await _register(client, "person-block-shopping@example.com")
    meal = await _add_meal(
        client,
        "Caesar chicken",
        [
            {"display_name": "Chicken", "category": "meat"},
            {"display_name": "Caesar dressing", "category": "pantry"},
        ],
    )
    person = await client.post(
        "/api/v1/households/people",
        json={
            "name": "Emma",
            "role": "kid",
            "allergies": ["fish"],
            "block_household_plan": False,
        },
    )
    assert person.status_code == 201, person.text
    await _generate_plan(client, [meal["id"]])

    allowed = await client.post("/api/v1/shopping-lists/generate", json={})
    assert allowed.status_code == 201, allowed.text
    assert "chicken" in {item["canonical_name"] for item in allowed.json()["items"]}

    blocked = await client.patch(
        f"/api/v1/households/people/{person.json()['id']}",
        json={"block_household_plan": True},
    )
    assert blocked.status_code == 200, blocked.text
    rejected = await client.post("/api/v1/shopping-lists/generate", json={})
    assert rejected.status_code == 409, rejected.text
    assert "Caesar chicken" in rejected.json()["detail"]


async def test_regenerate_preserves_manual_and_statuses(client: AsyncClient) -> None:
    await _register(client, "preserve@example.com")
    await _add_hannaford(client)
    meal = await _add_meal(
        client,
        "Tacos",
        [{"display_name": "Ground beef", "quantity": 1.0, "unit": "lb", "category": "meat"}],
    )
    await _generate_plan(client, [meal["id"]])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    shopping = resp.json()
    list_id = shopping["id"]
    beef = next(item for item in shopping["items"] if item["canonical_name"] == "ground beef")

    resp = await client.post(
        f"/api/v1/shopping-lists/{list_id}/items",
        json={"display_name": "Birthday candles", "category": "household"},
    )
    assert resp.status_code == 201, resp.text
    manual = resp.json()
    assert manual["source_type"] == "manual"

    resp = await client.patch(
        f"/api/v1/shopping-lists/{list_id}/items/{beef['id']}", json={"status": "purchased"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "purchased"

    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    items = {item["canonical_name"]: item for item in resp.json()["items"]}
    assert "birthday candles" in items
    assert items["ground beef"]["status"] == "purchased"


async def test_item_operations_and_export(client: AsyncClient) -> None:
    await _register(client, "ops@example.com")
    await _add_hannaford(client)
    meal = await _add_meal(
        client,
        "Tacos",
        [{"display_name": "Ground beef", "quantity": 1.0, "unit": "lb", "category": "meat"}],
    )
    await _generate_plan(client, [meal["id"]])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    shopping = resp.json()
    list_id = shopping["id"]
    beef = next(item for item in shopping["items"] if item["canonical_name"] == "ground beef")

    # toggle have_at_home / in_cart
    for value in ("have_at_home", "in_cart"):
        resp = await client.patch(
            f"/api/v1/shopping-lists/{list_id}/items/{beef['id']}", json={"status": value}
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["status"] == value

    # add manual, then delete it
    resp = await client.post(
        f"/api/v1/shopping-lists/{list_id}/items", json={"display_name": "Paper towels"}
    )
    assert resp.status_code == 201, resp.text
    manual_id = resp.json()["id"]
    resp = await client.delete(f"/api/v1/shopping-lists/{list_id}/items/{manual_id}")
    assert resp.status_code == 204
    resp = await client.delete(f"/api/v1/shopping-lists/{list_id}/items/{manual_id}")
    assert resp.status_code == 404

    # export excludes have_at_home/purchased, includes in_cart
    resp = await client.get(f"/api/v1/shopping-lists/{list_id}/export")
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert "Ground beef" in payload["full_text"]

    await client.patch(
        f"/api/v1/shopping-lists/{list_id}/items/{beef['id']}", json={"status": "purchased"}
    )
    resp = await client.get(f"/api/v1/shopping-lists/{list_id}/export")
    assert "Ground beef" not in resp.json()["full_text"]


async def test_feedback_ratings_blocking_and_restore(client: AsyncClient) -> None:
    await _register(client, "feedback@example.com")
    meal = await _add_meal(client, "Tacos", [])

    resp = await client.post(f"/api/v1/meals/{meal['id']}/feedback", json={"rating": "loved"})
    assert resp.status_code == 201, resp.text
    assert resp.json()["meal_avg_rating"] == 5.0
    resp = await client.post(f"/api/v1/meals/{meal['id']}/feedback", json={"rating": "ok"})
    assert resp.json()["meal_avg_rating"] == 4.0

    resp = await client.get(f"/api/v1/meals/{meal['id']}/feedback")
    assert resp.status_code == 200
    history = resp.json()
    assert len(history) == 2
    assert {entry["rating"] for entry in history} == {"loved", "ok"}
    assert history[0]["created_at"] >= history[1]["created_at"]

    resp = await client.post(
        f"/api/v1/meals/{meal['id']}/feedback",
        json={"rating": "never_again", "notes": "kids hated it"},
    )
    assert resp.json()["meal_status"] == "blocked"

    resp = await client.get(f"/api/v1/meals/{meal['id']}")
    assert resp.json()["status"] == "blocked"

    resp = await client.post(f"/api/v1/meals/{meal['id']}/feedback", json={"rating": "loved"})
    assert resp.json()["meal_status"] == "active"


async def test_positive_feedback_promotes_candidate_meal_to_active(client: AsyncClient) -> None:
    await _register(client, "candidate-feedback@example.com")
    meal = await _add_meal(client, "Candidate tacos", [])
    from app.meals.models import Meal
    from tests.conftest import TestSession

    async with TestSession() as session:
        row = await session.get(Meal, uuid.UUID(meal["id"]))
        assert row is not None
        row.status = "candidate"
        await session.commit()

    resp = await client.post(f"/api/v1/meals/{meal['id']}/feedback", json={"rating": "loved"})

    assert resp.status_code == 201, resp.text
    assert resp.json()["meal_status"] == "active"
    detail = await client.get(f"/api/v1/meals/{meal['id']}")
    assert detail.json()["status"] == "active"


async def test_blocked_meals_excluded_from_planner(client: AsyncClient) -> None:
    await _register(client, "blocked@example.com")
    meal = await _add_meal(client, "Tacos", [])
    resp = await client.post(f"/api/v1/meals/{meal['id']}/feedback", json={"rating": "never_again"})
    assert resp.status_code == 201

    # Stage 1 planner context excludes blocked meals from favorites.
    from sqlalchemy import select

    from app.core.deps import AuthContext
    from app.households.models import Household, User
    from app.planner.engine import load_planner_context
    from tests.conftest import TestSession

    async with TestSession() as db:
        user = await db.scalar(select(User).where(User.email == "blocked@example.com"))
        household = await db.scalar(select(Household).order_by(Household.created_at.desc()))
        ctx = AuthContext(
            user_id=user.id,
            household_id=household.id,
            role="owner",
            email=user.email,
            display_name=user.display_name,
        )
        from datetime import date as date_type

        context = await load_planner_context(
            db, ctx, week_start_date=date_type(2026, 12, 6), use_deals=False
        )
        favorite_ids = {favorite.id for favorite in context.eligible_favorites}
        assert meal["id"] not in {str(value) for value in favorite_ids}


async def test_slot_feedback_hydrates_on_current_plan(client: AsyncClient) -> None:
    await _register(client, "slotfb@example.com")
    meal = await _add_meal(client, "Tacos", [])
    plan = await _generate_plan(client, [meal["id"]])
    slot = next(row for row in plan["slots"] if row["meal_id"] == meal["id"])
    resp = await client.post(
        f"/api/v1/meals/{meal['id']}/feedback",
        json={"rating": "loved", "meal_plan_slot_id": slot["id"], "notes": "great"},
    )
    assert resp.status_code == 201, resp.text
    resp = await client.get("/api/v1/meal-plans/current")
    assert resp.status_code == 200
    plan_out = resp.json()["plan"]
    hydrated = next(row for row in plan_out["slots"] if row["id"] == slot["id"])
    assert hydrated["latest_feedback"]["rating"] == "loved"
    assert hydrated["meal"]["avg_rating"] == 5.0

    resp = await client.post(
        f"/api/v1/meals/{meal['id']}/feedback",
        json={"rating": "ok", "meal_plan_slot_id": str(uuid.uuid4())},
    )
    assert resp.status_code == 400


async def test_shopping_multi_tenant_isolation(client_factory: ClientFactory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "a@example.com")
        await _register(client_b, "b@example.com")
        store_a = await _add_hannaford(client_a)
        meal_a = await _add_meal(
            client_a, "Tacos", [{"display_name": "Beef", "quantity": 1.0, "unit": "lb"}]
        )
        plan_a = await _generate_plan(client_a, [meal_a["id"]])
        resp = await client_a.post("/api/v1/shopping-lists/generate", json={})
        list_a = resp.json()
        item_a = list_a["items"][0]

        # B cannot view/patch/list/export A's list
        assert (
            await client_b.patch(f"/api/v1/shopping-lists/{list_a['id']}", json={"title": "x"})
        ).status_code == 404
        assert (
            await client_b.get(f"/api/v1/shopping-lists/{list_a['id']}/export")
        ).status_code == 404
        assert (
            await client_b.post(
                f"/api/v1/shopping-lists/{list_a['id']}/items", json={"display_name": "x"}
            )
        ).status_code == 404
        assert (
            await client_b.patch(
                f"/api/v1/shopping-lists/{list_a['id']}/items/{item_a['id']}",
                json={"status": "purchased"},
            )
        ).status_code == 404
        assert (
            await client_b.delete(f"/api/v1/shopping-lists/{list_a['id']}/items/{item_a['id']}")
        ).status_code == 404

        # B cannot generate for A's plan or use A's store
        assert (
            await client_b.post(
                "/api/v1/shopping-lists/generate", json={"meal_plan_id": plan_a["id"]}
            )
        ).status_code == 404
        meal_b = await _add_meal(client_b, "Soup", [])
        plan_b = await _generate_plan(client_b, [meal_b["id"]])
        resp = await client_b.post(
            "/api/v1/shopping-lists/generate", json={"meal_plan_id": plan_b["id"]}
        )
        list_b = resp.json()
        assert (
            await client_b.post(
                f"/api/v1/shopping-lists/{list_b['id']}/items",
                json={"display_name": "x", "store_id": store_a["id"]},
            )
        ).status_code == 400

        # B cannot submit or list feedback on A's meals, nor link A's slots
        assert (
            await client_b.post(f"/api/v1/meals/{meal_a['id']}/feedback", json={"rating": "loved"})
        ).status_code == 404
        assert (await client_b.get(f"/api/v1/meals/{meal_a['id']}/feedback")).status_code == 404
        slot_a = plan_a["slots"][0]
        meal_b2 = await _add_meal(client_b, "Pasta", [])
        assert (
            await client_b.post(
                f"/api/v1/meals/{meal_b2['id']}/feedback",
                json={"rating": "loved", "meal_plan_slot_id": slot_a["id"]},
            )
        ).status_code == 400


async def test_update_list_title_and_status(client: AsyncClient) -> None:
    await _register(client, "patchlist@example.com")
    await _add_hannaford(client)
    meal = await _add_meal(client, "Tacos", [])
    await _generate_plan(client, [meal["id"]])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    list_id = resp.json()["id"]

    resp = await client.patch(
        f"/api/v1/shopping-lists/{list_id}", json={"title": "Costco Run", "status": "ready"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["title"] == "Costco Run"
    assert resp.json()["status"] == "ready"


async def test_repeated_dinner_doubles_ingredients(client: AsyncClient) -> None:
    await _register(client, "repeat@example.com")
    await _add_hannaford(client)
    meal = await _add_meal(
        client,
        "Tacos",
        [{"display_name": "Ground beef", "quantity": 1.0, "unit": "lb", "category": "meat"}],
    )
    other = await _add_meal(client, "Chili", [])
    plan = await _generate_plan(client, [meal["id"], other["id"]])
    slot_ids = [slot["id"] for slot in plan["slots"] if slot["meal_id"] != meal["id"]]
    # Reassign every non-Tacos slot to Tacos so it occupies multiple dinners
    for slot_id in slot_ids:
        resp = await client.patch(
            f"/api/v1/meal-plans/{plan['id']}/slots/{slot_id}", json={"meal_id": meal["id"]}
        )
        assert resp.status_code == 200, resp.text
    resp = await client.get("/api/v1/meal-plans/current")
    tacos_slots = sum(slot["meal_id"] == meal["id"] for slot in resp.json()["plan"]["slots"])
    assert tacos_slots >= 2
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    beef = next(item for item in resp.json()["items"] if item["canonical_name"] == "ground beef")
    assert beef["quantity"] == float(tacos_slots)
    assert beef["quantity_display"] == f"{tacos_slots} lb"
    assert len(set(beef["source_meal_ids"])) == 1


def test_format_number_large_whole_quantities() -> None:
    from app.shopping.aggregator import format_number

    assert format_number(10) == "10"
    assert format_number(100) == "100"
    assert format_number(2.0) == "2"
    assert format_number(0.25) == "0.25"


async def test_generate_blocks_when_planned_meal_enrichment_failed(
    client: AsyncClient,
) -> None:
    await _register(client, "failed-enrichment@example.com")
    meal = await _add_meal(client, "Tacos", [])
    plan = await _generate_plan(client, [meal["id"]])
    assert plan["id"]
    async with TestSession() as session:
        row = await session.get(Meal, uuid.UUID(meal["id"]))
        assert row is not None
        row.enrichment_status = "failed"
        await session.commit()

    resp = await client.get("/api/v1/shopping-lists/current")
    assert resp.status_code == 200, resp.text
    assert resp.json()["pending_enrichment_count"] == 0
    assert resp.json()["failed_enrichment_count"] == 1

    generate = await client.post("/api/v1/shopping-lists/generate", json={})
    assert generate.status_code == 409, generate.text
    assert "failed planned meal recipe preparation" in generate.json()["detail"]

    repair = await client.patch(
        f"/api/v1/meals/{meal['id']}",
        json={"ingredients": [{"display_name": "Ground beef", "category": "meat"}]},
    )
    assert repair.status_code == 200, repair.text
    assert repair.json()["enrichment_status"] == "ready"
    assert repair.json()["enrichment_error"] is None

    repaired = await client.post("/api/v1/shopping-lists/generate", json={})
    assert repaired.status_code == 201, repaired.text
    assert any(item["display_name"] == "Ground beef" for item in repaired.json()["items"])


async def test_current_shopping_response_counts_pending_planned_meal_enrichment(
    client: AsyncClient,
) -> None:
    await _register(client, "pending-enrichment@example.com")
    meal = await _add_meal(client, "Tacos", [{"display_name": "Ground beef", "category": "meat"}])
    plan = await _generate_plan(client, [meal["id"]])
    assert plan["id"]
    async with TestSession() as session:
        row = await session.get(Meal, uuid.UUID(meal["id"]))
        assert row is not None
        row.enrichment_status = "pending"
        await session.commit()

    resp = await client.get("/api/v1/shopping-lists/current")

    assert resp.status_code == 200, resp.text
    assert resp.json()["pending_enrichment_count"] == 1

    generate = await client.post("/api/v1/shopping-lists/generate", json={})
    assert generate.status_code == 409, generate.text
    assert "recipe preparation" in generate.json()["detail"]
