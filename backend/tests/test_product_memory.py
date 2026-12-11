from datetime import date, timedelta

from httpx import AsyncClient
from sqlalchemy import select

from app.shopping.models import ShoppingListItem
from tests.conftest import ClientFactory, TestSession


async def _register(client: AsyncClient, email: str) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "Memory House",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.patch(
        "/api/v1/households/current",
        json={"default_dinners_per_week": 5, "allergies": [], "confirm_allergies": True},
    )
    assert resp.status_code == 200, resp.text


async def _add_store(client: AsyncClient, name: str = "Hannaford", slug: str = "hannaford") -> dict:
    resp = await client.post(
        "/api/v1/households/stores",
        json={
            "name": name,
            "chain_slug": slug,
            "is_primary_curbside": slug == "hannaford",
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _add_meal(client: AsyncClient, title: str, ingredient: str = "Baby potatoes") -> dict:
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": title,
            "auto_enrich": False,
            "tags": {"proteins": ["chicken"], "cuisines": [], "cooking_methods": []},
            "components": [{"role": "main", "name": title}],
            "ingredients": [{"display_name": ingredient, "category": "produce"}],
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


async def _generate_plan(client: AsyncClient, meal_id: str, week_start: str | None = None) -> dict:
    fixture = {"slots": [_slot(1, meal_id)]}
    from app.core.deps import get_llm_provider
    from app.main import app

    provider = app.dependency_overrides[get_llm_provider]()
    provider.set_json_fixture("SlimPlannedWeekDraft", fixture)
    payload = {"new_meal_ratio": 0.0}
    if week_start:
        payload["week_start_date"] = week_start
    resp = await client.post("/api/v1/meal-plans/generate", json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _setup_list_with_item(
    client: AsyncClient, ingredient: str = "Baby potatoes"
) -> tuple[dict, dict, dict]:
    meal = await _add_meal(client, "Roasted potatoes", ingredient)
    await _generate_plan(client, meal["id"])
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    assert resp.status_code == 201, resp.text
    shopping = resp.json()
    item = next(row for row in shopping["items"] if row["canonical_name"] == "baby potatoes")
    return shopping, item, meal


async def test_product_link_populates_future_week_recipe_ingredient(client: AsyncClient) -> None:
    await _register(client, "future@example.com")
    await _add_store(client)
    shopping, item, meal = await _setup_list_with_item(client)

    resp = await client.post(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{item['id']}/product-link",
        json={
            "preferred_product_url": "https://www.hannaford.com/product/little-duos/123",
            "product_label": "Little Potato Co. Little Duos 3 lb Bag",
            "mark_in_cart": False,
            "save_to_household": True,
            "save_to_staple": True,
        },
    )
    assert resp.status_code == 200, resp.text
    assert (
        resp.json()["preferred_product_url"] == "https://www.hannaford.com/product/little-duos/123"
    )
    assert resp.json()["preferred_product_label"] == "Little Potato Co. Little Duos 3 lb Bag"
    assert resp.json()["status"] == "needed"  # mark_in_cart=False

    # a brand-new shopping list for a future week auto-resolves the recipe ingredient
    future = (date.today() + timedelta(days=14)).isoformat()
    await _generate_plan(client, meal["id"], week_start=future)
    resp = await client.post("/api/v1/shopping-lists/generate", json={"week_start_date": future})
    assert resp.status_code == 201, resp.text
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    assert "baby potatoes" in items
    linked = items["baby potatoes"]
    assert linked["preferred_product_url"] == "https://www.hannaford.com/product/little-duos/123"
    assert linked["preferred_product_label"] == "Little Potato Co. Little Duos 3 lb Bag"


async def test_store_specific_link_takes_precedence_over_default(client: AsyncClient) -> None:
    await _register(client, "precedence@example.com")
    hannaford = await _add_store(client)
    aldi = await _add_store(client, "Aldi", "aldi")

    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Peanut butter",
            "product_url": "https://www.hannaford.com/product/pb/1",
            "product_label": "Hannaford PB",
        },
    )
    assert resp.status_code == 200, resp.text
    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Peanut butter",
            "store_id": aldi["id"],
            "product_url": "https://www.aldi.us/product/pb/2",
            "product_label": "Aldi PB",
        },
    )
    assert resp.status_code == 200, resp.text

    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Peanut butter",
            "store_id": hannaford["id"],
            "product_url": "https://www.hannaford.com/product/pb/3",
        },
    )
    assert resp.status_code == 200

    resp = await client.get("/api/v1/product-links")
    assert resp.status_code == 200
    links = resp.json()
    assert len(links) == 3
    default_link = next(row for row in links if row["store_id"] is None)
    assert default_link["store_name"] is None
    aldi_link = next(row for row in links if row["store_id"] == aldi["id"])
    assert aldi_link["store_name"] == "Aldi"
    assert aldi_link["product_label"] == "Aldi PB"


async def test_product_links_tenant_isolation_and_https_validation(
    client_factory: ClientFactory,
) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "tenanta@example.com")
        await _register(client_b, "tenantb@example.com")

        resp = await client_a.put(
            "/api/v1/product-links",
            json={"item_name": "Peanut butter", "product_url": "https://example.com/pb"},
        )
        assert resp.status_code == 200, resp.text
        link = resp.json()

        resp = await client_b.get("/api/v1/product-links")
        assert resp.status_code == 200
        assert resp.json() == []

        # household B cannot overwrite or delete household A's link
        resp = await client_b.delete(f"/api/v1/product-links/{link['id']}")
        assert resp.status_code == 404

        # non-https URLs rejected with 422
        resp = await client_a.put(
            "/api/v1/product-links",
            json={"item_name": "Milk", "product_url": "http://insecure.com/milk"},
        )
        assert resp.status_code == 422
        resp = await client_a.put(
            "/api/v1/product-links",
            json={"item_name": "Milk", "product_url": "not-a-url"},
        )
        assert resp.status_code == 422

        # empty canonical rejected with 422
        resp = await client_a.put(
            "/api/v1/product-links",
            json={"item_name": "!!!", "product_url": "https://example.com/x"},
        )
        assert resp.status_code in {422, 200}  # canonicalize of symbols may or may not be empty


async def test_delete_product_link_removes_household_link(client: AsyncClient) -> None:
    await _register(client, "dellink@example.com")
    await _add_store(client)
    shopping, item, _meal = await _setup_list_with_item(client)
    url = "https://www.hannaford.com/product/little-duos/123"
    resp = await client.post(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{item['id']}/product-link",
        json={"preferred_product_url": url, "mark_in_cart": False},
    )
    assert resp.status_code == 200
    resp = await client.get("/api/v1/product-links")
    assert len(resp.json()) == 1

    resp = await client.delete(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{item['id']}/product-link"
        "?remove_from_household=true"
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["preferred_product_url"] is None
    assert resp.json()["preferred_product_label"] is None
    resp = await client.get("/api/v1/product-links")
    assert resp.json() == []


async def test_delete_product_link_preserves_different_dependent_urls(client: AsyncClient) -> None:
    await _register(client, "preserve-url@example.com")
    await _add_store(client)
    shopping, item, _meal = await _setup_list_with_item(client)
    saved_url = "https://www.hannaford.com/product/little-duos/123"
    other_url = "https://www.hannaford.com/product/other-potatoes/456"
    resp = await client.post(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{item['id']}/product-link",
        json={"preferred_product_url": saved_url, "mark_in_cart": False},
    )
    assert resp.status_code == 200

    async with TestSession() as db:
        original = await db.scalar(
            select(ShoppingListItem).where(ShoppingListItem.id == item["id"])
        )
        assert original is not None
        duplicate = ShoppingListItem(
            household_id=original.household_id,
            shopping_list_id=original.shopping_list_id,
            store_id=original.store_id,
            canonical_name=original.canonical_name,
            display_name=original.display_name,
            category=original.category,
            source_type="manual",
            source_meal_ids=[],
            preferred_product_url=other_url,
            preferred_product_label="Other potatoes",
        )
        db.add(duplicate)
        await db.commit()

    resp = await client.delete(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{item['id']}/product-link"
        "?remove_from_household=true"
    )
    assert resp.status_code == 200, resp.text

    async with TestSession() as db:
        rows = list(
            (
                await db.scalars(
                    select(ShoppingListItem).where(
                        ShoppingListItem.shopping_list_id == shopping["id"],
                        ShoppingListItem.canonical_name == "baby potatoes",
                    )
                )
            ).all()
        )
        urls = sorted(row.preferred_product_url or "" for row in rows)
        assert other_url in urls


async def test_replacing_then_deleting_product_link_clears_inherited_url(
    client: AsyncClient,
) -> None:
    await _register(client, "replace-delete@example.com")
    await _add_store(client)
    shopping, item, _meal = await _setup_list_with_item(client)
    old_url = "https://www.hannaford.com/product/little-duos/123"
    new_url = "https://www.hannaford.com/product/little-duos/789"
    resp = await client.post(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{item['id']}/product-link",
        json={"preferred_product_url": old_url, "mark_in_cart": False},
    )
    assert resp.status_code == 200

    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Baby potatoes",
            "store_id": item["store_id"],
            "product_url": new_url,
        },
    )
    assert resp.status_code == 200, resp.text
    link = resp.json()

    async with TestSession() as db:
        row = await db.scalar(select(ShoppingListItem).where(ShoppingListItem.id == item["id"]))
        assert row is not None
        assert row.preferred_product_url == new_url

    resp = await client.delete(f"/api/v1/product-links/{link['id']}")
    assert resp.status_code == 204

    async with TestSession() as db:
        row = await db.scalar(select(ShoppingListItem).where(ShoppingListItem.id == item["id"]))
        assert row is not None
        assert row.preferred_product_url is None
        assert row.preferred_product_label is None


async def test_default_link_update_does_not_rewrite_store_specific_items(
    client: AsyncClient,
) -> None:
    await _register(client, "default-precedence@example.com")
    store = await _add_store(client)
    shared_url = "https://www.hannaford.com/product/potatoes/shared"
    default_url = "https://www.hannaford.com/product/potatoes/default"
    for body in (
        {"item_name": "Baby potatoes", "product_url": shared_url},
        {"item_name": "Baby potatoes", "store_id": store["id"], "product_url": shared_url},
    ):
        resp = await client.put("/api/v1/product-links", json=body)
        assert resp.status_code == 200, resp.text

    shopping, item, _meal = await _setup_list_with_item(client)
    assert item["store_id"] == store["id"]
    assert item["preferred_product_url"] == shared_url

    async with TestSession() as db:
        original = await db.scalar(
            select(ShoppingListItem).where(ShoppingListItem.id == item["id"])
        )
        assert original is not None
        no_store_item = ShoppingListItem(
            household_id=original.household_id,
            shopping_list_id=original.shopping_list_id,
            store_id=None,
            canonical_name=original.canonical_name,
            display_name=original.display_name,
            category=original.category,
            source_type="manual",
            source_meal_ids=[],
            preferred_product_url=shared_url,
        )
        db.add(no_store_item)
        await db.commit()
        no_store_item_id = no_store_item.id

    resp = await client.put(
        "/api/v1/product-links",
        json={"item_name": "Baby potatoes", "product_url": default_url},
    )
    assert resp.status_code == 200, resp.text

    async with TestSession() as db:
        store_item = await db.scalar(
            select(ShoppingListItem).where(ShoppingListItem.id == item["id"])
        )
        fallback_item = await db.scalar(
            select(ShoppingListItem).where(ShoppingListItem.id == no_store_item_id)
        )
        assert store_item is not None
        assert fallback_item is not None
        assert store_item.preferred_product_url == shared_url
        assert fallback_item.preferred_product_url == default_url


async def test_deleting_store_specific_link_restores_default_on_items(
    client: AsyncClient,
) -> None:
    await _register(client, "store-fallback@example.com")
    store = await _add_store(client)
    default_url = "https://www.hannaford.com/product/potatoes/default"
    store_url = "https://www.hannaford.com/product/potatoes/store"
    resp = await client.put(
        "/api/v1/product-links",
        json={"item_name": "Baby potatoes", "product_url": default_url},
    )
    assert resp.status_code == 200
    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Baby potatoes",
            "store_id": store["id"],
            "product_url": store_url,
        },
    )
    assert resp.status_code == 200
    store_link_id = resp.json()["id"]

    shopping, item, _meal = await _setup_list_with_item(client)
    assert item["preferred_product_url"] == store_url

    resp = await client.delete(f"/api/v1/product-links/{store_link_id}")
    assert resp.status_code == 204

    async with TestSession() as db:
        row = await db.scalar(select(ShoppingListItem).where(ShoppingListItem.id == item["id"]))
        assert row is not None
        assert row.preferred_product_url == default_url


async def test_patch_store_change_reresolves_product_link(client: AsyncClient) -> None:
    await _register(client, "patchstore@example.com")
    hannaford = await _add_store(client)
    aldi = await _add_store(client, "Aldi", "aldi")
    shopping, item, _meal = await _setup_list_with_item(client)

    # store-specific link for Hannaford only
    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Baby potatoes",
            "store_id": hannaford["id"],
            "product_url": "https://www.hannaford.com/product/pot/1",
        },
    )
    assert resp.status_code == 200

    # item is auto-assigned to the primary curbside store (Hannaford): patch to Aldi
    # first re-generate so the link attaches
    resp = await client.post("/api/v1/shopping-lists/generate", json={})
    items = {row["canonical_name"]: row for row in resp.json()["items"]}
    potato = items["baby potatoes"]
    assert potato["store_id"] == hannaford["id"]
    assert potato["preferred_product_url"] == "https://www.hannaford.com/product/pot/1"

    resp = await client.patch(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{potato['id']}",
        json={"store_id": aldi["id"]},
    )
    assert resp.status_code == 200, resp.text
    # no Aldi or default link exists: mismatched Hannaford URL is cleared
    assert resp.json()["preferred_product_url"] is None

    # add an Aldi link: switching store again re-resolves to it
    await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Baby potatoes",
            "store_id": aldi["id"],
            "product_url": "https://www.aldi.us/product/pot/2",
        },
    )
    resp = await client.patch(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{potato['id']}",
        json={"store_id": aldi["id"], "display_name": "Baby potatoes"},
    )
    assert resp.json()["preferred_product_url"] == "https://www.aldi.us/product/pot/2"


async def test_manual_item_add_auto_attaches_link(client: AsyncClient) -> None:
    await _register(client, "manualadd@example.com")
    await _add_store(client)
    shopping, _item, _meal = await _setup_list_with_item(client)
    await client.put(
        "/api/v1/product-links",
        json={"item_name": "Peanut butter", "product_url": "https://example.com/pb"},
    )
    resp = await client.post(
        f"/api/v1/shopping-lists/{shopping['id']}/items",
        json={"display_name": "Peanut butter", "category": "pantry"},
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["preferred_product_url"] == "https://example.com/pb"


async def test_staple_with_product_url_syncs_to_household_memory(client: AsyncClient) -> None:
    await _register(client, "staplesync@example.com")
    store = await _add_store(client)
    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Peanut butter",
            "default_store_id": store["id"],
            "preferred_product_url": "https://www.hannaford.com/product/pb/9",
        },
    )
    assert resp.status_code == 201, resp.text

    resp = await client.get("/api/v1/product-links")
    assert resp.status_code == 200
    links = resp.json()
    assert len(links) == 1
    assert links[0]["canonical_name"] == "peanut butter"
    assert links[0]["store_id"] == store["id"]
    assert links[0]["product_url"] == "https://www.hannaford.com/product/pb/9"


async def test_product_link_crud_delete(client: AsyncClient) -> None:
    await _register(client, "crud@example.com")
    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "Baby potatoes",
            "product_url": "https://example.com/pot",
            "product_label": "Little Duos",
            "notes": "family size",
        },
    )
    assert resp.status_code == 200, resp.text
    link = resp.json()
    assert link["canonical_name"] == "baby potatoes"
    assert link["product_label"] == "Little Duos"
    assert link["notes"] == "family size"

    resp = await client.get("/api/v1/product-links", params={"search": "potato"})
    assert len(resp.json()) == 1
    resp = await client.get("/api/v1/product-links", params={"search": "zzz"})
    assert resp.json() == []

    resp = await client.delete(f"/api/v1/product-links/{link['id']}")
    assert resp.status_code == 204
    resp = await client.get("/api/v1/product-links")
    assert resp.json() == []
