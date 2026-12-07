import uuid

from httpx import AsyncClient
from sqlalchemy import select

from app.adapters.llm.stub import StubLLMProvider
from app.adapters.recipes.base import ScrapedRecipe
from app.adapters.recipes.stub import StubRecipeFetcher
from app.meals.models import MealComponent, MealIngredient
from tests.conftest import TestSession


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


async def test_create_casual_meal_auto_enriches_with_stub_llm(client: AsyncClient) -> None:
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
    assert recipe_fetcher.fetched_urls == [url]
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


async def test_recipe_fetch_failure_marks_meal_failed(
    client: AsyncClient, recipe_fetcher: StubRecipeFetcher
) -> None:
    await _register(client, "fetch-failure@example.com")
    recipe_fetcher.error = RuntimeError("blocked recipe host")
    resp = await client.post(
        "/api/v1/meals", json={"source_url": "https://recipes.example.com/private"}
    )
    assert resp.status_code == 201
    detail = (await client.get(f"/api/v1/meals/{resp.json()['id']}")).json()
    assert detail["enrichment_status"] == "failed"
    assert "blocked recipe host" in detail["enrichment_error"]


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
