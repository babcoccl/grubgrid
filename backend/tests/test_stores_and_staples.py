import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.adapters.flyers.base import DiscoveredStore
from app.adapters.flyers.stub import StubFlyerProvider
from app.core.config import Settings
from app.households.models import Household
from tests.conftest import TestSession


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


async def test_household_profile_update_and_allergy_gate(client: AsyncClient) -> None:
    await _register(client, "profile@example.com")

    resp = await client.patch(
        "/api/v1/households/current",
        json={
            "zip_code": " 04101 ",
            "default_dinners_per_week": 6,
            "default_new_meal_ratio": 0.5,
            "dislikes": ["Onions", " ONIONS ", "kale", ""],
            "dietary_notes": "No spicy food",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["zip_code"] == "04101"
    assert body["default_dinners_per_week"] == 6
    assert body["default_new_meal_ratio"] == 0.5
    assert body["dislikes"] == ["onions", "kale"]
    assert body["dietary_notes"] == "No spicy food"
    assert body["allergies_confirmed_at"] is None

    # invalid zip rejected
    resp = await client.patch("/api/v1/households/current", json={"zip_code": "!!!bad!!!"})
    assert resp.status_code == 422

    # 1-click no allergies confirmation
    resp = await client.patch(
        "/api/v1/households/current", json={"allergies": [], "confirm_allergies": True}
    )
    assert resp.status_code == 200
    assert resp.json()["allergies_confirmed_at"] is not None
    assert resp.json()["allergies"] == []

    # persisted on /auth/me
    resp = await client.get("/api/v1/auth/me")
    assert resp.status_code == 200
    assert resp.json()["household"]["allergies_confirmed_at"] is not None
    assert resp.json()["household"]["dislikes"] == ["onions", "kale"]

    # allergen normalization
    resp = await client.patch(
        "/api/v1/households/current", json={"allergies": ["Peanuts", " peanuts ", "Milk"]}
    )
    assert resp.json()["allergies"] == ["peanuts", "milk"]

    # explicit null clears zip_code and dietary_notes
    resp = await client.patch(
        "/api/v1/households/current", json={"zip_code": None, "dietary_notes": None}
    )
    assert resp.status_code == 200
    assert resp.json()["zip_code"] is None
    assert resp.json()["dietary_notes"] is None


async def test_store_presets(client: AsyncClient) -> None:
    await _register(client, "presets@example.com")
    resp = await client.get("/api/v1/households/store-presets")
    assert resp.status_code == 200
    slugs = {p["chain_slug"] for p in resp.json()}
    assert slugs == {
        "hannaford",
        "aldi",
        "trader_joes",
        "costco",
        "market_basket",
        "shaws",
        "target",
        "walmart",
    }
    assert len(resp.json()) == 8
    hannaford = next(p for p in resp.json() if p["chain_slug"] == "hannaford")
    assert hannaford["search_url_template"] == "https://www.hannaford.com/search?keyword={query}"


async def test_preferred_recipe_sites_normalize_and_preserve_settings(client: AsyncClient) -> None:
    await _register(client, "preferred-sites@example.com")
    async with TestSession() as session:
        household = await session.scalar(select(Household))
        assert household is not None
        household.settings_json = {"existing_flag": True}
        await session.commit()

    resp = await client.patch(
        "/api/v1/households/current",
        json={
            "preferred_recipe_sites": [
                "https://www.budgetbytes.com/recipes/",
                "SkinnyTaste.com",
                "budgetbytes.com",
                "",
            ]
        },
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["preferred_recipe_sites"] == ["budgetbytes.com", "skinnytaste.com"]

    async with TestSession() as session:
        household = await session.scalar(select(Household))
        assert household is not None
        assert household.settings_json["existing_flag"] is True
        assert household.settings_json["preferred_recipe_sites"] == [
            "budgetbytes.com",
            "skinnytaste.com",
        ]

    resp = await client.get("/api/v1/auth/me")
    assert resp.json()["household"]["preferred_recipe_sites"] == [
        "budgetbytes.com",
        "skinnytaste.com",
    ]

    resp = await client.patch(
        "/api/v1/households/current", json={"preferred_recipe_sites": ["not a domain"]}
    )
    assert resp.status_code == 422


async def test_store_crud_and_invariants(client: AsyncClient) -> None:
    await _register(client, "stores@example.com")

    # create with explicit slug
    resp = await client.post(
        "/api/v1/households/stores",
        json={"name": "Hannaford", "chain_slug": "hannaford", "is_primary_curbside": True},
    )
    assert resp.status_code == 201, resp.text
    hannaford = resp.json()
    assert hannaford["is_primary_curbside"] is True

    # auto-slugify custom name
    resp = await client.post("/api/v1/households/stores", json={"name": "Mom's Corner Store!"})
    assert resp.status_code == 201
    custom = resp.json()
    assert custom["chain_slug"] == "mom_s_corner_store"

    # duplicate slug → 409
    resp = await client.post(
        "/api/v1/households/stores", json={"name": "Hannaford Again", "chain_slug": "hannaford"}
    )
    assert resp.status_code == 409

    # bulk create idempotent
    resp = await client.post(
        "/api/v1/households/stores/bulk",
        json={
            "stores": [
                {"name": "Hannaford", "chain_slug": "hannaford"},
                {"name": "Aldi", "chain_slug": "aldi"},
                {"name": "Aldi", "chain_slug": "aldi"},
                {"name": "Costco", "chain_slug": "costco"},
            ]
        },
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["created_count"] == 2
    assert body["skipped_count"] == 2

    # setting aldi primary clears hannaford
    aldi = next(s for s in body["stores"] if s["chain_slug"] == "aldi")
    resp = await client.patch(
        f"/api/v1/households/stores/{aldi['id']}", json={"is_primary_curbside": True}
    )
    assert resp.status_code == 200
    resp = await client.get("/api/v1/households/stores")
    stores = resp.json()
    primaries = [s["chain_slug"] for s in stores if s["is_primary_curbside"]]
    assert primaries == ["aldi"]

    # invalid search_url_template rejected
    resp = await client.post(
        "/api/v1/households/stores",
        json={"name": "Evil", "search_url_template": "javascript:alert(1)"},
    )
    assert resp.status_code == 422

    # explicit primary in bulk overrides the existing one (first in payload wins)
    resp = await client.post(
        "/api/v1/households/stores/bulk",
        json={
            "stores": [
                {"name": "Target", "chain_slug": "target", "is_primary_curbside": True},
                {"name": "Walmart", "chain_slug": "walmart", "is_primary_curbside": True},
            ]
        },
    )
    assert resp.status_code == 201
    result = {s["chain_slug"]: s["is_primary_curbside"] for s in resp.json()["stores"]}
    assert result == {"target": True, "walmart": False}
    resp = await client.get("/api/v1/households/stores")
    primaries = [s["chain_slug"] for s in resp.json() if s["is_primary_curbside"]]
    assert primaries == ["target"]

    # multiple primaries in one bulk payload: only first gets it (no existing primary case)
    resp = await client.get("/api/v1/households/stores")
    assert len(resp.json()) == 6


async def test_bulk_primary_first_wins(client_factory) -> None:
    async with client_factory() as client:
        await _register(client, "bulkprimary@example.com")
        resp = await client.post(
            "/api/v1/households/stores/bulk",
            json={
                "stores": [
                    {"name": "Hannaford", "chain_slug": "hannaford", "is_primary_curbside": True},
                    {"name": "Aldi", "chain_slug": "aldi", "is_primary_curbside": True},
                ]
            },
        )
        assert resp.status_code == 201
        primaries = [s["chain_slug"] for s in resp.json()["stores"] if s["is_primary_curbside"]]
        assert primaries == ["hannaford"]


async def test_store_delete_nullifies_staple(client: AsyncClient) -> None:
    await _register(client, "delete-store@example.com")
    resp = await client.post(
        "/api/v1/households/stores", json={"name": "Hannaford", "chain_slug": "hannaford"}
    )
    store = resp.json()
    resp = await client.post(
        "/api/v1/staples",
        json={"display_name": "Milk", "default_store_id": store["id"]},
    )
    assert resp.status_code == 201, resp.text
    staple = resp.json()
    assert staple["default_store_id"] == store["id"]

    resp = await client.delete(f"/api/v1/households/stores/{store['id']}")
    assert resp.status_code == 204

    resp = await client.get("/api/v1/staples")
    staples = resp.json()
    assert len(staples) == 1
    assert staples[0]["id"] == staple["id"]
    assert staples[0]["default_store_id"] is None


async def test_starter_pack(client: AsyncClient) -> None:
    await _register(client, "starter@example.com")
    resp = await client.get("/api/v1/staples/starter-pack")
    assert resp.status_code == 200
    groups = {item["staple_group"] for item in resp.json()}
    assert groups == {
        "school_lunch",
        "breakfast",
        "pantry_core",
        "household",
        "oils_vinegars",
        "spices",
        "condiments",
        "baking_dry",
    }
    assert len(resp.json()) >= 55


async def test_staple_crud(client: AsyncClient) -> None:
    await _register(client, "staples@example.com")

    # create minimal
    resp = await client.post("/api/v1/staples", json={"display_name": "Cheese Sticks"})
    assert resp.status_code == 201, resp.text
    staple = resp.json()
    assert staple["canonical_name"] == "cheese sticks"
    assert staple["default_quantity"] is None

    # canonical dedup 409
    resp = await client.post("/api/v1/staples", json={"display_name": " cheese  sticks "})
    assert resp.status_code == 409

    # bulk idempotency
    resp = await client.post(
        "/api/v1/staples/bulk",
        json={
            "items": [
                {"display_name": "Milk", "staple_group": "breakfast"},
                {"display_name": "milk"},
                {"display_name": "Cheese Sticks"},
                {"display_name": "Eggs", "default_quantity": 1, "default_unit": "dozen"},
            ]
        },
    )
    assert resp.status_code == 201
    body = resp.json()
    assert len(body["created"]) == 2
    assert body["skipped_count"] == 2

    # invalid product URL
    resp = await client.post(
        "/api/v1/staples",
        json={"display_name": "Bad", "preferred_product_url": "javascript:alert(1)"},
    )
    assert resp.status_code == 422

    # patch / toggle / filters
    staple_id = staple["id"]
    resp = await client.patch(f"/api/v1/staples/{staple_id}", json={"is_active": False})
    assert resp.status_code == 200
    assert resp.json()["is_active"] is False

    resp = await client.get("/api/v1/staples?active_only=true")
    names = {s["display_name"] for s in resp.json()}
    assert "Cheese Sticks" not in names

    resp = await client.get("/api/v1/staples?group=breakfast")
    assert {s["display_name"] for s in resp.json()} == {"Milk"}

    resp = await client.get("/api/v1/staples?q=egg")
    assert {s["display_name"] for s in resp.json()} == {"Eggs"}

    # explicit null clears quantity/unit/notes
    resp = await client.patch(
        f"/api/v1/staples/{staple_id}",
        json={"default_quantity": None, "default_unit": None, "notes": None},
    )
    assert resp.status_code == 200
    assert resp.json()["default_quantity"] is None

    # rename collision 409
    milk_id = next(
        s["id"] for s in (await client.get("/api/v1/staples")).json() if s["display_name"] == "Milk"
    )
    resp = await client.patch(f"/api/v1/staples/{milk_id}", json={"display_name": "Eggs"})
    assert resp.status_code == 409

    # delete
    resp = await client.delete(f"/api/v1/staples/{staple_id}")
    assert resp.status_code == 204
    resp = await client.delete(f"/api/v1/staples/{staple_id}")
    assert resp.status_code == 404


async def test_store_id_filter_and_assignment(client: AsyncClient) -> None:
    await _register(client, "filter@example.com")
    resp = await client.post(
        "/api/v1/households/stores", json={"name": "Hannaford", "chain_slug": "hannaford"}
    )
    store = resp.json()
    resp = await client.post(
        "/api/v1/staples", json={"display_name": "Milk", "default_store_id": store["id"]}
    )
    assert resp.status_code == 201
    await client.post("/api/v1/staples", json={"display_name": "Eggs"})

    resp = await client.get(f"/api/v1/staples?store_id={store['id']}")
    assert {s["display_name"] for s in resp.json()} == {"Milk"}

    # reassign + clear store
    staple = resp.json()[0]
    resp = await client.patch(f"/api/v1/staples/{staple['id']}", json={"clear_default_store": True})
    assert resp.json()["default_store_id"] is None


async def test_multi_tenant_isolation(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "tenant-a@example.com", "House A")
        await _register(client_b, "tenant-b@example.com", "House B")

        resp = await client_a.post(
            "/api/v1/households/stores", json={"name": "Hannaford", "chain_slug": "hannaford"}
        )
        store_a = resp.json()
        resp = await client_a.post(
            "/api/v1/staples",
            json={"display_name": "Milk", "default_store_id": store_a["id"]},
        )
        staple_a = resp.json()

        # B cannot see A's data
        assert (await client_b.get("/api/v1/households/stores")).json() == []
        assert (await client_b.get("/api/v1/staples")).json() == []

        # B cannot patch/delete A's stores or staples
        resp = await client_b.patch(
            f"/api/v1/households/stores/{store_a['id']}", json={"name": "Hacked"}
        )
        assert resp.status_code == 404
        resp = await client_b.delete(f"/api/v1/households/stores/{store_a['id']}")
        assert resp.status_code == 404
        resp = await client_b.patch(f"/api/v1/staples/{staple_a['id']}", json={"is_active": False})
        assert resp.status_code == 404
        resp = await client_b.delete(f"/api/v1/staples/{staple_a['id']}")
        assert resp.status_code == 404

        # B cannot use A's store_id in create/bulk/patch
        resp = await client_b.post(
            "/api/v1/staples",
            json={"display_name": "Evil", "default_store_id": store_a["id"]},
        )
        assert resp.status_code == 400
        resp = await client_b.post(
            "/api/v1/staples/bulk",
            json={"items": [{"display_name": "Evil", "default_store_id": store_a["id"]}]},
        )
        assert resp.status_code == 400
        await client_b.post("/api/v1/staples", json={"display_name": "Bread"})
        bread = (await client_b.get("/api/v1/staples")).json()[0]
        resp = await client_b.patch(
            f"/api/v1/staples/{bread['id']}", json={"default_store_id": store_a["id"]}
        )
        assert resp.status_code == 400

        # primary curbside invariant never leaks across tenants
        await client_b.post(
            "/api/v1/households/stores",
            json={"name": "Aldi", "chain_slug": "aldi", "is_primary_curbside": True},
        )
        await client_b.post(
            "/api/v1/households/stores",
            json={"name": "Costco", "chain_slug": "costco", "is_primary_curbside": True},
        )
        stores_a = (await client_a.get("/api/v1/households/stores")).json()
        assert all(not s["is_primary_curbside"] for s in stores_a) or len(stores_a) == 1
        assert stores_a[0]["chain_slug"] == "hannaford"


async def test_store_discovery_enriches_stubbed_local_chains(client: AsyncClient) -> None:
    await _register(client, "discover@example.com")

    resp = await client.get("/api/v1/households/stores/discover?zip_code=04101")
    assert resp.status_code == 200, resp.text
    stores = resp.json()
    by_slug = {store["chain_slug"]: store for store in stores}
    assert {"hannaford", "aldi", "market_basket", "costco", "target", "walmart"} <= set(by_slug)
    assert by_slug["hannaford"]["logo_url"] == "https://logos.example.com/hannaford.png"
    assert (
        by_slug["hannaford"]["search_url_template"]
        == "https://www.hannaford.com/search?keyword={query}"
    )
    assert by_slug["aldi"]["cart_integration_type"] == "instacart_idp"
    assert by_slug["trader_joes"]["supports_flyers"] is False


async def test_store_discovery_enriches_canonical_sprouts(
    client: AsyncClient, flyer_provider: StubFlyerProvider, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _register(client, "discover-sprouts@example.com")

    async def discovered(*, zip_code: str):
        return [
            DiscoveredStore(
                name="Sprouts Farmers Market",
                chain_slug="sprouts",
                logo_url="https://logos.example.com/sprouts.png",
            )
        ]

    monkeypatch.setattr(flyer_provider, "discover_stores", discovered)
    resp = await client.get("/api/v1/households/stores/discover?zip_code=80203")
    assert resp.status_code == 200
    sprouts = next(store for store in resp.json() if store["chain_slug"] == "sprouts")
    assert sprouts["cart_integration_type"] == "instacart_idp"
    assert sprouts["search_url_template"] == "https://shop.sprouts.com/search?query={query}"


async def test_store_discovery_blank_invalid_and_provider_error_fall_back(
    client: AsyncClient, flyer_provider: StubFlyerProvider, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _register(client, "discover-fallback@example.com")

    for query in ("", "?zip_code=", "?zip_code=1234"):
        resp = await client.get(f"/api/v1/households/stores/discover{query}")
        assert resp.status_code == 200
        assert len(resp.json()) == 8
        assert resp.json()[0]["chain_slug"] == "hannaford"

    async def broken(*, zip_code: str):
        raise RuntimeError("flipp down")

    monkeypatch.setattr(flyer_provider, "discover_stores", broken)
    resp = await client.get("/api/v1/households/stores/discover?zip_code=04101")
    assert resp.status_code == 200
    assert len(resp.json()) == 8


async def test_store_logo_crud_and_kill_switch(
    client: AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _register(client, "logos@example.com")
    logo = "https://logos.example.com/hannaford.png"

    resp = await client.post(
        "/api/v1/households/stores",
        json={"name": "Hannaford", "chain_slug": "hannaford", "logo_url": logo},
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["logo_url"] == logo
    store_id = resp.json()["id"]

    resp = await client.post(
        "/api/v1/households/stores/bulk",
        json={"stores": [{"name": "Aldi", "chain_slug": "aldi", "logo_url": logo}]},
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["stores"][0]["logo_url"] == logo

    resp = await client.patch(f"/api/v1/households/stores/{store_id}", json={"logo_url": None})
    assert resp.status_code == 200
    assert resp.json()["logo_url"] is None
    resp = await client.patch(f"/api/v1/households/stores/{store_id}", json={"logo_url": logo})
    assert resp.status_code == 200
    assert resp.json()["logo_url"] == logo

    resp = await client.post(
        "/api/v1/households/stores",
        json={"name": "Evil", "logo_url": "javascript:alert(1)"},
    )
    assert resp.status_code == 422

    monkeypatch.setattr(settings, "allow_third_party_store_logos", False)
    assert (await client.get("/api/v1/households/stores")).json()[0]["logo_url"] is None
    discovery = (await client.get("/api/v1/households/stores/discover?zip_code=04101")).json()
    assert all(store["logo_url"] is None for store in discovery)
    session = (await client.get("/api/v1/auth/me")).json()
    assert session["allow_third_party_store_logos"] is False
