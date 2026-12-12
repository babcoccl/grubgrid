import asyncio
import uuid

from httpx import AsyncClient
from sqlalchemy import select

from app.adapters.llm.coordinator import (
    background_enrichment_slot,
    interactive_llm_priority,
    shutdown_llm_coordinator,
)
from app.adapters.llm.stub import StubLLMProvider
from app.adapters.recipes.base import RecipeFetchError, ScrapedRecipe
from app.adapters.recipes.stub import StubRecipeFetcher
from app.meals.enrichment import enrich_meal_task
from app.meals.models import Meal, MealComponent, MealIngredient
from app.meals.schemas import MealIngredientIn
from tests.conftest import TestSession, meal_enrichment_fixture


async def _register(client: AsyncClient, email: str, household: str = "Meal House") -> None:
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


async def test_create_casual_meal_auto_enriches_with_stub_llm(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "casual@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={"raw_input": "Tacos: plain beef for kids, seasoned for adults, frozen Spanish rice"},
    )
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]

    resp = await client.get(f"/api/v1/meals/{meal_id}")
    assert resp.status_code == 200
    body = resp.json()
    assert body["enrichment_status"] == "ready"
    assert body["title"] == "Tacos with Plain Beef Kid Fork"
    assert (
        body["kid_variation_notes"] == "Set aside plain browned beef before adding taco seasoning."
    )
    assert body["tags"]["proteins"] == ["beef"]
    assert body["ingredient_count"] == 2
    assert body["component_count"] == 3
    assert [c["role"] for c in body["components"]] == ["main", "side", "kid_fork"]
    assert body["components"][1]["prep_style"] == "store_bought"
    assert [i["display_name"] for i in body["ingredients"]] == [
        "Ground beef",
        "Frozen Spanish rice",
    ]
    assert body["safety"]["detected_top9"] == ["wheat"]
    enrichment_call = llm_provider.calls[-1]
    assert "numbered" in enrichment_call["system_prompt"]
    assert "USDA safe internal temperatures" in enrichment_call["system_prompt"]
    assert "165°F" in enrichment_call["user_prompt"]
    assert "160°F" in enrichment_call["user_prompt"]
    assert "145°F" in enrichment_call["user_prompt"]
    assert "cook durations" in enrichment_call["user_prompt"]
    async with TestSession() as session:
        stored = await session.get(Meal, uuid.UUID(meal_id))
        assert stored is not None
        assert stored.safety_checked_at is not None
        assert stored.safety_metadata["detected_top9"] == ["wheat"]
        assert "Frozen Spanish rice store-bought" in stored.safety_metadata["ambiguous_ingredients"]


async def test_create_recipe_url_meal_fetches_and_enriches(
    client: AsyncClient, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "url@example.com")
    url = "https://recipes.example.com/chicken-rice"
    recipe_fetcher.fixtures[url] = ScrapedRecipe(
        url=url,
        title="Chicken Rice",
        raw_ingredients=["1 lb chicken", "2 cups rice"],
        instructions="Bake.",
    )
    resp = await client.post("/api/v1/meals", json={"source_url": url})
    assert resp.status_code == 201, resp.text
    # The recipe page is scraped exactly once; any further fetches are linked
    # reference pages for photo thumbnails.
    assert recipe_fetcher.fetched_urls.count(url) == 1
    assert all(
        fetched == url or fetched.startswith("https://recipes.example.com/")
        for fetched in recipe_fetcher.fetched_urls
    )
    body = resp.json()
    assert body["source_type"] == "recipe_url"
    assert body["title"] == "Chicken Rice"  # provisional title before background enrichment

    detail = (await client.get(f"/api/v1/meals/{body['id']}")).json()
    assert detail["enrichment_status"] == "ready"
    assert detail["source_type"] == "recipe_url"


async def test_create_with_explicit_ingredients_is_ready_without_enrichment(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "explicit@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Egg sandwiches",
            "auto_enrich": False,
            "components": [{"role": "main", "name": "Egg sandwich", "prep_style": "from_scratch"}],
            "ingredients": [
                {"display_name": "Eggs", "quantity": 4, "unit": "count", "category": "dairy"},
                {"display_name": "Bread", "category": "bakery", "for_kid_variation": True},
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["enrichment_status"] == "ready"
    assert body["ingredients"][0]["canonical_name"] == "eggs"
    assert body["ingredients"][1]["for_kid_variation"] is True
    assert llm_provider.calls == []


async def test_enrichment_rejects_hard_blocked_allergen_introduced_by_llm(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "enrich-allergen@example.com")
    patch = await client.patch("/api/v1/households/current", json={"allergies": ["peanuts"]})
    assert patch.status_code == 200, patch.text
    fixture = meal_enrichment_fixture()
    fixture["ingredients"][0]["display_name"] = "Peanut butter"
    llm_provider.set_json_fixture("MealEnrichmentResult", fixture)

    resp = await client.post("/api/v1/meals", json={"raw_input": "Simple chicken rice"})

    assert resp.status_code == 201, resp.text
    detail = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert detail["enrichment_status"] == "failed"
    assert "hard-blocked allergen" in detail["enrichment_error"]
    assert detail["ingredient_count"] == 0


async def test_enrichment_rejects_allergen_substitution_not_present_in_source(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "enrich-allergen-substitution@example.com")
    patch = await client.patch("/api/v1/households/current", json={"allergies": ["milk"]})
    assert patch.status_code == 200, patch.text
    fixture = meal_enrichment_fixture()
    fixture["ingredients"][0]["display_name"] = "Whole milk"
    llm_provider.set_json_fixture("MealEnrichmentResult", fixture)

    resp = await client.post("/api/v1/meals", json={"raw_input": "Oat milk pasta"})

    assert resp.status_code == 201, resp.text
    detail = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert detail["enrichment_status"] == "failed"
    assert "hard-blocked allergen" in detail["enrichment_error"]
    assert detail["ingredient_count"] == 0


async def test_clipped_recipe_with_household_allergen_saves_with_warning(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "clip-allergen@example.com")
    patch = await client.patch("/api/v1/households/current", json={"allergies": ["peanuts"]})
    assert patch.status_code == 200, patch.text
    fixture = meal_enrichment_fixture()
    fixture["ingredients"][0]["display_name"] = "Peanut butter"
    llm_provider.set_json_fixture("MealEnrichmentResult", fixture)

    resp = await client.post(
        "/api/v1/meals/clip",
        json={
            "source_url": "https://recipes.example.com/peanut-noodles",
            "page_title": "Peanut noodles",
            "json_ld_recipe": {
                "@type": "Recipe",
                "name": "Peanut noodles",
                "recipeIngredient": ["2 tbsp peanut butter", "8 oz noodles"],
                "recipeInstructions": ["Cook noodles.", "Stir in peanut sauce."],
            },
        },
    )

    assert resp.status_code == 201, resp.text
    detail = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert detail["enrichment_status"] == "ready"
    assert detail["ingredient_count"] == 2
    assert detail["safety"]["status"] == "blocked_allergen"


async def test_bulk_seed_mixed_entries_enriches_all(client: AsyncClient) -> None:
    await _register(client, "bulk@example.com")
    resp = await client.post(
        "/api/v1/meals/bulk",
        json={
            "entries": [
                "Breakfast for dinner",
                "https://recipes.example.com/sheet-pan-chicken",
                "Pizza night",
            ]
        },
    )
    assert resp.status_code == 201, resp.text
    created = resp.json()["created"]
    assert len(created) == 3
    assert {item["source_type"] for item in created} == {"text_casual", "recipe_url"}

    resp = await client.get("/api/v1/meals")
    assert resp.status_code == 200
    assert len(resp.json()) == 3
    assert all(item["enrichment_status"] == "ready" for item in resp.json())


async def test_enrichment_failure_and_manual_retry(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "failure@example.com")
    llm_provider.error = RuntimeError("model unavailable")
    resp = await client.post("/api/v1/meals", json={"raw_input": "Tacos"})
    assert resp.status_code == 201
    meal_id = resp.json()["id"]
    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "failed"
    assert "model unavailable" in detail["enrichment_error"]

    llm_provider.error = None
    resp = await client.post(f"/api/v1/meals/{meal_id}/enrich")
    assert resp.status_code == 202, resp.text
    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "ready"
    assert detail["enrichment_error"] is None


async def test_blocked_recipe_url_falls_back_to_title_enrichment(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "fetch-fallback@example.com")
    source_url = "https://recipes.example.com/recipes/honey-garlic-salmon/"
    recipe_fetcher.error = RecipeFetchError("Recipe fetch failed with status 403", status_code=403)
    resp = await client.post("/api/v1/meals", json={"source_url": source_url})
    assert resp.status_code == 201
    detail = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert detail["enrichment_status"] == "ready"
    assert detail["source_url"] == source_url
    assert detail["enrichment_notice"] == "This site was blocked — generated meal based on title."
    assert "Honey Garlic Salmon" in llm_provider.calls[-1]["user_prompt"]


async def test_blocked_recipe_url_without_title_has_friendly_error(
    client: AsyncClient, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "fetch-no-title@example.com")
    recipe_fetcher.error = RecipeFetchError("Recipe fetch failed with status 403", status_code=403)
    resp = await client.post(
        "/api/v1/meals", json={"source_url": "https://recipes.example.com/recipes/12345/print"}
    )
    assert resp.status_code == 201
    detail = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert detail["enrichment_status"] == "failed"
    assert detail["enrichment_error"] == (
        "This recipe site blocked automatic import. Use Enrich from Title or "
        "Paste Recipe Text to finish this meal."
    )


async def test_enrichment_normalizes_flags_steps_and_to_taste_units(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await _register(client, "normalize-enrich@example.com")
    fixture = meal_enrichment_fixture()
    fixture["allergen_flags"] = ["Gluten", "DAIRY", "gluten"]
    fixture["components"][0]["instructions"] = "1. Preheat oven. 2. Toss potatoes. 3. Bake 25 min."
    fixture["ingredients"].append(
        {
            "display_name": "Olive oil",
            "quantity": None,
            "unit": None,
            "category": "pantry",
            "is_optional": False,
            "for_kid_variation": False,
        }
    )
    llm_provider.set_json_fixture("MealEnrichmentResult", fixture)
    resp = await client.post("/api/v1/meals", json={"raw_input": "Tacos"})
    assert resp.status_code == 201
    detail = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert detail["allergen_flags"] == ["gluten", "dairy"]
    main = next(component for component in detail["components"] if component["role"] == "main")
    assert main["instructions"] == "1. Preheat oven.\n2. Toss potatoes.\n3. Bake 25 min."
    oil = next(
        ingredient
        for ingredient in detail["ingredients"]
        if ingredient["display_name"] == "Olive oil"
    )
    assert oil["unit"] == "to taste"


async def test_ai_discovered_meal_enriches_from_saved_brief_when_refetch_fails(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "ai-refetch-failure@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={"title": "Chicken bowls", "raw_input": "Chicken rice bowls", "auto_enrich": False},
    )
    assert resp.status_code == 201, resp.text
    meal_id = uuid.UUID(resp.json()["id"])
    async with TestSession() as session:
        meal = await session.get(Meal, meal_id)
        assert meal is not None
        meal.source_type = "ai_discovered"
        meal.source_url = "https://recipes.example.com/blocked"
        meal.enrichment_status = "pending"
        await session.commit()
        household_id = meal.household_id
    recipe_fetcher.error = RuntimeError("blocked recipe host")

    await enrich_meal_task(meal_id, household_id, TestSession, llm_provider, recipe_fetcher)

    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "ready"
    assert detail["ingredient_count"] == 2


async def test_enrich_with_pasted_text_and_title_only_skip_url_fetch(
    client: AsyncClient, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "fallbacks@example.com")
    source_url = "https://recipes.example.com/blocked"
    resp = await client.post(
        "/api/v1/meals",
        json={"title": "Blocked chicken", "source_url": source_url, "auto_enrich": False},
    )
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]

    resp = await client.post(
        f"/api/v1/meals/{meal_id}/enrich",
        json={"pasted_text": "Chicken tacos\n1 lb chicken\n8 tortillas\nBake and serve."},
    )
    assert resp.status_code == 202, resp.text
    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "ready"
    assert detail["source_url"] == source_url
    assert detail["raw_input"] == "Chicken tacos\n1 lb chicken\n8 tortillas\nBake and serve."
    # The meal's own source page is never fetched for pasted-text enrichment;
    # linked reference pages may still be fetched for photo thumbnails.
    assert source_url not in recipe_fetcher.fetched_urls

    resp = await client.post(
        "/api/v1/meals", json={"title": "Cheese burgers", "auto_enrich": False}
    )
    assert resp.status_code == 201, resp.text
    title_meal_id = resp.json()["id"]
    resp = await client.post(f"/api/v1/meals/{title_meal_id}/enrich", json={"title_only": True})
    assert resp.status_code == 202, resp.text
    detail = (await client.get(f"/api/v1/meals/{title_meal_id}")).json()
    assert detail["enrichment_status"] == "ready"
    # Title-only enrichment never fetches a recipe page for the meal itself;
    # only linked reference pages may be fetched for photo thumbnails.
    assert all(
        url.startswith("https://recipes.example.com/") for url in recipe_fetcher.fetched_urls
    )


async def test_adding_source_url_after_title_only_enrichment_allows_fetch(
    client: AsyncClient, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "title-then-url@example.com")
    resp = await client.post("/api/v1/meals", json={"title": "Chicken rice", "auto_enrich": False})
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]

    resp = await client.post(f"/api/v1/meals/{meal_id}/enrich", json={"title_only": True})
    assert resp.status_code == 202, resp.text
    source_url = "https://recipes.example.com/chicken-rice"
    assert source_url not in recipe_fetcher.fetched_urls

    resp = await client.patch(f"/api/v1/meals/{meal_id}", json={"source_url": source_url})
    assert resp.status_code == 200, resp.text
    resp = await client.post(f"/api/v1/meals/{meal_id}/enrich")
    assert resp.status_code == 202, resp.text

    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "ready"
    assert source_url in recipe_fetcher.fetched_urls


async def test_long_pasted_recipe_can_be_resaved_during_edit(client: AsyncClient) -> None:
    await _register(client, "long-paste@example.com")
    long_recipe = "Chicken tacos\n" + "1 lb chicken\n" * 400
    resp = await client.post("/api/v1/meals", json={"title": "Long chicken", "auto_enrich": False})
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]

    resp = await client.post(f"/api/v1/meals/{meal_id}/enrich", json={"pasted_text": long_recipe})
    assert resp.status_code == 202, resp.text

    resp = await client.patch(
        f"/api/v1/meals/{meal_id}",
        json={"title": "Long chicken tacos", "raw_input": long_recipe},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["title"] == "Long chicken tacos"


async def test_retry_failed_meals_requeues_only_current_household(
    client_factory, llm_provider: StubLLMProvider
) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "retry-a@example.com", "House A")
        await _register(client_b, "retry-b@example.com", "House B")
        llm_provider.error = RuntimeError("model unavailable")
        resp_a = await client_a.post("/api/v1/meals", json={"raw_input": "Tacos"})
        resp_b = await client_b.post("/api/v1/meals", json={"raw_input": "Pasta"})
        assert resp_a.status_code == 201
        assert resp_b.status_code == 201
        meal_a = resp_a.json()["id"]
        meal_b = resp_b.json()["id"]
        llm_provider.error = None

        resp = await client_a.post("/api/v1/meals/retry-failed")
        assert resp.status_code == 202, resp.text
        assert resp.json()["queued_count"] == 1
        assert resp.json()["meal_ids"] == [meal_a]

        detail_a = (await client_a.get(f"/api/v1/meals/{meal_a}")).json()
        detail_b = (await client_b.get(f"/api/v1/meals/{meal_b}")).json()
        assert detail_a["enrichment_status"] == "ready"
        assert detail_b["enrichment_status"] == "failed"


async def test_retry_failed_preserves_pasted_text_fallback(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "retry-fallback@example.com")
    recipe_fetcher.error = RuntimeError("blocked recipe host")
    llm_provider.error = RuntimeError("model unavailable")
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Blocked chicken",
            "source_url": "https://recipes.example.com/blocked",
            "auto_enrich": False,
        },
    )
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]
    resp = await client.post(
        f"/api/v1/meals/{meal_id}/enrich",
        json={"pasted_text": "Chicken tacos\n1 lb chicken\n8 tortillas"},
    )
    assert resp.status_code == 202, resp.text
    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "failed"
    assert "model unavailable" in detail["enrichment_error"]

    llm_provider.error = None
    resp = await client.post("/api/v1/meals/retry-failed")
    assert resp.status_code == 202, resp.text
    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "ready"
    # Only linked reference pages may be fetched (for photo thumbnails).
    assert all(
        url.startswith("https://recipes.example.com/") for url in recipe_fetcher.fetched_urls
    )


async def test_patch_updates_scalars_and_replaces_children(client: AsyncClient) -> None:
    await _register(client, "patch@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Simple pasta",
            "auto_enrich": False,
            "prep_minutes": 5,
            "components": [{"role": "main", "name": "Pasta"}],
            "ingredients": [{"display_name": "Pasta", "category": "pantry"}],
        },
    )
    meal_id = resp.json()["id"]

    resp = await client.patch(
        f"/api/v1/meals/{meal_id}",
        json={
            "title": "Pasta night",
            "prep_minutes": None,
            "kid_variation_notes": "Butter noodles for kids.",
            "components": [
                {"role": "main", "name": "Pasta"},
                {"role": "kid_fork", "name": "Butter noodles", "prep_style": "semi_prepared"},
            ],
            "ingredients": [
                {"display_name": "Spaghetti", "category": "pantry"},
                {"display_name": "Parmesan", "category": "dairy", "is_optional": True},
            ],
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["title"] == "Pasta night"
    assert body["prep_minutes"] is None
    assert body["kid_variation_notes"] == "Butter noodles for kids."
    assert [c["name"] for c in body["components"]] == ["Pasta", "Butter noodles"]
    assert [i["display_name"] for i in body["ingredients"]] == ["Spaghetti", "Parmesan"]
    assert body["ingredients"][0]["canonical_name"] == "spaghetti"


async def test_meal_filters_and_delete_cascade(client: AsyncClient) -> None:
    await _register(client, "filters@example.com")
    enriched = await client.post("/api/v1/meals", json={"raw_input": "tacos kid friendly"})
    enriched_id = enriched.json()["id"]
    plain = await client.post("/api/v1/meals", json={"title": "Plain soup", "auto_enrich": False})
    plain_id = plain.json()["id"]
    await client.patch(f"/api/v1/meals/{plain_id}", json={"status": "archived"})

    resp = await client.get("/api/v1/meals?q=taco")
    assert [m["id"] for m in resp.json()] == [enriched_id]
    resp = await client.get("/api/v1/meals?status=archived")
    assert [m["id"] for m in resp.json()] == [plain_id]
    resp = await client.get("/api/v1/meals?source_type=text_casual")
    assert {m["id"] for m in resp.json()} == {enriched_id}
    resp = await client.get("/api/v1/meals?has_kid_fork=true")
    assert [m["id"] for m in resp.json()] == [enriched_id]
    resp = await client.get("/api/v1/meals?tag=beef")
    assert [m["id"] for m in resp.json()] == [enriched_id]
    resp = await client.get("/api/v1/meals?tag=missing")
    assert resp.json() == []

    resp = await client.delete(f"/api/v1/meals/{enriched_id}")
    assert resp.status_code == 204
    assert (await client.get(f"/api/v1/meals/{enriched_id}")).status_code == 404
    async with TestSession() as session:
        meal_uuid = uuid.UUID(enriched_id)
        assert (
            await session.scalars(select(MealComponent).where(MealComponent.meal_id == meal_uuid))
        ).all() == []
        assert (
            await session.scalars(select(MealIngredient).where(MealIngredient.meal_id == meal_uuid))
        ).all() == []


async def test_meal_create_validation(client: AsyncClient) -> None:
    await _register(client, "validation@example.com")
    resp = await client.post("/api/v1/meals", json={"auto_enrich": False})
    assert resp.status_code == 422
    resp = await client.post("/api/v1/meals", json={"source_url": "javascript:alert(1)"})
    assert resp.status_code == 422
    resp = await client.post("/api/v1/meals/bulk", json={"entries": ["valid", ""]})
    assert resp.status_code == 422
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Fractional precision",
            "auto_enrich": False,
            "ingredients": [{"display_name": "Flour", "quantity": 0.125}],
        },
    )
    assert resp.status_code == 422
    quantity_schema = MealIngredientIn.model_json_schema()["properties"]["quantity"]
    number_schema = next(item for item in quantity_schema["anyOf"] if item.get("type") == "number")
    assert number_schema["multipleOf"] == 0.01
    assert number_schema["maximum"] == 99999999.99


async def test_url_validation_and_bulk_detection_handle_case_and_malformed_hosts(
    client: AsyncClient,
) -> None:
    await _register(client, "url-validation@example.com")
    resp = await client.post(
        "/api/v1/meals", json={"source_url": "HTTPS://recipes.example.com/chicken-rice"}
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["source_type"] == "recipe_url"

    resp = await client.post("/api/v1/meals", json={"source_url": "http://[unmatched/path"})
    assert resp.status_code == 422

    resp = await client.post(
        "/api/v1/meals/bulk", json={"entries": ["HTTPS://recipes.example.com/bulk-recipe"]}
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["created"][0]["source_type"] == "recipe_url"


async def test_meal_search_treats_sql_wildcards_as_literals(client: AsyncClient) -> None:
    await _register(client, "search-literal@example.com")
    percent = await client.post(
        "/api/v1/meals", json={"title": "2% milk pasta", "auto_enrich": False}
    )
    await client.post("/api/v1/meals", json={"title": "2 cups milk pasta", "auto_enrich": False})

    resp = await client.get("/api/v1/meals", params={"q": "2% milk"})
    assert resp.status_code == 200
    assert [meal["id"] for meal in resp.json()] == [percent.json()["id"]]


async def test_enrichment_does_not_overwrite_intervening_edit(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "race@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={"title": "Original", "raw_input": "Tacos", "auto_enrich": False},
    )
    assert resp.status_code == 201
    meal_id = uuid.UUID(resp.json()["id"])
    async with TestSession() as session:
        meal = await session.get(Meal, meal_id)
        assert meal is not None
        meal.enrichment_status = "pending"
        await session.commit()
        household_id = meal.household_id

    started = asyncio.Event()
    release = asyncio.Event()
    original_complete_json = llm_provider.complete_json

    async def blocking_complete_json(**kwargs):
        started.set()
        await release.wait()
        return await original_complete_json(**kwargs)

    llm_provider.complete_json = blocking_complete_json
    task = asyncio.create_task(
        enrich_meal_task(meal_id, household_id, TestSession, llm_provider, recipe_fetcher)
    )
    await asyncio.wait_for(started.wait(), timeout=1)
    patch = await client.patch(f"/api/v1/meals/{meal_id}", json={"title": "Edited by user"})
    assert patch.status_code == 200
    release.set()
    await task

    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["title"] == "Edited by user"
    assert detail["enrichment_status"] == "failed"
    assert detail["enrichment_error"] == "Meal was edited during enrichment; retry AI enrich."


async def test_feedback_during_enrichment_does_not_discard_completed_recipe(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "feedback-race@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={"title": "Original", "raw_input": "Tacos", "auto_enrich": False},
    )
    assert resp.status_code == 201
    meal_id = uuid.UUID(resp.json()["id"])
    async with TestSession() as session:
        meal = await session.get(Meal, meal_id)
        assert meal is not None
        meal.enrichment_status = "pending"
        await session.commit()
        household_id = meal.household_id

    started = asyncio.Event()
    release = asyncio.Event()
    original_complete_json = llm_provider.complete_json

    async def blocking_complete_json(**kwargs):
        started.set()
        await release.wait()
        return await original_complete_json(**kwargs)

    llm_provider.complete_json = blocking_complete_json
    task = asyncio.create_task(
        enrich_meal_task(meal_id, household_id, TestSession, llm_provider, recipe_fetcher)
    )
    await asyncio.wait_for(started.wait(), timeout=1)
    feedback = await client.post(
        f"/api/v1/meals/{meal_id}/feedback", json={"rating": "loved", "notes": None}
    )
    assert feedback.status_code == 201, feedback.text
    release.set()
    await task

    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "ready"
    assert detail["ingredient_count"] == 2
    assert detail["avg_rating"] == 5.0


async def test_duplicate_enrichment_tasks_are_deduplicated(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "duplicate-enrich@example.com")
    resp = await client.post(
        "/api/v1/meals", json={"title": "Original", "raw_input": "Tacos", "auto_enrich": False}
    )
    meal_id = uuid.UUID(resp.json()["id"])
    async with TestSession() as session:
        meal = await session.get(Meal, meal_id)
        assert meal is not None
        meal.enrichment_status = "pending"
        await session.commit()
        household_id = meal.household_id

    started_count = 0
    first_started = asyncio.Event()
    release = asyncio.Event()
    original_complete_json = llm_provider.complete_json

    async def blocking_complete_json(**kwargs):
        nonlocal started_count
        started_count += 1
        first_started.set()
        await release.wait()
        return await original_complete_json(**kwargs)

    llm_provider.complete_json = blocking_complete_json
    first = asyncio.create_task(
        enrich_meal_task(meal_id, household_id, TestSession, llm_provider, recipe_fetcher)
    )
    await asyncio.wait_for(first_started.wait(), timeout=1)
    second = asyncio.create_task(
        enrich_meal_task(meal_id, household_id, TestSession, llm_provider, recipe_fetcher)
    )
    release.set()
    await asyncio.gather(first, second)

    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "ready"
    assert detail["enrichment_error"] is None
    assert started_count == 1


async def test_interactive_priority_holds_background_enrichment(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "priority-enrich@example.com")
    resp = await client.post(
        "/api/v1/meals", json={"title": "Priority meal", "raw_input": "Tacos", "auto_enrich": False}
    )
    meal_id = uuid.UUID(resp.json()["id"])
    async with TestSession() as session:
        meal = await session.get(Meal, meal_id)
        assert meal is not None
        meal.enrichment_status = "pending"
        await session.commit()
        household_id = meal.household_id

    llm_provider.calls.clear()
    async with interactive_llm_priority(household_id):
        task = asyncio.create_task(
            enrich_meal_task(meal_id, household_id, TestSession, llm_provider, recipe_fetcher)
        )
        await asyncio.sleep(0)
        assert llm_provider.calls == []
    await task
    assert len(llm_provider.calls) == 1


async def test_interactive_priority_cancels_queued_background_slot() -> None:
    household_id = uuid.uuid4()
    first_started = asyncio.Event()
    release = asyncio.Event()
    second_outcomes: list[bool] = []

    async def first() -> None:
        async with background_enrichment_slot(household_id, uuid.uuid4()) as should_run:
            if should_run:
                first_started.set()
                await release.wait()

    async def second() -> None:
        async with background_enrichment_slot(household_id, uuid.uuid4()) as should_run:
            second_outcomes.append(should_run)

    first_task = asyncio.create_task(first())
    await asyncio.wait_for(first_started.wait(), timeout=1)
    second_task = asyncio.create_task(second())
    await asyncio.sleep(0)
    async with interactive_llm_priority(household_id):
        pass
    release.set()
    await asyncio.gather(first_task, second_task)

    assert second_outcomes == [False]


async def test_cancelled_linked_enrichment_requeues_after_interactive_priority(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "cancel-requeue-enrich@example.com")
    resp = await client.post(
        "/api/v1/meals", json={"title": "Still planned", "raw_input": "Tacos", "auto_enrich": False}
    )
    meal_id = uuid.UUID(resp.json()["id"])
    async with TestSession() as session:
        meal = await session.get(Meal, meal_id)
        assert meal is not None
        meal.enrichment_status = "pending"
        await session.commit()
        household_id = meal.household_id

    first_started = asyncio.Event()
    release_first = asyncio.Event()

    async def occupy_background_slot() -> None:
        async with background_enrichment_slot(household_id, uuid.uuid4()) as decision:
            if decision:
                first_started.set()
                await release_first.wait()

    first_task = asyncio.create_task(occupy_background_slot())
    await asyncio.wait_for(first_started.wait(), timeout=1)
    llm_provider.calls.clear()
    enrichment_task = asyncio.create_task(
        enrich_meal_task(meal_id, household_id, TestSession, llm_provider, recipe_fetcher)
    )
    await asyncio.sleep(0.05)
    async with interactive_llm_priority(household_id):
        pass
    release_first.set()
    await asyncio.gather(first_task, enrichment_task)

    assert len(llm_provider.calls) == 1
    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "ready"


async def test_coordinator_shutdown_cancels_queued_enrichment(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "shutdown-enrich@example.com")
    resp = await client.post(
        "/api/v1/meals", json={"title": "Shutdown meal", "raw_input": "Tacos", "auto_enrich": False}
    )
    meal_id = uuid.UUID(resp.json()["id"])
    async with TestSession() as session:
        meal = await session.get(Meal, meal_id)
        assert meal is not None
        meal.enrichment_status = "pending"
        await session.commit()
        household_id = meal.household_id

    llm_provider.calls.clear()
    async with interactive_llm_priority(household_id):
        task = asyncio.create_task(
            enrich_meal_task(meal_id, household_id, TestSession, llm_provider, recipe_fetcher)
        )
        await asyncio.sleep(0)
        await shutdown_llm_coordinator()
        assert task.done()
    assert llm_provider.calls == []


async def test_orphaned_candidate_enrichment_skips_llm(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "orphan-enrich@example.com")
    resp = await client.post(
        "/api/v1/meals", json={"title": "Orphan candidate", "auto_enrich": False}
    )
    meal_id = uuid.UUID(resp.json()["id"])
    async with TestSession() as session:
        meal = await session.get(Meal, meal_id)
        assert meal is not None
        meal.status = "candidate"
        meal.enrichment_status = "pending"
        await session.commit()
        household_id = meal.household_id

    llm_provider.calls.clear()
    await enrich_meal_task(meal_id, household_id, TestSession, llm_provider, recipe_fetcher)

    assert llm_provider.calls == []
    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "pending"


async def test_enrichment_initial_read_error_is_contained_and_marked_failed(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "flaky-db@example.com")
    resp = await client.post(
        "/api/v1/meals", json={"title": "Original", "raw_input": "Tacos", "auto_enrich": False}
    )
    meal_id = uuid.UUID(resp.json()["id"])
    async with TestSession() as session:
        meal = await session.get(Meal, meal_id)
        assert meal is not None
        meal.enrichment_status = "pending"
        await session.commit()
        household_id = meal.household_id

    calls = 0

    def flaky_session_factory():
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError("temporary database read failure")
        return TestSession()

    await enrich_meal_task(
        meal_id, household_id, flaky_session_factory, llm_provider, recipe_fetcher
    )

    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["enrichment_status"] == "failed"
    assert "temporary database read failure" in detail["enrichment_error"]


async def test_patch_refreshes_stored_safety_metadata(client: AsyncClient) -> None:
    await _register(client, "patch-safety@example.com")
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Chicken dinner",
            "auto_enrich": False,
            "ingredients": [{"display_name": "Chicken", "category": "meat"}],
        },
    )
    assert resp.status_code == 201, resp.text
    meal_id = resp.json()["id"]
    assert resp.json()["safety"]["detected_top9"] == []

    resp = await client.patch(
        f"/api/v1/meals/{meal_id}",
        json={
            "ingredients": [
                {"display_name": "Chicken", "category": "meat"},
                {"display_name": "Caesar dressing", "category": "pantry"},
            ]
        },
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["safety"]["detected_top9"] == ["fish"]
    async with TestSession() as session:
        stored = await session.get(Meal, uuid.UUID(meal_id))
        assert stored is not None
        assert stored.safety_checked_at is not None
        assert stored.safety_metadata["detected_top9"] == ["fish"]


async def test_meal_multi_tenant_isolation(client_factory) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        await _register(client_a, "meal-a@example.com", "House A")
        await _register(client_b, "meal-b@example.com", "House B")
        store_a = (
            await client_a.post(
                "/api/v1/households/stores", json={"name": "Hannaford", "chain_slug": "hannaford"}
            )
        ).json()
        resp = await client_a.post(
            "/api/v1/meals",
            json={"title": "House A tacos", "auto_enrich": False},
        )
        meal_a = resp.json()

        assert (await client_b.get("/api/v1/meals")).json() == []
        assert (await client_b.get(f"/api/v1/meals/{meal_a['id']}")).status_code == 404
        assert (
            await client_b.patch(f"/api/v1/meals/{meal_a['id']}", json={"title": "Hacked"})
        ).status_code == 404
        assert (await client_b.post(f"/api/v1/meals/{meal_a['id']}/enrich")).status_code == 404
        assert (await client_b.delete(f"/api/v1/meals/{meal_a['id']}")).status_code == 404

        resp = await client_b.post(
            "/api/v1/meals",
            json={
                "title": "Evil",
                "auto_enrich": False,
                "ingredients": [{"display_name": "Beef", "default_store_id": store_a["id"]}],
            },
        )
        assert resp.status_code == 400

        own = await client_b.post("/api/v1/meals", json={"title": "Own", "auto_enrich": False})
        resp = await client_b.patch(
            f"/api/v1/meals/{own.json()['id']}",
            json={"ingredients": [{"display_name": "Beef", "default_store_id": store_a["id"]}]},
        )
        assert resp.status_code == 400


async def test_household_allergy_updates_reflect_live_on_meals_and_current_plan(
    client_factory,
) -> None:
    async with client_factory() as client_a, client_factory() as client_b:
        for client, email, household in (
            (client_a, "safety-a@example.com", "Safety A"),
            (client_b, "safety-b@example.com", "Safety B"),
        ):
            await _register(client, email, household)
            resp = await client.patch(
                "/api/v1/households/current",
                json={"allergies": [], "confirm_allergies": True, "default_dinners_per_week": 1},
            )
            assert resp.status_code == 200, resp.text

        async def add_caesar(client: AsyncClient) -> dict:
            resp = await client.post(
                "/api/v1/meals",
                json={
                    "title": "Caesar chicken",
                    "auto_enrich": False,
                    "components": [{"role": "main", "name": "Caesar chicken"}],
                    "ingredients": [
                        {"display_name": "Chicken", "category": "meat"},
                        {"display_name": "Caesar dressing", "category": "pantry"},
                    ],
                },
            )
            assert resp.status_code == 201, resp.text
            return resp.json()

        meal_a = await add_caesar(client_a)
        meal_b = await add_caesar(client_b)
        assert meal_a["safety"]["status"] == "safe"
        assert meal_a["safety"]["detected_top9"] == ["fish"]

        plan_resp = await client_a.post(
            "/api/v1/meal-plans/generate",
            json={"dinners_count": 1, "days": [1], "new_meal_ratio": 0.0},
        )
        assert plan_resp.status_code == 201, plan_resp.text
        plan = plan_resp.json()
        slot = next(item for item in plan["slots"] if item["day_of_week"] == 1)
        resp = await client_a.patch(
            f"/api/v1/meal-plans/{plan['id']}/slots/{slot['id']}",
            json={"meal_id": meal_a["id"]},
        )
        assert resp.status_code == 200, resp.text

        resp = await client_a.patch("/api/v1/households/current", json={"allergies": ["fish"]})
        assert resp.status_code == 200, resp.text

        meals_a = (await client_a.get("/api/v1/meals")).json()
        meals_b = (await client_b.get("/api/v1/meals")).json()
        safety_a = next(item for item in meals_a if item["id"] == meal_a["id"])["safety"]
        safety_b = next(item for item in meals_b if item["id"] == meal_b["id"])["safety"]
        assert safety_a["status"] == "blocked_allergen"
        assert safety_a["hits"][0]["ingredient"] == "Caesar dressing"
        assert safety_b["status"] == "safe"

        current = (await client_a.get("/api/v1/meal-plans/current")).json()["plan"]
        planned = next(item for item in current["slots"] if item["meal_id"] == meal_a["id"])
        assert planned["safety"]["status"] == "blocked_allergen"
        assert planned["safety"]["hits"][0]["reason"].startswith("caesar dressing")

        async with TestSession() as session:
            stored = await session.get(Meal, uuid.UUID(meal_a["id"]))
            assert stored is not None
            assert stored.safety_checked_at is not None
            assert "fish" in stored.safety_metadata["detected_top9"]


def test_clip_request_still_accepts_recipe_urls_up_to_1000_chars() -> None:
    from app.meals.schemas import MealClipRequest

    source_url = "https://recipes.example.com/" + "a" * 600
    request = MealClipRequest(source_url=source_url, page_title="Long recipe")
    assert request.source_url == source_url
