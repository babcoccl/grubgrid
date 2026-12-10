import io
import uuid

import httpx
import pytest
from httpx import AsyncClient
from PIL import Image

import app.adapters.images.recipe_link as recipe_link_module
from app.adapters.images.recipe_link import MAX_DOWNLOAD_BYTES, RecipeLinkImageAdapter
from app.adapters.images.stub import StubImageProvider
from app.adapters.recipes.http_fetcher import parse_recipe_html
from app.adapters.recipes.stub import StubRecipeFetcher
from app.adapters.storage.stub import StubStorageProvider
from app.core.config import Settings
from app.meals.images import (
    attribution_domain,
    fetch_recipe_link_photo,
    process_image_bytes,
    recipe_photo_source_id,
)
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


JSON_LD_HTML = """
<html><head>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Recipe",
  "name": "Test Recipe",
  "image": "https://cdn.example.com/jsonld-photo.jpg",
  "recipeIngredient": ["1 lb chicken", "2 cups rice"],
  "recipeInstructions": "Cook it."
}
</script>
</head><body>recipe</body></html>
"""

OG_IMAGE_HTML = """
<html><head>
<meta property="og:image" content="/static/og-photo.jpg">
</head><body><h1>Some Recipe</h1><p>ingredient one</p></body></html>
"""

JS_IMAGE_HTML = """
<html><head>
<meta property="og:image" content="javascript:alert(1)">
</head><body><h1>Some Recipe</h1></body></html>
"""


# --- parse_recipe_html image extraction ----------------------------------------


def test_parse_recipe_html_extracts_jsonld_image() -> None:
    scraped = parse_recipe_html(JSON_LD_HTML, "https://example.com/recipe")
    assert scraped.image_url == "https://cdn.example.com/jsonld-photo.jpg"


def test_parse_recipe_html_og_image_fallback_and_relative_resolution() -> None:
    scraped = parse_recipe_html(OG_IMAGE_HTML, "https://example.com/blog/recipe")
    assert scraped.image_url == "https://example.com/static/og-photo.jpg"


def test_parse_recipe_html_ignores_non_http_schemes() -> None:
    scraped = parse_recipe_html(JS_IMAGE_HTML, "https://example.com/recipe")
    assert scraped.image_url is None


# --- RecipeLinkImageAdapter unit tests (httpx.MockTransport, fully offline) ----


def _patched_client(handler):  # type: ignore[no-untyped-def]
    class PatchedClient(httpx.AsyncClient):
        def __init__(self, *args, **kwargs):  # type: ignore[no-untyped-def]
            kwargs["transport"] = httpx.MockTransport(handler)
            super().__init__(*args, **kwargs)

    return PatchedClient


async def _skip_ssrf(url: str) -> str:
    return url


@pytest.mark.asyncio
async def test_recipe_link_download_valid_image_with_browser_ua(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, content=_jpeg_bytes(), headers={"content-type": "image/jpeg"})

    monkeypatch.setattr(recipe_link_module, "validate_public_http_url", _skip_ssrf)
    adapter = RecipeLinkImageAdapter()
    original = httpx.AsyncClient
    httpx.AsyncClient = _patched_client(handler)  # type: ignore[misc]
    try:
        data, content_type = await adapter.download_image("https://cdn.example.com/x.jpg")
    finally:
        httpx.AsyncClient = original  # type: ignore[misc]
    assert content_type == "image/jpeg"
    assert data
    assert "Mozilla" in seen[0].headers["user-agent"]


@pytest.mark.asyncio
async def test_recipe_link_follows_public_redirect_rejects_private(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    adapter = RecipeLinkImageAdapter()

    def redirect_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/start.jpg":
            return httpx.Response(
                302, headers={"location": "/final.jpg", "content-type": "image/jpeg"}
            )
        return httpx.Response(200, content=_jpeg_bytes(), headers={"content-type": "image/jpeg"})

    monkeypatch.setattr(recipe_link_module, "validate_public_http_url", _skip_ssrf)
    original = httpx.AsyncClient
    httpx.AsyncClient = _patched_client(redirect_handler)  # type: ignore[misc]
    try:
        data, _ = await adapter.download_image("https://cdn.example.com/start.jpg")
        assert data
    finally:
        httpx.AsyncClient = original  # type: ignore[misc]

    # SSRF: redirect target validation must be invoked and private hosts rejected.
    real_validate_calls: list[str] = []

    async def tracking_validate(url: str) -> str:
        real_validate_calls.append(url)
        if "169.254.169.254" in url or "127.0.0.1" in url:
            raise ValueError(
                "Private, loopback, link-local, or reserved recipe URLs are not allowed"
            )
        return url

    def evil_redirect_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "http://169.254.169.254/latest/meta-data"})

    monkeypatch.setattr(recipe_link_module, "validate_public_http_url", tracking_validate)
    httpx.AsyncClient = _patched_client(evil_redirect_handler)  # type: ignore[misc]
    try:
        with pytest.raises(ValueError):
            await adapter.download_image("https://cdn.example.com/start.jpg")
    finally:
        httpx.AsyncClient = original  # type: ignore[misc]
    assert any("169.254.169.254" in url for url in real_validate_calls)


@pytest.mark.asyncio
async def test_recipe_link_rejects_bad_content_type_and_oversize(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    adapter = RecipeLinkImageAdapter()
    monkeypatch.setattr(recipe_link_module, "validate_public_http_url", _skip_ssrf)
    original = httpx.AsyncClient

    def bad_type_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"<html></html>", headers={"content-type": "text/html"})

    httpx.AsyncClient = _patched_client(bad_type_handler)  # type: ignore[misc]
    try:
        with pytest.raises(ValueError, match="content type"):
            await adapter.download_image("https://cdn.example.com/x.jpg")
    finally:
        httpx.AsyncClient = original  # type: ignore[misc]

    def oversize_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            content=b"x" * (MAX_DOWNLOAD_BYTES + 10),
            headers={"content-type": "image/jpeg"},
        )

    httpx.AsyncClient = _patched_client(oversize_handler)  # type: ignore[misc]
    try:
        with pytest.raises(ValueError, match="maximum download size"):
            await adapter.download_image("https://cdn.example.com/big.jpg")
    finally:
        httpx.AsyncClient = original  # type: ignore[misc]


@pytest.mark.asyncio
async def test_recipe_link_ssrf_rejects_private_urls() -> None:
    adapter = RecipeLinkImageAdapter()
    with pytest.raises(ValueError):
        await adapter.download_image("http://127.0.0.1/x.jpg")
    with pytest.raises(ValueError):
        await adapter.download_image("ftp://example.com/x.jpg")


# --- Photo resolution pipeline --------------------------------------------------


def test_process_image_bytes_downscales_and_strips_exif() -> None:
    image = Image.new("RGB", (2000, 1500), color=(10, 200, 90))
    exif = Image.Exif()
    exif[0x010F] = "TestCameraMake"
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", exif=exif)

    processed = process_image_bytes(buffer.getvalue(), max_dimensions=(640, 420), quality=82)
    result = Image.open(io.BytesIO(processed))
    assert result.format == "JPEG"
    assert result.width <= 640
    assert result.height <= 420
    assert not result.getexif(), "EXIF metadata must be stripped"


def test_source_id_and_attribution_domain() -> None:
    assert recipe_photo_source_id("https://www.BudgetBytes.com/chicken/") == recipe_photo_source_id(
        "https://www.budgetbytes.com/chicken"
    )
    assert recipe_photo_source_id("https://example.com/a#frag") == recipe_photo_source_id(
        "https://example.com/a"
    )
    assert attribution_domain("https://www.budgetbytes.com/x") == "budgetbytes.com"


@pytest.mark.asyncio
async def test_fetch_photo_direct_source_url_attribution() -> None:
    fetcher = StubRecipeFetcher()
    image_provider = StubImageProvider()
    photo = await fetch_recipe_link_photo(
        title="Chicken",
        source_url="https://www.budgetbytes.com/chicken/",
        reference_recipes=[],
        recipe_fetcher=fetcher,
        image_provider=image_provider,
    )
    assert photo is not None
    assert photo.source == "recipe_source"
    assert photo.attribution_url == "https://www.budgetbytes.com/chicken/"
    assert photo.attribution_label == "budgetbytes.com"
    assert photo.jpeg_bytes


@pytest.mark.asyncio
async def test_fetch_photo_scraped_image_url_skips_refetch() -> None:
    fetcher = StubRecipeFetcher()
    image_provider = StubImageProvider()
    photo = await fetch_recipe_link_photo(
        title="Chicken",
        source_url="https://example.com/recipe",
        reference_recipes=[],
        scraped_image_url="https://cdn.example.com/pre-scraped.jpg",
        recipe_fetcher=fetcher,
        image_provider=image_provider,
    )
    assert photo is not None
    assert photo.source == "recipe_source"
    assert fetcher.fetched_urls == [], "pre-scraped image_url must not re-fetch the HTML page"
    assert image_provider.downloaded_urls == ["https://cdn.example.com/pre-scraped.jpg"]


@pytest.mark.asyncio
async def test_fetch_photo_reference_fallback_attribution() -> None:
    fetcher = StubRecipeFetcher()
    image_provider = StubImageProvider()
    references = [
        {
            "title": "Similar chicken",
            "url": "https://www.skinnytaste.com/chicken/",
            "domain": "skinnytaste.com",
            "snippet": None,
        }
    ]
    photo = await fetch_recipe_link_photo(
        title="Chicken dinner",
        source_url=None,
        reference_recipes=references,
        recipe_fetcher=fetcher,
        image_provider=image_provider,
    )
    assert photo is not None
    assert photo.source == "recipe_reference"
    assert photo.attribution_url == "https://www.skinnytaste.com/chicken/"
    assert photo.attribution_label == "skinnytaste.com"


@pytest.mark.asyncio
async def test_fetch_photo_excludes_cycled_sources() -> None:
    fetcher = StubRecipeFetcher()
    image_provider = StubImageProvider()
    source_url = "https://example.com/recipe"
    photo = await fetch_recipe_link_photo(
        title="Chicken",
        source_url=source_url,
        reference_recipes=[],
        recipe_fetcher=fetcher,
        image_provider=image_provider,
        exclude_source_ids={recipe_photo_source_id(source_url)},
    )
    assert photo is None


# --- Endpoint tests -------------------------------------------------------------


async def _set_meal_image_fields(
    meal_id: str,
    *,
    image_source: str | None,
    with_key: bool = True,
    reference_recipes: list | None = None,
    source_url: str | None = None,
) -> None:
    async with TestSession() as session:
        meal = await session.get(Meal, uuid.UUID(meal_id))
        assert meal is not None
        if with_key:
            meal.image_storage_key = f"meals/{meal.household_id}/{meal.id}.jpg"
            meal.image_content_type = "image/jpeg"
            meal.image_source_id = "legacy-1"
        meal.image_source = image_source
        if reference_recipes is not None:
            meal.reference_recipes = reference_recipes
        if source_url is not None:
            meal.source_url = source_url
        await session.commit()


@pytest.mark.asyncio
async def test_refresh_image_cycles_sources_and_tenant_isolation(
    client_factory,  # type: ignore[no-untyped-def]
    storage_provider: StubStorageProvider,
    search_provider,  # type: ignore[no-untyped-def]
) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "img-a@example.com", "House A")
        await _register(client_b, "img-b@example.com", "House B")
        meal_id = await _create_meal(client_a)
        references = [
            {
                "title": "Ref 1",
                "url": "https://ref1.example.com/r",
                "domain": "ref1.example.com",
                "snippet": None,
            },
            {
                "title": "Ref 2",
                "url": "https://ref2.example.com/r",
                "domain": "ref2.example.com",
                "snippet": None,
            },
        ]
        await _set_meal_image_fields(
            meal_id,
            image_source=None,
            with_key=False,
            reference_recipes=references,
            source_url="https://blog.example.com/roast-chicken",
        )

        # Cycle 1: direct source_url wins
        resp = await client_a.post(f"/api/v1/meals/{meal_id}/refresh-image")
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["image_source"] == "recipe_source"
        assert body["image_attribution_url"] == "https://blog.example.com/roast-chicken"
        assert body["image_attribution_label"] == "blog.example.com"

        # Cycle 2: excludes the current source, falls to reference_recipes[0]
        resp = await client_a.post(f"/api/v1/meals/{meal_id}/refresh-image")
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["image_source"] == "recipe_reference"
        assert body["image_attribution_url"] == "https://ref1.example.com/r"
        assert body["image_attribution_label"] == "ref1.example.com"

        # Cycle 3: reference_recipes[1]
        resp = await client_a.post(f"/api/v1/meals/{meal_id}/refresh-image")
        assert resp.status_code == 200, resp.text
        assert resp.json()["image_attribution_url"] == "https://ref2.example.com/r"

        # Cycle 4: rotation wraps back to the direct source recipe
        resp = await client_a.post(f"/api/v1/meals/{meal_id}/refresh-image")
        assert resp.status_code == 200, resp.text
        assert resp.json()["image_source"] == "recipe_source"

        # A meal with a single candidate and no discoverable references -> 404, photo preserved
        search_provider._results = []
        single_id = await _create_meal(client_a)
        await _set_meal_image_fields(
            single_id,
            image_source=None,
            with_key=False,
            reference_recipes=[],
            source_url="https://blog.example.com/only-recipe",
        )
        resp = await client_a.post(f"/api/v1/meals/{single_id}/refresh-image")
        assert resp.status_code == 200, resp.text
        resp = await client_a.post(f"/api/v1/meals/{single_id}/refresh-image")
        assert resp.status_code == 404
        body = (await client_a.get(f"/api/v1/meals/{single_id}")).json()
        assert body["image_attribution_url"] == "https://blog.example.com/only-recipe"

        # Tenant isolation: Household B cannot access House A's meal image endpoints
        resp = await client_b.get(f"/api/v1/meals/{meal_id}/image")
        assert resp.status_code == 404
        resp = await client_b.post(f"/api/v1/meals/{meal_id}/refresh-image")
        assert resp.status_code == 404
        resp = await client_b.delete(f"/api/v1/meals/{meal_id}/image")
        assert resp.status_code == 404

        # Served image requires auth and uses cache headers
        resp = await client_a.get(f"/api/v1/meals/{meal_id}/image")
        assert resp.status_code == 200
        assert resp.headers["content-type"] == "image/jpeg"
        assert resp.headers["cache-control"] == "private, max-age=86400"


@pytest.mark.asyncio
async def test_refresh_image_503_when_import_disabled(
    client: AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "allow_recipe_image_import", False)
    await _register(client, "img-disabled@example.com")
    meal_id = await _create_meal(client)
    resp = await client.post(f"/api/v1/meals/{meal_id}/refresh-image")
    assert resp.status_code == 503


@pytest.mark.asyncio
async def test_upload_and_delete_clear_attribution(
    client: AsyncClient, storage_provider: StubStorageProvider
) -> None:
    await _register(client, "img-upload@example.com")
    meal_id = await _create_meal(client)
    await _set_meal_image_fields(
        meal_id,
        image_source=None,
        with_key=False,
        source_url="https://blog.example.com/roast-chicken",
    )
    resp = await client.post(f"/api/v1/meals/{meal_id}/refresh-image")
    assert resp.status_code == 200
    assert resp.json()["image_attribution_url"] is not None

    # Upload clears attribution
    resp = await client.post(
        f"/api/v1/meals/{meal_id}/upload-image",
        files={"file": ("photo.jpg", _jpeg_bytes((800, 600)), "image/jpeg")},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["image_source"] == "upload"
    assert body["image_attribution_url"] is None
    assert body["image_attribution_label"] is None

    # Delete clears attribution
    await _set_meal_image_fields(
        meal_id, image_source=None, with_key=False, source_url="https://blog.example.com/x"
    )
    resp = await client.post(f"/api/v1/meals/{meal_id}/refresh-image")
    assert resp.status_code == 200
    resp = await client.delete(f"/api/v1/meals/{meal_id}/image")
    assert resp.status_code == 204
    body = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert body["image_url"] is None
    assert body["image_attribution_url"] is None
    assert body["image_attribution_label"] is None


@pytest.mark.asyncio
async def test_upload_image_strips_exif_and_resizes(
    client: AsyncClient, storage_provider: StubStorageProvider
) -> None:
    await _register(client, "img-upload2@example.com")
    meal_id = await _create_meal(client)

    image = Image.new("RGB", (2400, 1600), color=(10, 200, 90))
    exif = Image.Exif()
    exif[0x010F] = "TestCameraMake"
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", exif=exif)
    raw = buffer.getvalue()

    resp = await client.post(
        f"/api/v1/meals/{meal_id}/upload-image",
        files={"file": ("photo.jpg", raw, "image/jpeg")},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["image_source"] == "upload"

    key = next(iter(storage_provider.objects))
    stored_bytes, content_type = storage_provider.objects[key]
    assert content_type == "image/jpeg"
    processed = Image.open(io.BytesIO(stored_bytes))
    assert max(processed.size) <= 1200
    assert not processed.getexif(), "EXIF metadata must be stripped"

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

    big = b"\x00" * (3 * 1024 * 1024 + 1)
    resp = await client.post(
        f"/api/v1/meals/{meal_id}/upload-image",
        files={"file": ("big.jpg", big, "image/jpeg")},
    )
    assert resp.status_code == 413


# --- Enrichment integration ------------------------------------------------------


@pytest.mark.asyncio
async def test_enrichment_caches_recipe_reference_photo_atomically(
    client: AsyncClient,
) -> None:
    """Text meals enrich with a linked reference photo committed alongside 'ready'."""
    await _register(client, "img-enrich@example.com")
    resp = await client.post("/api/v1/meals", json={"raw_input": "Simple chicken dinner"})
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]
    body = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert body["enrichment_status"] == "ready"
    assert body["image_url"] is not None
    assert body["image_source"] == "recipe_reference"
    assert body["image_attribution_url"] is not None
    assert body["image_attribution_label"] is not None
    async with TestSession() as session:
        meal = await session.get(Meal, uuid.UUID(meal_id))
        assert meal is not None
        assert meal.image_storage_key is not None
        assert meal.image_storage_key.startswith("meals/")
        assert meal.enrichment_status == "ready"


@pytest.mark.asyncio
async def test_enrichment_source_url_photo_without_refetch(
    client: AsyncClient, recipe_fetcher: StubRecipeFetcher
) -> None:
    """Recipe-URL meals reuse the scraped image_url (no duplicate page fetch)."""
    await _register(client, "img-enrich-url@example.com")
    source_url = "https://recipes.example.com/roast-beef"
    resp = await client.post(
        "/api/v1/meals",
        json={"title": "Roast beef", "source_url": source_url, "auto_enrich": True},
    )
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]
    body = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert body["enrichment_status"] == "ready"
    assert body["image_source"] == "recipe_source"
    assert body["image_attribution_url"] == source_url
    assert body["image_attribution_label"] == "recipes.example.com"
    fetches = [url for url in recipe_fetcher.fetched_urls if url == source_url]
    assert len(fetches) == 1, "recipe page must be fetched exactly once"


@pytest.mark.asyncio
async def test_enrichment_survives_image_provider_failure(
    client: AsyncClient, image_provider: StubImageProvider
) -> None:
    image_provider.error = RuntimeError("image host exploded")
    await _register(client, "img-enrich-fail@example.com")
    resp = await client.post("/api/v1/meals", json={"raw_input": "Simple pasta dinner"})
    assert resp.status_code == 201, resp.text
    body = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert body["enrichment_status"] == "ready"
    assert body["image_url"] is None


@pytest.mark.asyncio
async def test_enrichment_skips_photo_when_import_disabled(
    client: AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "allow_recipe_image_import", False)
    await _register(client, "img-enrich-disabled@example.com")
    resp = await client.post("/api/v1/meals", json={"raw_input": "Simple beef stew"})
    assert resp.status_code == 201, resp.text
    body = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert body["enrichment_status"] == "ready"
    assert body["image_url"] is None


@pytest.mark.asyncio
async def test_enrichment_never_overwrites_upload_photo(
    client: AsyncClient, storage_provider: StubStorageProvider
) -> None:
    """A pre-existing user upload must survive enrichment untouched."""
    await _register(client, "img-enrich-upload@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Roast chicken",
            "raw_input": "Roast chicken with herbs",
            "auto_enrich": False,
        },
    )
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]
    resp = await client.post(
        f"/api/v1/meals/{meal_id}/upload-image",
        files={"file": ("photo.jpg", _jpeg_bytes((800, 600)), "image/jpeg")},
    )
    assert resp.status_code == 200
    upload_url = resp.json()["image_url"]

    resp = await client.post(f"/api/v1/meals/{meal_id}/enrich")
    assert resp.status_code == 202, resp.text
    body = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert body["enrichment_status"] == "ready"
    assert body["image_source"] == "upload"
    assert body["image_url"] == upload_url


# --- Bulk endpoints ----------------------------------------------------------------


@pytest.mark.asyncio
async def test_clear_stock_photos_tenant_scoped(
    client_factory,  # type: ignore[no-untyped-def]
) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "clear-a@example.com", "House A")
        await _register(client_b, "clear-b@example.com", "House B")
        pixabay_a = await _create_meal(client_a)
        upload_a = await _create_meal(client_a)
        pixabay_b = await _create_meal(client_b)

        await _set_meal_image_fields(pixabay_a, image_source="pixabay")
        await _set_meal_image_fields(upload_a, image_source="upload")
        await _set_meal_image_fields(pixabay_b, image_source="pixabay")

        resp = await client_a.post("/api/v1/meals/photos/clear-stock")
        assert resp.status_code == 200, resp.text
        assert resp.json()["cleared_count"] == 1

        body = (await client_a.get(f"/api/v1/meals/{pixabay_a}")).json()
        assert body["image_url"] is None
        assert body["image_source"] is None

        # upload untouched
        body = (await client_a.get(f"/api/v1/meals/{upload_a}")).json()
        assert body["image_source"] == "upload"
        assert body["image_url"] is not None

        # household B legacy rows untouched
        body = (await client_b.get(f"/api/v1/meals/{pixabay_b}")).json()
        assert body["image_source"] == "pixabay"
        assert body["image_url"] is not None


@pytest.mark.asyncio
async def test_bulk_refresh_photos_replaces_legacy_and_missing(
    client_factory,  # type: ignore[no-untyped-def]
) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "bulk-a@example.com", "House A")
        await _register(client_b, "bulk-b@example.com", "House B")
        legacy = await _create_meal(client_a)
        missing = await _create_meal(client_a)
        upload = await _create_meal(client_a)
        other_house = await _create_meal(client_b)

        await _set_meal_image_fields(legacy, image_source="pixabay")
        await _set_meal_image_fields(upload, image_source="upload")
        await _set_meal_image_fields(other_house, image_source="pixabay")

        resp = await client_a.post(
            "/api/v1/meals/photos/refresh", json={"scope": "missing_or_legacy"}
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["cleared_legacy_count"] == 1
        assert body["queued_count"] == 3  # legacy + missing + upload missing references

        # Background task completes within the request lifecycle (ASGI transport).
        legacy_body = (await client_a.get(f"/api/v1/meals/{legacy}")).json()
        assert legacy_body["image_source"] == "recipe_reference"
        assert legacy_body["image_attribution_url"] is not None

        missing_body = (await client_a.get(f"/api/v1/meals/{missing}")).json()
        assert missing_body["image_source"] == "recipe_reference"

        upload_body = (await client_a.get(f"/api/v1/meals/{upload}")).json()
        assert upload_body["image_source"] == "upload"
        assert upload_body["reference_recipes"]

        other_body = (await client_b.get(f"/api/v1/meals/{other_house}")).json()
        assert other_body["image_source"] == "pixabay"


@pytest.mark.asyncio
async def test_bulk_refresh_503_when_import_disabled(
    client: AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "allow_recipe_image_import", False)
    await _register(client, "bulk-disabled@example.com")
    resp = await client.post("/api/v1/meals/photos/refresh", json={})
    assert resp.status_code == 503


@pytest.mark.asyncio
async def test_delete_meal_cleans_up_storage(
    client: AsyncClient,
    storage_provider: StubStorageProvider,
) -> None:
    await _register(client, "img-delete@example.com")
    meal_id = await _create_meal(client)
    await _set_meal_image_fields(
        meal_id, image_source=None, with_key=False, source_url="https://blog.example.com/x"
    )
    resp = await client.post(f"/api/v1/meals/{meal_id}/refresh-image")
    assert resp.status_code == 200
    assert storage_provider.objects
    resp = await client.delete(f"/api/v1/meals/{meal_id}")
    assert resp.status_code == 204
    assert not storage_provider.objects, "delete_meal must clean up cached image keys"
