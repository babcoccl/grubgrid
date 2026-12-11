import uuid

from httpx import AsyncClient
from sqlalchemy import select

from app.deals.models import StoreDeal
from app.deals.service import current_week_start
from app.households.models import Household
from app.shopping.aggregator import grocery_merge_key
from tests.conftest import ClientFactory, TestSession


async def _register(client: AsyncClient, email: str) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "UX3C House",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.patch(
        "/api/v1/households/current",
        json={"default_dinners_per_week": 5, "allergies": [], "confirm_allergies": True},
    )
    assert resp.status_code == 200, resp.text


async def _add_store(client: AsyncClient, name: str, slug: str, primary: bool = False) -> dict:
    resp = await client.post(
        "/api/v1/households/stores",
        json={"name": name, "chain_slug": slug, "is_primary_curbside": primary},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _add_meal(client: AsyncClient, title: str, ingredients: list[dict]) -> dict:
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": title,
            "auto_enrich": False,
            "tags": {"proteins": ["pork"], "cuisines": [], "cooking_methods": []},
            "components": [{"role": "main", "name": title}],
            "ingredients": ingredients,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _slot(day: int, meal_id: str, deal_ids: list[str] | None = None) -> dict:
    return {
        "day_of_week": day,
        "existing_meal_id": meal_id,
        "new_meal": None,
        "custom_kid_notes": None,
        "custom_pre_prep_notes": None,
        "reasoning_badge": "Favorite",
        "matched_deal_ids": deal_ids or [],
    }


async def _generate_plan(
    client: AsyncClient, meal_id: str, deal_ids: list[str] | None = None
) -> dict:
    fixture = {"slots": [_slot(1, meal_id, deal_ids)]}
    from app.core.deps import get_llm_provider
    from app.main import app

    provider = app.dependency_overrides[get_llm_provider]()
    provider.set_json_fixture("SlimPlannedWeekDraft", fixture)
    resp = await client.post(
        "/api/v1/meal-plans/generate", json={"dinners_count": 1, "new_meal_ratio": 0.0}
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _insert_deal(
    client: AsyncClient,
    store_id: str,
    item_name: str,
    normalized: str,
    price: str = "$2.99/lb",
) -> str:
    household_id = None
    async with TestSession() as db:
        household = await db.scalar(select(Household))
        assert household is not None
        household_id = household.id
    deal = StoreDeal(
        household_id=household_id,
        store_id=uuid.UUID(store_id),
        week_start_date=current_week_start("America/New_York"),
        item_name=item_name,
        normalized_ingredient=normalized,
        sale_price_text=price,
        category="meat",
        source_adapter="flipp",
    )
    async with TestSession() as db:
        db.add(deal)
        await db.commit()
        await db.refresh(deal)
        return str(deal.id)


def test_merge_key_positive_merges() -> None:
    groups = [
        ["Eggs", "Egg", "Large eggs", "Organic large egg", "eggs, beaten"],
        ["Tomatoes", "Tomato", "Fresh diced tomatoes"],
        ["Chicken thighs", "Boneless skinless chicken thigh", "Fresh chicken thighs"],
        ["Olive oil", "Extra-virgin olive oil", "Extra virgin olive oil"],
        ["Baby potatoes", "Baby potato", "Fresh baby potatoes"],
        ["Garlic cloves", "Garlic clove"],
        ["Onion (Diced)", "Yellow Onion, Diced"],
    ]
    for group in groups:
        keys = {grocery_merge_key(name) for name in group}
        assert len(keys) == 1, (group, keys)


def test_merge_key_negative_guards() -> None:
    distinct = [
        ("Sweet potatoes", "Baby potatoes"),
        ("Baby potatoes", "Russet potatoes"),
        ("Sweet potatoes", "Russet potatoes"),
        ("Whole milk", "Almond milk"),
        ("Whole milk", "Coconut milk"),
        ("Almond milk", "Coconut milk"),
        ("Red onion", "Green onion"),
        ("Red onion", "Yellow onion"),
        ("Green onion", "Yellow onion"),
        ("Cheddar cheese", "Parmesan cheese"),
        ("Cheddar cheese", "Cream cheese"),
        ("Parmesan cheese", "Cream cheese"),
        ("Ground beef", "Beef chuck"),
        ("Olive oil", "Sesame oil"),
        ("Milk (whole)", "Milk (almond)"),
    ]
    for first, second in distinct:
        assert grocery_merge_key(first) != grocery_merge_key(second), (first, second)
    assert grocery_merge_key("Hummus") == "hummus"
    assert grocery_merge_key("Asparagus") == "asparagus"


async def test_staple_and_recipe_egg_merge_to_single_item(client: AsyncClient) -> None:
    await _register(client, "eggmerge@example.com")
    hannaford = await _add_store(client, "Hannaford", "hannaford", primary=True)
    egg_url = "https://www.hannaford.com/product/eggs/1"
    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Eggs",
            "default_quantity": 1,
            "default_unit": "dozen",
            "cadence": "weekly",
            "default_store_id": hannaford["id"],
            "preferred_product_url": egg_url,
        },
    )
    assert resp.status_code == 201, resp.text
    meal = await _add_meal(
        client,
        "Egg scramble",
        [
            {
                "display_name": "Large egg",
                "quantity": 2,
                "unit": "count",
                "category": "dairy",
            }
        ],
    )
    await _generate_plan(client, meal["id"])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    items = resp.json()["items"]
    egg_items = [row for row in items if "egg" in row["canonical_name"]]
    assert len(egg_items) == 1
    egg = egg_items[0]
    assert egg["canonical_name"] == "eggs"
    assert egg["display_name"] == "Eggs"
    assert egg["store_id"] == hannaford["id"]
    assert egg["preferred_product_url"] == egg_url
    assert egg["source_meal_ids"]
    assert egg["quantity_display"] == "14 count"
    assert egg["quantity"] == 14.0
    assert egg["unit"] == "count"
    assert "as needed" not in egg["quantity_display"]


async def test_plan_matched_deal_routes_item_to_vendor_store(client: AsyncClient) -> None:
    await _register(client, "dealroute@example.com")
    hannaford = await _add_store(client, "Hannaford", "hannaford", primary=True)
    shaws = await _add_store(client, "Shaw's", "shaws")
    deal_id = await _insert_deal(client, shaws["id"], "Assorted Pork Chops", "assorted pork chops")
    meal = await _add_meal(
        client,
        "Pork chop dinner",
        [
            {
                "display_name": "Bone-in pork chops",
                "quantity": 1.5,
                "unit": "lb",
                "category": "meat",
            },
            {
                "display_name": "Garlic cloves",
                "quantity": 3,
                "unit": "count",
                "category": "produce",
            },
        ],
    )
    await _generate_plan(client, meal["id"], deal_ids=[deal_id])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    pork = next(row for key, row in items.items() if "pork" in key)
    assert pork["store_id"] == shaws["id"], pork
    assert pork["deal_badge"] and "Shaw" in pork["deal_badge"]
    garlic = items["garlic cloves"]
    assert garlic["store_id"] == hannaford["id"]
    assert garlic["deal_badge"] is None


async def test_move_store_items_moves_and_reresolves_links(
    client: AsyncClient, client_factory: ClientFactory
) -> None:
    await _register(client, "moveall@example.com")
    hannaford = await _add_store(client, "Hannaford", "hannaford", primary=True)
    shaws = await _add_store(client, "Shaw's", "shaws")
    deal_id = await _insert_deal(client, shaws["id"], "Assorted Pork Chops", "assorted pork chops")
    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Bone-in pork chops",
            "store_id": hannaford["id"],
            "product_url": "https://www.hannaford.com/product/pork/9",
        },
    )
    assert resp.status_code == 200, resp.text
    meal = await _add_meal(
        client,
        "Pork chop dinner",
        [
            {
                "display_name": "Bone-in pork chops",
                "quantity": 1.5,
                "unit": "lb",
                "category": "meat",
            },
        ],
    )
    await _generate_plan(client, meal["id"], deal_ids=[deal_id])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    shopping = resp.json()
    pork = next(row for row in shopping["items"] if "pork" in row["canonical_name"])
    assert pork["store_id"] == shaws["id"]

    resp = await client.post(
        f"/api/v1/shopping-lists/{shopping['id']}/move-store-items",
        json={"from_store_id": shaws["id"], "to_store_id": hannaford["id"]},
    )
    assert resp.status_code == 200, resp.text
    pork = next(row for row in resp.json()["items"] if "pork" in row["canonical_name"])
    assert pork["store_id"] == hannaford["id"]
    assert pork["preferred_product_url"] == "https://www.hannaford.com/product/pork/9"

    # cross-tenant store ids are rejected
    async with client_factory() as other:
        await _register(other, "otherhouse@example.com")
        other_store = await _add_store(other, "Market Basket", "marketbasket")
        resp = await client.post(
            f"/api/v1/shopping-lists/{shopping['id']}/move-store-items",
            json={"from_store_id": shaws["id"], "to_store_id": other_store["id"]},
        )
        assert resp.status_code in {400, 404}
        resp = await other.post(
            f"/api/v1/shopping-lists/{shopping['id']}/move-store-items",
            json={"from_store_id": other_store["id"], "to_store_id": other_store["id"]},
        )
        assert resp.status_code in {400, 404}


async def test_deal_add_to_list_badges_existing_item(client: AsyncClient) -> None:
    await _register(client, "dealadd@example.com")
    hannaford = await _add_store(client, "Hannaford", "hannaford", primary=True)
    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Eggs",
            "default_quantity": 1,
            "default_unit": "dozen",
            "cadence": "weekly",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.post("/api/v1/shopping-lists/generate", json={"allow_staples_only": True})
    assert resp.status_code == 201, resp.text
    shopping = resp.json()
    eggs = next(row for row in shopping["items"] if row["canonical_name"] == "eggs")
    assert eggs["store_id"] == hannaford["id"]

    deal_id = await _insert_deal(client, hannaford["id"], "Large Eggs", "large eggs", "$1.99/dozen")
    resp = await client.post(f"/api/v1/deals/{deal_id}/add-to-list")
    assert resp.status_code in {200, 201}, resp.text

    resp = await client.get("/api/v1/shopping-lists/current")
    assert resp.status_code == 200
    items = [row for row in resp.json()["shopping_list"]["items"] if "egg" in row["canonical_name"]]
    assert len(items) == 1, items
    assert items[0]["id"] == eggs["id"]
    assert items[0]["deal_badge"] and "1.99" in items[0]["deal_badge"]


async def test_household_product_link_fuzzy_attach(client: AsyncClient) -> None:
    await _register(client, "fuzzylink@example.com")
    await _add_store(client, "Hannaford", "hannaford", primary=True)
    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Baby potatoes",
            "product_url": "https://www.hannaford.com/product/babypot/1",
        },
    )
    assert resp.status_code == 200, resp.text
    meal = await _add_meal(
        client,
        "Potato side",
        [{"display_name": "Fresh baby potato", "quantity": 1, "unit": "lb", "category": "produce"}],
    )
    await _generate_plan(client, meal["id"])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    potato = next(row for row in resp.json()["items"] if "potato" in row["canonical_name"])
    assert "baby potato" in potato["canonical_name"]
    assert potato["preferred_product_url"] == "https://www.hannaford.com/product/babypot/1"


async def test_negative_guard_items_stay_separate(client: AsyncClient) -> None:
    await _register(client, "guardrails@example.com")
    await _add_store(client, "Hannaford", "hannaford", primary=True)
    meal = await _add_meal(
        client,
        "Two potatoes",
        [
            {"display_name": "Sweet potatoes", "quantity": 1, "unit": "lb", "category": "produce"},
            {"display_name": "Baby potatoes", "quantity": 1, "unit": "lb", "category": "produce"},
            {"display_name": "Red onion", "quantity": 1, "unit": "count", "category": "produce"},
            {"display_name": "Green onion", "quantity": 2, "unit": "count", "category": "produce"},
        ],
    )
    await _generate_plan(client, meal["id"])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    keys = sorted(row["canonical_name"] for row in resp.json()["items"])
    assert len(keys) == 4, keys
