import uuid
from datetime import date

from httpx import AsyncClient

from app.adapters.flyers.base import RawStoreDeal
from app.adapters.flyers.stub import StubFlyerProvider
from app.adapters.llm import LLMOutputError, StubLLMProvider
from app.deals.service import current_week_start


async def _register(client: AsyncClient, email: str, household: str = "Test House") -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": household,
        },
    )
    assert resp.status_code == 201, resp.text


async def _set_zip(client: AsyncClient, zip_code: str = "04043") -> None:
    resp = await client.patch("/api/v1/households/current", json={"zip_code": zip_code})
    assert resp.status_code == 200, resp.text


async def _add_store(
    client: AsyncClient, name: str, slug: str, supports_flyers: bool = True
) -> dict:
    resp = await client.post(
        "/api/v1/households/stores",
        json={"name": name, "chain_slug": slug, "supports_flyers": supports_flyers},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _setup(client: AsyncClient, email: str) -> dict:
    await _register(client, email)
    await _set_zip(client)
    return await _add_store(client, "Hannaford", "hannaford")


def test_week_start_calculation() -> None:
    assert current_week_start("America/New_York", date(2026, 12, 6)) == date(2026, 12, 6)
    assert current_week_start("America/New_York", date(2026, 12, 9)) == date(2026, 12, 6)
    assert current_week_start("America/New_York", date(2026, 12, 12)) == date(2026, 12, 6)
    assert current_week_start("not/a-timezone", date(2026, 12, 9)) == date(2026, 12, 6)


async def test_refresh_requires_zip_code(client: AsyncClient) -> None:
    await _register(client, "nozip@example.com")
    await _add_store(client, "Hannaford", "hannaford")
    resp = await client.post("/api/v1/deals/refresh", json={})
    assert resp.status_code == 400
    assert "ZIP" in resp.json()["detail"]


async def test_refresh_requires_flyer_enabled_store(client: AsyncClient) -> None:
    await _register(client, "nostore@example.com")
    await _set_zip(client)
    resp = await client.post("/api/v1/deals/refresh", json={})
    assert resp.status_code == 400
    assert "flyer-enabled" in resp.json()["detail"]

    await _add_store(client, "Custom", "custom", supports_flyers=False)
    resp = await client.post("/api/v1/deals/refresh", json={})
    assert resp.status_code == 400


async def test_refresh_stores_deals_and_caches(
    client: AsyncClient, flyer_provider: StubFlyerProvider
) -> None:
    store = await _setup(client, "refresh@example.com")
    flyer_provider._deals = [  # noqa: SLF001 - fixture control in tests
        RawStoreDeal(
            store_slug="hannaford",
            item_name="Ground beef 80/20",
            sale_price_text="$3.99/lb",
            category="meat",
        )
    ]

    resp = await client.post("/api/v1/deals/refresh", json={})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["refreshed_count"] == 1
    assert body["cached_count"] == 0
    assert body["deals_stored"] == 1

    resp = await client.get("/api/v1/deals")
    assert resp.status_code == 200
    deals = resp.json()["deals"]
    assert len(deals) == 1
    assert deals[0]["item_name"] == "Ground beef 80/20"
    assert deals[0]["store_id"] == store["id"]
    assert deals[0]["source_adapter"] == "flipp"
    assert resp.json()["last_refreshed_at"] is not None

    # second non-forced refresh hits the cache: no new rows written
    flyer_provider._deals = []  # noqa: SLF001
    resp = await client.post("/api/v1/deals/refresh", json={})
    assert resp.status_code == 200
    assert resp.json()["cached_count"] == 1
    assert resp.json()["refreshed_count"] == 0
    assert resp.json()["deals_stored"] == 0
    assert len((await client.get("/api/v1/deals")).json()["deals"]) == 1


async def test_forced_refresh_preserves_manual_and_starred(
    client: AsyncClient, flyer_provider: StubFlyerProvider
) -> None:
    store = await _setup(client, "forced@example.com")
    flyer_provider._deals = [  # noqa: SLF001
        RawStoreDeal(
            store_slug="hannaford",
            item_name="Chicken thighs",
            sale_price_text="$1.99/lb",
            category="meat",
        ),
        RawStoreDeal(
            store_slug="hannaford",
            item_name="Stale item",
            sale_price_text="$2.99",
            category="pantry",
        ),
    ]
    resp = await client.post("/api/v1/deals/refresh", json={})
    assert resp.status_code == 200

    deals = (await client.get("/api/v1/deals")).json()["deals"]
    assert len(deals) == 2
    chicken = next(d for d in deals if d["item_name"] == "Chicken thighs")
    chicken_id = chicken["id"]

    # star the chicken, add a manual deal
    resp = await client.patch(f"/api/v1/deals/{chicken['id']}", json={"is_featured": True})
    assert resp.status_code == 200
    resp = await client.post(
        "/api/v1/deals",
        json={"store_id": store["id"], "item_name": "My coupon deal", "sale_price_text": "$1.00"},
    )
    assert resp.status_code == 201

    # forced refresh: chicken stays in flyer, stale item dropped
    flyer_provider._deals = [  # noqa: SLF001
        RawStoreDeal(
            store_slug="hannaford",
            item_name="Chicken thighs",
            sale_price_text="$2.49/lb",
            category="meat",
        )
    ]
    resp = await client.post("/api/v1/deals/refresh", json={"force": True})
    assert resp.status_code == 200
    assert resp.json()["deals_stored"] == 1

    deals = (await client.get("/api/v1/deals")).json()["deals"]
    names = {d["item_name"] for d in deals}
    assert "Stale item" not in names
    assert "My coupon deal" in names  # manual preserved
    chicken = next(d for d in deals if d["item_name"] == "Chicken thighs")
    assert chicken["id"] == chicken_id  # stable identity preserved for planner references
    assert chicken["is_featured"] is True  # star carried over
    assert chicken["sale_price_text"] == "$2.49/lb"  # updated price


async def test_manual_create_deal(client: AsyncClient) -> None:
    store = await _setup(client, "manual@example.com")
    resp = await client.post(
        "/api/v1/deals",
        json={"store_id": store["id"], "item_name": "  Ribeye Steak  ", "is_featured": True},
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["source_adapter"] == "manual"
    assert body["sale_price_text"] == "On Sale"
    assert body["normalized_ingredient"] == "ribeye steak"
    assert body["is_featured"] is True
    assert body["week_start_date"]


async def test_import_text_deals(client: AsyncClient, llm_provider: StubLLMProvider) -> None:
    store = await _setup(client, "import@example.com")
    resp = await client.post(
        "/api/v1/deals/import-text",
        json={"store_id": store["id"], "raw_text": "Chicken thighs $1.99/lb\nBroccoli 2/$4"},
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert len(body["created"]) == 2
    assert body["skipped_count"] == 0
    assert all(d["source_adapter"] == "manual_llm" for d in body["created"])

    # re-import same text: everything dedupes
    resp = await client.post(
        "/api/v1/deals/import-text",
        json={"store_id": store["id"], "raw_text": "same circular again"},
    )
    assert resp.status_code == 201
    assert resp.json()["created"] == []
    assert resp.json()["skipped_count"] == 2

    # LLM failure -> 502
    llm_provider.error = LLMOutputError("bad output")
    resp = await client.post(
        "/api/v1/deals/import-text",
        json={"store_id": store["id"], "raw_text": "anything at all"},
    )
    assert resp.status_code == 502
    llm_provider.error = None


async def test_list_filters(client: AsyncClient) -> None:
    store = await _setup(client, "filters@example.com")
    store2 = await _add_store(client, "Aldi", "aldi")
    for payload in [
        {"store_id": store["id"], "item_name": "Chicken thighs", "category": "meat"},
        {"store_id": store["id"], "item_name": "Salmon fillet", "category": "meat"},
        {"store_id": store2["id"], "item_name": "Cheddar cheese", "category": "dairy"},
    ]:
        resp = await client.post("/api/v1/deals", json=payload)
        assert resp.status_code == 201

    assert len((await client.get("/api/v1/deals")).json()["deals"]) == 3
    by_store = (await client.get("/api/v1/deals", params={"store_id": store["id"]})).json()
    assert len(by_store["deals"]) == 2
    by_cat = (await client.get("/api/v1/deals", params={"category": "dairy"})).json()
    assert len(by_cat["deals"]) == 1
    by_q = (await client.get("/api/v1/deals", params={"q": "salmon"})).json()
    assert len(by_q["deals"]) == 1

    # featured_only
    deal = (await client.get("/api/v1/deals", params={"q": "cheddar"})).json()["deals"][0]
    await client.patch(f"/api/v1/deals/{deal['id']}", json={"is_featured": True})
    featured = (await client.get("/api/v1/deals", params={"featured_only": True})).json()["deals"]
    assert len(featured) == 1
    assert featured[0]["item_name"] == "Cheddar cheese"

    # explicit week_start with no deals
    empty = (await client.get("/api/v1/deals", params={"week_start": "2020-01-05"})).json()
    assert empty["deals"] == []
    assert empty["week_start_date"] == "2020-01-05"


async def test_patch_and_delete_deal(client: AsyncClient) -> None:
    store = await _setup(client, "patchdel@example.com")
    resp = await client.post(
        "/api/v1/deals",
        json={"store_id": store["id"], "item_name": "Pork chops", "sale_price_text": "$2.99/lb"},
    )
    deal = resp.json()

    resp = await client.patch(
        f"/api/v1/deals/{deal['id']}",
        json={"is_featured": True, "sale_price_text": "$2.49/lb", "category": "meat"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["is_featured"] is True
    assert body["sale_price_text"] == "$2.49/lb"
    assert body["category"] == "meat"

    resp = await client.delete(f"/api/v1/deals/{deal['id']}")
    assert resp.status_code == 204
    resp = await client.delete(f"/api/v1/deals/{deal['id']}")
    assert resp.status_code == 404


async def test_cross_tenant_isolation(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        store_a = await _setup(client_a, "tenant-a@example.com")
        await _register(client_b, "tenant-b@example.com")
        await _set_zip(client_b)

        resp = await client_a.post(
            "/api/v1/deals",
            json={"store_id": store_a["id"], "item_name": "A-only chicken"},
        )
        assert resp.status_code == 201
        deal = resp.json()

        # B cannot see, patch, or delete A's deal
        assert (await client_b.get("/api/v1/deals")).json()["deals"] == []
        star = {"is_featured": True}
        patched = await client_b.patch(f"/api/v1/deals/{deal['id']}", json=star)
        assert patched.status_code == 404
        assert (await client_b.delete(f"/api/v1/deals/{deal['id']}")).status_code == 404

        # B cannot reference A's store
        resp = await client_b.post(
            "/api/v1/deals", json={"store_id": store_a["id"], "item_name": "intruder"}
        )
        assert resp.status_code == 400
        resp = await client_b.post(
            "/api/v1/deals/import-text",
            json={"store_id": store_a["id"], "raw_text": "sneaky import"},
        )
        assert resp.status_code == 400
        resp = await client_b.post("/api/v1/deals/refresh", json={"store_ids": [store_a["id"]]})
        assert resp.status_code == 400

        # random uuid 404s cleanly on patch/delete
        missing = await client_a.patch(f"/api/v1/deals/{uuid.uuid4()}", json={"is_featured": True})
        assert missing.status_code == 404
        assert (await client_a.delete(f"/api/v1/deals/{uuid.uuid4()}")).status_code == 404
