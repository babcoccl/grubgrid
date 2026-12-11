import uuid

import pytest
from httpx import AsyncClient

from app.adapters.llm.stub import StubLLMProvider
from app.adapters.recipes.base import ScrapedRecipe
from app.adapters.recipes.stub import StubRecipeFetcher
from app.adapters.search.base import SearchResult
from app.adapters.search.stub import StubSearchProvider
from app.adapters.storage.stub import StubStorageProvider
from app.meals.models import Meal
from app.meals.references import find_reference_recipes
from tests.conftest import TestSession


async def _register(client: AsyncClient, email: str, *, dinners: int = 1) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "long-enough-password",
            "display_name": email.split("@")[0],
            "household_name": "Harden4 House",
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.patch(
        "/api/v1/households/current",
        json={"default_dinners_per_week": dinners, "confirm_allergies": True},
    )
    assert resp.status_code == 200, resp.text


async def _add_meal(client: AsyncClient, title: str) -> dict:
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": title,
            "auto_enrich": False,
            "prep_minutes": 10,
            "cook_minutes": 20,
            "ingredients": [{"display_name": "Chicken", "category": "meat"}],
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _week_slot(day: int, meal_id: str) -> dict:
    return {
        "day_of_week": day,
        "existing_meal_id": meal_id,
        "new_meal": None,
        "custom_kid_notes": None,
        "custom_pre_prep_notes": None,
        "reasoning_badge": "Family favorite",
        "matched_deal_ids": [],
    }


def _reference_fixtures(
    search_provider: StubSearchProvider, recipe_fetcher: StubRecipeFetcher, *, image: bool = True
) -> None:
    url = "https://recipes.example.com/similar-roast-chicken"
    search_provider._results = [
        SearchResult(
            title="Similar Roast Chicken",
            url=url,
            snippet="A similar family chicken dinner.",
        )
    ]
    recipe_fetcher.fixtures[url] = ScrapedRecipe(
        url=url,
        title="Similar Roast Chicken",
        raw_ingredients=["1 whole chicken", "1 tsp salt"],
        instructions="Roast and serve.",
        image_url="https://cdn.example.com/similar.jpg" if image else None,
    )


@pytest.mark.asyncio
async def test_reference_search_retries_once_after_timeout() -> None:
    class FlakySearchProvider:
        def __init__(self) -> None:
            self.calls = 0

        async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]:
            self.calls += 1
            if self.calls == 1:
                raise TimeoutError("transient timeout")
            return [
                SearchResult(
                    title="Roast Chicken Recipe",
                    url="https://recipes.example.com/roast-chicken",
                    snippet="A family roast chicken dinner.",
                )
            ]

    provider = FlakySearchProvider()
    references = await find_reference_recipes(provider, title="Roast chicken")  # type: ignore[arg-type]

    assert provider.calls == 2
    assert references[0]["url"] == "https://recipes.example.com/roast-chicken"


@pytest.mark.asyncio
async def test_find_references_auto_fetches_linked_photo(
    client: AsyncClient,
    search_provider: StubSearchProvider,
    recipe_fetcher: StubRecipeFetcher,
) -> None:
    await _register(client, "find-refs-photo@example.com")
    meal = await _add_meal(client, "Roast Chicken")
    _reference_fixtures(search_provider, recipe_fetcher)

    resp = await client.post(f"/api/v1/meals/{meal['id']}/find-references")

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["reference_recipes"]
    assert body["image_source"] == "recipe_reference"
    assert body["image_attribution_url"] == "https://recipes.example.com/similar-roast-chicken"


@pytest.mark.asyncio
async def test_find_references_preserves_links_when_photo_cache_write_fails(
    client: AsyncClient,
    search_provider: StubSearchProvider,
    recipe_fetcher: StubRecipeFetcher,
    storage_provider: StubStorageProvider,
) -> None:
    await _register(client, "find-refs-storage-error@example.com")
    meal = await _add_meal(client, "Roast Chicken")
    _reference_fixtures(search_provider, recipe_fetcher)

    async def fail_put_bytes(key: str, data: bytes, content_type: str) -> str:
        raise OSError("storage unavailable")

    storage_provider.put_bytes = fail_put_bytes  # type: ignore[method-assign]

    resp = await client.post(f"/api/v1/meals/{meal['id']}/find-references")

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["reference_recipes"]
    assert body["image_source"] is None


@pytest.mark.asyncio
async def test_find_references_does_not_replace_concurrent_upload(
    client: AsyncClient,
    search_provider: StubSearchProvider,
    recipe_fetcher: StubRecipeFetcher,
) -> None:
    await _register(client, "find-refs-upload-race@example.com")
    meal = await _add_meal(client, "Roast Chicken")
    _reference_fixtures(search_provider, recipe_fetcher)
    original_fetch = recipe_fetcher.fetch

    async def upload_during_fetch(url: str) -> ScrapedRecipe:
        async with TestSession() as session:
            db_meal = await session.get(Meal, uuid.UUID(meal["id"]))
            assert db_meal is not None
            db_meal.image_storage_key = "uploads/roast-chicken.jpg"
            db_meal.image_source = "upload"
            db_meal.image_content_type = "image/jpeg"
            await session.commit()
        return await original_fetch(url)

    recipe_fetcher.fetch = upload_during_fetch  # type: ignore[method-assign]

    resp = await client.post(f"/api/v1/meals/{meal['id']}/find-references")

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["reference_recipes"]
    assert body["image_source"] == "upload"
    async with TestSession() as session:
        db_meal = await session.get(Meal, uuid.UUID(meal["id"]))
        assert db_meal is not None
        assert db_meal.image_storage_key == "uploads/roast-chicken.jpg"


@pytest.mark.asyncio
async def test_refresh_image_404_preserves_discovered_references(
    client: AsyncClient,
    search_provider: StubSearchProvider,
    recipe_fetcher: StubRecipeFetcher,
) -> None:
    await _register(client, "refresh-404-refs@example.com")
    meal = await _add_meal(client, "Roast Chicken")
    _reference_fixtures(search_provider, recipe_fetcher, image=False)

    resp = await client.post(f"/api/v1/meals/{meal['id']}/refresh-image")

    assert resp.status_code == 404, resp.text
    body = (await client.get(f"/api/v1/meals/{meal['id']}")).json()
    assert body["reference_recipes"]
    assert body["image_source"] is None


@pytest.mark.asyncio
async def test_generate_and_reroll_backfill_placed_active_favorites(
    client: AsyncClient,
    llm_provider: StubLLMProvider,
    search_provider: StubSearchProvider,
    recipe_fetcher: StubRecipeFetcher,
) -> None:
    await _register(client, "planner-backfill@example.com")
    first = await _add_meal(client, "First Favorite Chicken")
    second = await _add_meal(client, "Second Favorite Chicken")
    _reference_fixtures(search_provider, recipe_fetcher)
    llm_provider.set_json_fixture("SlimPlannedWeekDraft", {"slots": [_week_slot(1, first["id"])]})

    created = await client.post(
        "/api/v1/meal-plans/generate", json={"dinners_count": 1, "new_meal_ratio": 0.0}
    )
    assert created.status_code == 201, created.text
    first_body = (await client.get(f"/api/v1/meals/{first['id']}")).json()
    assert first_body["reference_recipes"]
    assert first_body["image_source"] == "recipe_reference"

    slot = next(slot for slot in created.json()["slots"] if slot["day_of_week"] == 1)
    llm_provider.set_json_fixture(
        "SlimSingleSlotProposal",
        {
            "existing_meal_id": second["id"],
            "new_meal": None,
            "custom_kid_notes": None,
            "custom_pre_prep_notes": None,
            "reasoning_badge": "Family favorite",
            "matched_deal_ids": [],
        },
    )
    rerolled = await client.post(
        f"/api/v1/meal-plans/{created.json()['id']}/slots/{slot['id']}/reroll",
        json={"mode": "favorite"},
    )

    assert rerolled.status_code == 200, rerolled.text
    second_body = (await client.get(f"/api/v1/meals/{second['id']}")).json()
    assert second_body["reference_recipes"]
    assert second_body["image_source"] == "recipe_reference"
