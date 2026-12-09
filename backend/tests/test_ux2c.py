import uuid

from httpx import AsyncClient


async def _register(client: AsyncClient, email: str) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "Test House",
        },
    )
    assert resp.status_code == 201, resp.text


async def _add_store(client: AsyncClient, name: str, slug: str) -> dict:
    resp = await client.post(
        "/api/v1/households/stores",
        json={"name": name, "chain_slug": slug, "supports_flyers": True},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _add_deal(
    client: AsyncClient, store_id: str, item_name: str, category: str = "other"
) -> dict:
    resp = await client.post(
        "/api/v1/deals",
        json={
            "store_id": store_id,
            "item_name": item_name,
            "sale_price_text": "$1.99/lb",
            "category": category,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_deals_search_matches_category_alias_and_store(client: AsyncClient) -> None:
    await _register(client, "ux2c-search@example.com")
    store = await _add_store(client, "Hannaford", "hannaford")
    await _add_deal(client, store["id"], "Croissants 4ct", category="bakery")
    await _add_deal(client, store["id"], "Salmon fillets", category="meat")

    resp = await client.get("/api/v1/deals", params={"q": "bakery"})
    names = [d["item_name"] for d in resp.json()["deals"]]
    assert "Croissants 4ct" in names
    assert "Salmon fillets" not in names

    resp = await client.get("/api/v1/deals", params={"q": "seafood"})
    names = [d["item_name"] for d in resp.json()["deals"]]
    assert "Salmon fillets" in names

    resp = await client.get("/api/v1/deals", params={"q": "hannaford"})
    assert len(resp.json()["deals"]) == 2

    resp = await client.get("/api/v1/deals", params={"q": "eggs"})
    names = [d["item_name"] for d in resp.json()["deals"]]
    assert names == []

    await _add_deal(client, store["id"], "Large eggs dozen", category="dairy")
    resp = await client.get("/api/v1/deals", params={"q": "eggs"})
    names = [d["item_name"] for d in resp.json()["deals"]]
    assert "Large eggs dozen" in names


async def test_deal_add_to_list_creates_list_and_is_idempotent(client: AsyncClient) -> None:
    await _register(client, "ux2c-add@example.com")
    store = await _add_store(client, "Hannaford", "hannaford")
    deal = await _add_deal(client, store["id"], "Baby potatoes", category="produce")

    resp = await client.post(f"/api/v1/deals/{deal['id']}/add-to-list")
    assert resp.status_code == 201, resp.text
    item = resp.json()
    assert item["canonical_name"] == "baby potatoes"
    assert item["store_id"] == store["id"]
    assert item["category"] == "produce"
    assert "Hannaford" in item["deal_badge"]
    assert item["status"] == "needed"

    # repeat call: no duplicate, 200 OK
    resp = await client.post(f"/api/v1/deals/{deal['id']}/add-to-list")
    assert resp.status_code == 200, resp.text

    current = await client.get("/api/v1/shopping-lists/current")
    body = current.json()
    assert body["shopping_list"] is not None
    matches = [
        row for row in body["shopping_list"]["items"] if row["canonical_name"] == "baby potatoes"
    ]
    assert len(matches) == 1


async def test_deal_add_to_list_resolves_product_link(client: AsyncClient) -> None:
    await _register(client, "ux2c-link@example.com")
    store = await _add_store(client, "Hannaford", "hannaford")
    resp = await client.put(
        "/api/v1/product-links",
        json={
            "item_name": "baby potatoes",
            "store_id": store["id"],
            "product_url": "https://www.hannaford.com/product/potatoes/1",
            "product_label": "Little Duos",
        },
    )
    assert resp.status_code in (200, 201), resp.text
    deal = await _add_deal(client, store["id"], "Baby Potatoes", category="produce")
    resp = await client.post(f"/api/v1/deals/{deal['id']}/add-to-list")
    assert resp.status_code == 201, resp.text
    item = resp.json()
    assert item["preferred_product_url"] == "https://www.hannaford.com/product/potatoes/1"
    assert item["preferred_product_label"] == "Little Duos"


async def test_deal_add_to_list_tenant_scoped(client: AsyncClient) -> None:
    await _register(client, "ux2c-owner@example.com")
    store = await _add_store(client, "Hannaford", "hannaford")
    deal = await _add_deal(client, store["id"], "Chicken thighs", category="meat")

    other = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "ux2c-other@example.com",
            "password": "long-enough-password",
            "display_name": "other",
            "household_name": "Other House",
        },
    )
    assert other.status_code == 201
    resp = await client.post(f"/api/v1/deals/{deal['id']}/add-to-list")
    assert resp.status_code == 404


async def test_deal_add_to_list_revives_have_at_home(client: AsyncClient) -> None:
    await _register(client, "ux2c-revive@example.com")
    store = await _add_store(client, "Hannaford", "hannaford")
    deal = await _add_deal(client, store["id"], "Ground beef", category="meat")
    resp = await client.post(f"/api/v1/deals/{deal['id']}/add-to-list")
    assert resp.status_code == 201
    item = resp.json()
    current = await client.get("/api/v1/shopping-lists/current")
    list_id = current.json()["shopping_list"]["id"]
    resp = await client.patch(
        f"/api/v1/shopping-lists/{list_id}/items/{item['id']}", json={"status": "have_at_home"}
    )
    assert resp.status_code == 200, resp.text
    resp = await client.post(f"/api/v1/deals/{deal['id']}/add-to-list")
    assert resp.status_code == 200
    assert resp.json()["status"] == "needed"


async def test_staple_add_to_list(client: AsyncClient) -> None:
    await _register(client, "ux2c-staple@example.com")
    store = await _add_store(client, "Hannaford", "hannaford")
    resp = await client.post(
        "/api/v1/staples",
        json={
            "display_name": "Paper towels",
            "category": "household",
            "is_active": False,
            "default_store_id": store["id"],
        },
    )
    assert resp.status_code == 201, resp.text
    staple = resp.json()

    resp = await client.post(f"/api/v1/staples/{staple['id']}/add-to-list")
    assert resp.status_code == 200, resp.text
    assert resp.json()["is_active"] is True

    current = await client.get("/api/v1/shopping-lists/current")
    items = current.json()["shopping_list"]["items"]
    matches = [row for row in items if row["canonical_name"] == "paper towels"]
    assert len(matches) == 1
    assert matches[0]["store_id"] == store["id"]
    assert matches[0]["status"] == "needed"

    # idempotent repeat
    resp = await client.post(f"/api/v1/staples/{staple['id']}/add-to-list")
    assert resp.status_code == 200
    current = await client.get("/api/v1/shopping-lists/current")
    items = current.json()["shopping_list"]["items"]
    matches = [row for row in items if row["canonical_name"] == "paper towels"]
    assert len(matches) == 1


async def test_staple_add_to_list_tenant_scoped(client: AsyncClient) -> None:
    await _register(client, "ux2c-staple-owner@example.com")
    resp = await client.post("/api/v1/staples", json={"display_name": "Olive oil"})
    assert resp.status_code == 201
    staple = resp.json()
    other = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "ux2c-staple-other@example.com",
            "password": "long-enough-password",
            "display_name": "other2",
            "household_name": "Other House",
        },
    )
    assert other.status_code == 201
    resp = await client.post(f"/api/v1/staples/{staple['id']}/add-to-list")
    assert resp.status_code == 404
    resp = await client.post(f"/api/v1/staples/{uuid.uuid4()}/add-to-list")
    assert resp.status_code == 404


async def test_generate_includes_all_cadence_staples_by_default(client: AsyncClient) -> None:
    await _register(client, "ux2c-cadence@example.com")
    for cadence in ("weekly", "biweekly", "as_needed"):
        resp = await client.post(
            "/api/v1/staples",
            json={"display_name": f"Staple {cadence}", "cadence": cadence, "is_active": True},
        )
        assert resp.status_code == 201, resp.text

    resp = await client.post("/api/v1/shopping-lists/generate", json={"allow_staples_only": True})
    assert resp.status_code == 201, resp.text
    names = {item["canonical_name"] for item in resp.json()["items"]}
    assert "staple weekly" in names
    assert "staple biweekly" in names
    assert "staple as_needed" in names
