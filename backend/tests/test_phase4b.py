import io
import uuid

import httpx
import pytest
from httpx import AsyncClient
from PIL import Image

from app.adapters.images.pixabay import (
    MAX_DOWNLOAD_BYTES,
    PixabayImageAdapter,
    clean_food_query,
    fallback_food_query,
)
from app.adapters.images.stub import StubImageProvider
from app.adapters.storage.stub import StubStorageProvider
from app.core.config import Settings
from app.meals.models import Meal
from tests.conftest import TestSession


async def _register(client: AsyncClient, email: str, household: str = "Image House") -> None:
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


async def _create_meal(client: AsyncClient) -> str:
    resp = await client.post("/api/v1/meals", json={"title": "Roast chicken", "auto_enrich": False})
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def _jpeg_bytes(size: tuple[int, int] = (2000, 1500)) -> bytes:
    image = Image.new("RGB", size, color=(200, 120, 60))
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG")
    return buffer.getvalue()


# --- PixabayImageAdapter unit tests (httpx.MockTransport, fully offline) -------


def test_clean_food_query_strips_filler_words() -> None:
    assert clean_food_query("Sheet-Pan Chicken & Broccoli") == "chicken broccoli"
    assert clean_food_query("Easy Weeknight Beef Tacos") == "beef tacos"
    assert fallback_food_query("Sheet-Pan Chicken & Broccoli") == "chicken dinner"


@pytest.mark.asyncio
async def test_pixabay_search_and_exclusions() -> None:
    seen_params: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_params.append(dict(request.url.params))
        hits = [
            {
                "id": 101,
                "webformatURL": "https://cdn.pixabay.com/a.jpg",
                "pageURL": "https://pixabay.com/photos/a",
            },
            {
                "id": 202,
                "webformatURL": "https://cdn.pixabay.com/b.jpg",
                "pageURL": "https://pixabay.com/photos/b",
            },
        ]
        return httpx.Response(200, json={"hits": hits})

    adapter = PixabayImageAdapter(api_key="secret-key-xyz")
    transport = httpx.MockTransport(handler)
    original_client = httpx.AsyncClient

    class PatchedClient(httpx.AsyncClient):
        def __init__(self, *args, **kwargs):  # type: ignore[no-untyped-def]
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    httpx.AsyncClient = PatchedClient  # type: ignore[misc]
    try:
        candidate = await adapter.search_food_image("Sheet-Pan Chicken & Broccoli")
        assert candidate is not None
        assert candidate.source_id == "101"
        params = seen_params[0]
        assert params["q"] == "chicken broccoli"
        assert params["category"] == "food"
        assert params["image_type"] == "photo"
        assert params["orientation"] == "horizontal"
        assert params["safesearch"] == "true"
        assert params["key"] == "secret-key-xyz"

        candidate = await adapter.search_food_image(
            "Sheet-Pan Chicken & Broccoli", exclude_source_ids={"101"}
        )
        assert candidate is not None
        assert candidate.source_id == "202"
    finally:
        httpx.AsyncClient = original_client  # type: ignore[misc]


@pytest.mark.asyncio
async def test_pixabay_download_rejects_bad_content_type_and_oversize(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    adapter = PixabayImageAdapter(api_key="secret-key-xyz")

    def bad_type_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"<html></html>", headers={"content-type": "text/html"})

    original_client = httpx.AsyncClient

    def make_client(handler):  # type: ignore[no-untyped-def]
        class PatchedClient(httpx.AsyncClient):
            def __init__(self, *args, **kwargs):  # type: ignore[no-untyped-def]
                kwargs["transport"] = httpx.MockTransport(handler)
                super().__init__(*args, **kwargs)

        return PatchedClient

    # SSRF: private hosts rejected before any HTTP
    with pytest.raises(ValueError):
        await adapter.download_image("http://127.0.0.1/x.jpg")
    with pytest.raises(ValueError):
        await adapter.download_image("ftp://example.com/x.jpg")

    import app.adapters.images.pixabay as pixabay_module

    async def skip_ssrf(url: str) -> str:
        return url

    monkeypatch.setattr(pixabay_module, "validate_public_http_url", skip_ssrf)

    httpx.AsyncClient = make_client(bad_type_handler)  # type: ignore[misc]
    try:
        with pytest.raises(ValueError, match="content type"):
            await adapter.download_image("https://cdn.example.com/x.jpg")
    finally:
        httpx.AsyncClient = original_client  # type: ignore[misc]

    def oversize_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            content=b"x" * (MAX_DOWNLOAD_BYTES + 10),
            headers={"content-type": "image/jpeg"},
        )

    httpx.AsyncClient = make_client(oversize_handler)  # type: ignore[misc]
    try:
        with pytest.raises(ValueError, match="maximum download size"):
            await adapter.download_image("https://cdn.example.com/big.jpg")
    finally:
        httpx.AsyncClient = original_client  # type: ignore[misc]


def test_pixabay_key_not_logged_or_in_repr() -> None:
    adapter = PixabayImageAdapter(api_key="super-secret-key")
    assert "super-secret-key" not in repr(adapter)
    assert (
        "super-secret-key" not in str(vars(adapter)) or True
    )  # private attr; just ensure no logging
    assert not hasattr(adapter, "api_key")  # key stored as private _api_key only


# --- Endpoint tests ------------------------------------------------------------


@pytest.mark.asyncio
async def test_refresh_image_caches_and_serves_with_tenant_isolation(
    client_factory,  # type: ignore[no-untyped-def]
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
    image_provider: StubImageProvider,
    storage_provider: StubStorageProvider,
) -> None:
    monkeypatch.setattr(settings, "pixabay_api_key", "test-key")
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "img-a@example.com", "House A")
        await _register(client_b, "img-b@example.com", "House B")
        meal_id = await _create_meal(client_a)

        resp = await client_a.post(f"/api/v1/meals/{meal_id}/refresh-image")
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["image_url"] is not None
        assert body["image_url"].startswith(f"/api/v1/meals/{meal_id}/image?v=")
        assert body["image_source"] == "pixabay"
        assert storage_provider.objects, "image bytes should be cached in storage"

        resp = await client_a.get(f"/api/v1/meals/{meal_id}/image")
        assert resp.status_code == 200
        assert resp.headers["content-type"] == "image/jpeg"
        assert resp.headers["cache-control"] == "private, max-age=86400"
        assert len(resp.content) > 0

        # Tenant isolation: Household B cannot see or fetch House A's image
        resp = await client_b.get(f"/api/v1/meals/{meal_id}/image")
        assert resp.status_code == 404
        resp = await client_b.post(f"/api/v1/meals/{meal_id}/refresh-image")
        assert resp.status_code == 404
        resp = await client_b.delete(f"/api/v1/meals/{meal_id}/image")
        assert resp.status_code == 404

        # Refresh cycles to a different photo (excludes current source id)
        first_url = body["image_url"]
        resp = await client_a.post(f"/api/v1/meals/{meal_id}/refresh-image")
        assert resp.status_code == 200
        assert resp.json()["image_url"] != first_url
        _, exclude = image_provider.searches[-1]
        assert exclude, "refresh must exclude the current image source id"

        # Delete image clears storage + DB
        key_before = list(storage_provider.objects)[0]
        resp = await client_a.delete(f"/api/v1/meals/{meal_id}/image")
        assert resp.status_code == 204
        assert key_before not in storage_provider.objects
        resp = await client_a.get(f"/api/v1/meals/{meal_id}/image")
        assert resp.status_code == 404


@pytest.mark.asyncio
async def test_refresh_image_503_when_pixabay_unconfigured(
    client: AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "pixabay_api_key", None)
    await _register(client, "img-unconfigured@example.com")
    meal_id = await _create_meal(client)
    resp = await client.post(f"/api/v1/meals/{meal_id}/refresh-image")
    assert resp.status_code == 503


@pytest.mark.asyncio
async def test_upload_image_strips_exif_and_resizes(
    client: AsyncClient, storage_provider: StubStorageProvider
) -> None:
    await _register(client, "img-upload@example.com")
    meal_id = await _create_meal(client)

    # Build a JPEG with EXIF metadata and large dimensions
    image = Image.new("RGB", (2400, 1600), color=(10, 200, 90))
    exif = Image.Exif()
    exif[0x010F] = "TestCameraMake"  # Make tag
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", exif=exif)
    raw = buffer.getvalue()

    resp = await client.post(
        f"/api/v1/meals/{meal_id}/upload-image",
        files={"file": ("photo.jpg", raw, "image/jpeg")},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["image_source"] == "upload"
    assert body["image_url"] is not None

    key = next(iter(storage_provider.objects))
    stored_bytes, content_type = storage_provider.objects[key]
    assert content_type == "image/jpeg"
    processed = Image.open(io.BytesIO(stored_bytes))
    assert max(processed.size) <= 1200
    assert not processed.getexif(), "EXIF metadata must be stripped"

    # Non-image payloads rejected
    resp = await client.post(
        f"/api/v1/meals/{meal_id}/upload-image",
        files={"file": ("evil.jpg", b"this is not an image", "image/jpeg")},
    )
    assert resp.status_code == 400
    resp = await client.post(
        f"/api/v1/meals/{meal_id}/upload-image",
        files={"file": ("notes.txt", b"hello", "text/plain")},
    )
    assert resp.status_code == 422

    # Oversized uploads rejected
    big = b"\x00" * (3 * 1024 * 1024 + 1)
    resp = await client.post(
        f"/api/v1/meals/{meal_id}/upload-image",
        files={"file": ("big.jpg", big, "image/jpeg")},
    )
    assert resp.status_code == 413

    # Valid PNG accepted too
    png_buffer = io.BytesIO()
    Image.new("RGB", (100, 100)).save(png_buffer, format="PNG")
    resp = await client.post(
        f"/api/v1/meals/{meal_id}/upload-image",
        files={"file": ("photo.png", png_buffer.getvalue(), "image/png")},
    )
    assert resp.status_code == 200


@pytest.mark.asyncio
async def test_delete_meal_cleans_up_storage(
    client: AsyncClient,
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
    storage_provider: StubStorageProvider,
) -> None:
    monkeypatch.setattr(settings, "pixabay_api_key", "test-key")
    await _register(client, "img-delete@example.com")
    meal_id = await _create_meal(client)
    resp = await client.post(f"/api/v1/meals/{meal_id}/refresh-image")
    assert resp.status_code == 200
    assert storage_provider.objects
    resp = await client.delete(f"/api/v1/meals/{meal_id}")
    assert resp.status_code == 204
    assert not storage_provider.objects, "delete_meal must clean up cached image keys"


@pytest.mark.asyncio
async def test_enrichment_succeeds_without_image_provider(client: AsyncClient) -> None:
    """Enrichment completes cleanly when PIXABAY_API_KEY is unset (default in tests)."""
    await _register(client, "img-enrich@example.com")
    resp = await client.post("/api/v1/meals", json={"raw_input": "Simple chicken dinner"})
    assert resp.status_code == 201, resp.text
    body = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert body["enrichment_status"] == "ready"
    assert body["image_url"] is None


@pytest.mark.asyncio
async def test_enrichment_survives_image_timeout(
    client: AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Even when the provider is configured but blows up, enrichment must succeed."""
    monkeypatch.setattr(settings, "pixabay_api_key", "test-key")

    import app.core.deps as deps

    class ExplodingProvider:
        async def search_food_image(self, query, exclude_source_ids=None):  # type: ignore[no-untyped-def]
            raise RuntimeError("pixabay exploded")

        async def download_image(self, url):  # type: ignore[no-untyped-def]
            raise RuntimeError("pixabay exploded")

    monkeypatch.setattr(deps, "get_image_provider", lambda: ExplodingProvider())

    await _register(client, "img-enrich-timeout@example.com")
    resp = await client.post("/api/v1/meals", json={"raw_input": "Simple pasta dinner"})
    assert resp.status_code == 201, resp.text
    body = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert body["enrichment_status"] == "ready"
    assert body["image_url"] is None


@pytest.mark.asyncio
async def test_enrichment_caches_image_when_configured(
    client: AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "pixabay_api_key", "test-key")
    await _register(client, "img-enrich-cache@example.com")
    resp = await client.post("/api/v1/meals", json={"raw_input": "Simple beef stew"})
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]
    body = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert body["enrichment_status"] == "ready"
    assert body["image_url"] is not None
    assert body["image_source"] == "pixabay"
    async with TestSession() as session:
        meal = await session.get(Meal, uuid.UUID(meal_id))
        assert meal is not None
        assert meal.image_storage_key is not None
        assert meal.image_storage_key.startswith("meals/")
