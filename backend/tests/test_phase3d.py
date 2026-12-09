import asyncio
import json
import os
import sys
import uuid
from pathlib import Path

import httpx
from httpx import AsyncClient
from sqlalchemy import make_url, text
from sqlalchemy.ext.asyncio import create_async_engine

from app.adapters.exports.base import ExportItem
from app.adapters.exports.instacart_idp import InstacartIDPAdapter, InstacartIDPError
from app.adapters.exports.stub import StubDigitalCartProvider
from app.core.config import get_settings
from app.core.deps import get_digital_cart_provider
from app.households.models import HouseholdStore
from app.main import app
from app.shopping.models import ShoppingListItem
from app.shopping.router import _digital_cart_payload_hash

BACKEND_DIR = Path(__file__).resolve().parents[1]


async def _register(client: AsyncClient, email: str) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "Cart House",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.patch(
        "/api/v1/households/current", json={"zip_code": "04101", "allergies": []}
    )
    assert resp.status_code == 200, resp.text


async def _add_store(client: AsyncClient, slug: str, name: str) -> dict:
    resp = await client.post("/api/v1/households/stores", json={"name": name, "chain_slug": slug})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_store_preset_capabilities_and_toggle_validation(client: AsyncClient) -> None:
    await _register(client, "capabilities@example.com")
    presets = (await client.get("/api/v1/households/store-presets")).json()
    by_slug = {preset["chain_slug"]: preset for preset in presets}
    for slug in ("aldi", "costco", "target", "walmart", "shaws"):
        assert by_slug[slug]["cart_integration_type"] == "instacart_idp"
        assert by_slug[slug]["cart_integration_enabled"] is True
        assert "Digital Cart" in by_slug[slug]["cart_integration_label"]
    for slug in ("hannaford", "trader_joes", "market_basket"):
        assert by_slug[slug]["cart_integration_type"] == "none"
        assert by_slug[slug]["cart_integration_enabled"] is False

    aldi = await _add_store(client, "aldi", "Aldi")
    hannaford = await _add_store(client, "hannaford", "Hannaford")
    assert aldi["cart_integration_type"] == "instacart_idp"
    assert aldi["cart_integration_enabled"] is True
    assert hannaford["cart_integration_type"] == "none"
    assert hannaford["cart_integration_enabled"] is False

    resp = await client.patch(
        f"/api/v1/households/stores/{aldi['id']}", json={"cart_integration_enabled": False}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["cart_integration_enabled"] is False
    resp = await client.patch(
        f"/api/v1/households/stores/{hannaford['id']}",
        json={"cart_integration_enabled": True},
    )
    assert resp.status_code == 400
    resp = await client.patch(
        f"/api/v1/households/stores/{aldi['id']}",
        json={"external_retailer_key": "aldi-key"},
    )
    assert resp.status_code == 200
    assert resp.json()["external_retailer_key"] == "aldi-key"
    resp = await client.patch(
        f"/api/v1/households/stores/{aldi['id']}", json={"clear_external_retailer_key": True}
    )
    assert resp.json()["external_retailer_key"] is None


async def test_instacart_idp_posts_measurements_and_resolves_retailer() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path == "/idp/v1/products/products_link":
            assert request.headers["authorization"] == "Bearer test-secret"
            return httpx.Response(
                200,
                json={"products_link_url": "https://www.instacart.com/store/shopping_list/abc?x=1"},
                request=request,
            )
        if request.url.path == "/idp/v1/retailers":
            return httpx.Response(
                200,
                json={"retailers": [{"name": "Aldi", "retailer_key": "aldi-123"}]},
                request=request,
            )
        return httpx.Response(404, request=request)

    adapter = InstacartIDPAdapter(
        api_key="test-secret",
        base_url="https://connect.instacart.test",
        partner_linkback_url="https://suppergrid.com/shopping",
        transport=httpx.MockTransport(handler),
    )
    result = await adapter.create_shopping_list_link(
        title="SupperGrid — Aldi",
        items=[
            ExportItem(display_name="Ground beef", quantity=1.5, unit="lb"),
            ExportItem(display_name="Eggs", quantity=1, unit="dozen"),
            ExportItem(display_name="Rice noodles", quantity=500, unit="g"),
        ],
        store_name="Aldi",
        store_slug="aldi",
        postal_code="04101",
    )
    assert (
        result.cart_url
        == "https://www.instacart.com/store/shopping_list/abc?x=1&retailer_key=aldi-123"
    )
    assert result.retailer_key == "aldi-123"
    post = next(req for req in requests if req.method == "POST")
    payload = json.loads(post.content)
    assert payload["link_type"] == "shopping_list"
    assert payload["landing_page_configuration"]["partner_linkback_url"] == (
        "https://suppergrid.com/shopping"
    )
    first = payload["line_items"][0]
    assert first["line_item_measurements"] == [{"quantity": 1.5, "unit": "pound"}]
    assert payload["line_items"][1]["line_item_measurements"] == [{"quantity": 12, "unit": "each"}]
    assert payload["line_items"][2]["line_item_measurements"] == [{"quantity": 500, "unit": "gram"}]
    assert "quantity" not in first
    assert "unit" not in first
    lookup = next(req for req in requests if req.method == "GET")
    assert lookup.url.params["postal_code"] == "04101"
    assert lookup.url.params["country_code"] == "US"


async def test_instacart_idp_degrades_without_retailer_match_and_rejects_bad_url() -> None:
    def retailer_failure(request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            return httpx.Response(500, json={"error": "upstream"}, request=request)
        return httpx.Response(
            200,
            json={"products_link_url": "https://www.instacart.com/store/shopping_list/abc"},
            request=request,
        )

    adapter = InstacartIDPAdapter(
        api_key="secret-never-leak",
        base_url="https://connect.instacart.test",
        partner_linkback_url=None,
        transport=httpx.MockTransport(retailer_failure),
    )
    result = await adapter.create_shopping_list_link(
        title="t",
        items=[ExportItem(display_name="Milk")],
        store_name="Aldi",
        store_slug="aldi",
        postal_code="04101",
    )
    assert result.cart_url == "https://www.instacart.com/store/shopping_list/abc"
    assert result.retailer_key is None

    def insecure(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"products_link_url": "http://evil.example.com/cart"}, request=request
        )

    adapter = InstacartIDPAdapter(
        api_key="secret-never-leak",
        base_url="https://connect.instacart.test",
        partner_linkback_url=None,
        transport=httpx.MockTransport(insecure),
    )
    try:
        await adapter.create_shopping_list_link(
            title="t",
            items=[ExportItem(display_name="Milk")],
            store_name="Aldi",
            store_slug="aldi",
        )
        raise AssertionError("expected invalid URL rejection")
    except InstacartIDPError as exc:
        assert "secret-never-leak" not in str(exc)


async def _build_list_with_item(client: AsyncClient, store_id: str) -> dict:
    resp = await client.post(
        "/api/v1/shopping-lists/generate",
        json={"allow_staples_only": True, "include_staples": False, "include_routines": False},
    )
    assert resp.status_code == 201, resp.text
    shopping = resp.json()
    resp = await client.post(
        f"/api/v1/shopping-lists/{shopping['id']}/items",
        json={
            "display_name": "Ground beef",
            "quantity": 1,
            "unit": "lb",
            "store_id": store_id,
        },
    )
    assert resp.status_code == 201, resp.text
    return shopping


def test_digital_cart_hash_includes_mixed_quantity_display() -> None:
    store = HouseholdStore(id=uuid.uuid4(), external_retailer_key=None)

    def row(quantity_display: str) -> ShoppingListItem:
        return ShoppingListItem(
            canonical_name="eggs",
            display_name="Eggs",
            quantity=None,
            unit=None,
            quantity_display=quantity_display,
        )

    assert _digital_cart_payload_hash(store, [row("1 dozen + 2 count")]) != (
        _digital_cart_payload_hash(store, [row("1 dozen + 3 count")])
    )


async def test_digital_cart_endpoint_caching_invalidation_and_validation(
    client: AsyncClient,
) -> None:
    await _register(client, "digital-cart@example.com")
    aldi = await _add_store(client, "aldi", "Aldi")
    hannaford = await _add_store(client, "hannaford", "Hannaford")
    shopping = await _build_list_with_item(client, aldi["id"])

    class DiscoveringStub(StubDigitalCartProvider):
        async def create_shopping_list_link(self, **kwargs):  # type: ignore[no-untyped-def]
            result = await super().create_shopping_list_link(**kwargs)
            result.retailer_key = "retailer-aldi"
            return result

    provider = DiscoveringStub(configured=True)
    app.dependency_overrides[get_digital_cart_provider] = lambda: provider

    url = f"/api/v1/shopping-lists/{shopping['id']}/digital-cart-link"
    resp = await client.post(url, json={"store_id": aldi["id"]})
    assert resp.status_code == 200, resp.text
    first = resp.json()
    assert first["cached"] is False
    assert first["cart_url"] == "https://www.instacart.com/store/shopping_list/stub-aldi"
    assert first["item_count"] == 1
    assert len(provider.calls) == 1
    assert provider.calls[0]["postal_code"] == "04101"

    resp = await client.post(url, json={"store_id": aldi["id"]})
    assert resp.status_code == 200
    assert resp.json()["cached"] is True
    assert len(provider.calls) == 1
    stores = (await client.get("/api/v1/households/stores")).json()
    assert (
        next(store for store in stores if store["id"] == aldi["id"])["external_retailer_key"]
        == "retailer-aldi"
    )

    item = (await client.get("/api/v1/shopping-lists/current")).json()["shopping_list"]["items"][0]
    resp = await client.patch(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{item['id']}", json={"quantity": 2}
    )
    assert resp.status_code == 200
    resp = await client.post(url, json={"store_id": aldi["id"]})
    assert resp.status_code == 200
    assert resp.json()["cached"] is False
    assert len(provider.calls) == 2

    resp = await client.post(url, json={"store_id": hannaford["id"]})
    assert resp.status_code == 400
    await client.patch(
        f"/api/v1/households/stores/{aldi['id']}", json={"cart_integration_enabled": False}
    )
    resp = await client.post(url, json={"store_id": aldi["id"]})
    assert resp.status_code == 400


async def test_digital_cart_endpoint_empty_unconfigured_and_tenant_isolation(
    client_factory,
) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "cart-a@example.com")
        await _register(client_b, "cart-b@example.com")
        aldi_a = await _add_store(client_a, "aldi", "Aldi")
        shopping = await _build_list_with_item(client_a, aldi_a["id"])
        url = f"/api/v1/shopping-lists/{shopping['id']}/digital-cart-link"

        # app_env=test default provider is deliberately unconfigured.
        resp = await client_a.post(url, json={"store_id": aldi_a["id"]})
        assert resp.status_code == 503

        provider = StubDigitalCartProvider(configured=True)
        app.dependency_overrides[get_digital_cart_provider] = lambda: provider
        resp = await client_b.post(url, json={"store_id": aldi_a["id"]})
        assert resp.status_code == 404

        aldi_b = await _add_store(client_b, "aldi", "Aldi")
        resp = await client_b.post(url, json={"store_id": aldi_b["id"]})
        assert resp.status_code == 404

        empty = await client_b.post(
            "/api/v1/shopping-lists/generate",
            json={
                "allow_staples_only": True,
                "include_staples": False,
                "include_routines": False,
            },
        )
        empty_id = empty.json()["id"]
        resp = await client_b.post(
            f"/api/v1/shopping-lists/{empty_id}/digital-cart-link",
            json={"store_id": aldi_a["id"]},
        )
        assert resp.status_code == 404
        resp = await client_b.post(
            f"/api/v1/shopping-lists/{empty_id}/digital-cart-link",
            json={"store_id": aldi_b["id"]},
        )
        assert resp.status_code == 400


async def _run_alembic(args: tuple[str, ...], env: dict[str, str]) -> None:
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-m",
        "alembic",
        *args,
        cwd=BACKEND_DIR,
        env=env,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await process.communicate()
    assert process.returncode == 0, (
        f"alembic {' '.join(args)} failed\n{stdout.decode()}\n{stderr.decode()}"
    )


async def test_alembic_0015_backfill_and_roundtrip() -> None:
    settings_url = make_url(get_settings().database_url)
    database = "suppergrid_phase3d_migration_test"
    migration_url = settings_url.set(database=database).render_as_string(hide_password=False)
    admin = create_async_engine(settings_url, isolation_level="AUTOCOMMIT")
    try:
        async with admin.connect() as conn:
            await conn.execute(text(f'DROP DATABASE IF EXISTS "{database}"'))
            await conn.execute(text(f'CREATE DATABASE "{database}"'))
    finally:
        await admin.dispose()

    env = os.environ.copy()
    env["DATABASE_URL"] = migration_url
    engine = create_async_engine(migration_url)
    household_id = str(uuid.uuid4())
    aldi_id = str(uuid.uuid4())
    hannaford_id = str(uuid.uuid4())
    try:
        await _run_alembic(("upgrade", "0014"), env)
        async with engine.begin() as conn:
            await conn.execute(
                text("INSERT INTO households (id, name) VALUES (:id, 'Migration House')"),
                {"id": household_id},
            )
            await conn.execute(
                text(
                    "INSERT INTO household_stores (id, household_id, name, chain_slug) VALUES "
                    "(:id, :household_id, 'Aldi', 'aldi'), "
                    "(:second_id, :household_id, 'Hannaford', 'hannaford')"
                ),
                {"id": aldi_id, "second_id": hannaford_id, "household_id": household_id},
            )
        await _run_alembic(("upgrade", "head"), env)
        async with engine.connect() as conn:
            rows = {
                row[0]: (row[1], row[2])
                for row in (
                    await conn.execute(
                        text(
                            "SELECT chain_slug, cart_integration_type, cart_integration_enabled "
                            "FROM household_stores"
                        )
                    )
                ).all()
            }
            assert rows == {"aldi": ("instacart_idp", True), "hannaford": ("none", False)}
        await _run_alembic(("downgrade", "-1"), env)
        await _run_alembic(("upgrade", "head"), env)
    finally:
        await engine.dispose()
        admin = create_async_engine(settings_url, isolation_level="AUTOCOMMIT")
        try:
            async with admin.connect() as conn:
                await conn.execute(text(f'DROP DATABASE IF EXISTS "{database}"'))
        finally:
            await admin.dispose()
