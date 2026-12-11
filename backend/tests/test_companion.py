import uuid
from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from sqlalchemy import delete, select, update

from app.households.models import CompanionToken, HouseholdMember, User
from app.meals.models import Meal
from app.staples.models import PantryStaple
from tests.conftest import ClientFactory, TestSession

PASSWORD = "correct-horse-battery"


async def register(client: AsyncClient, email: str, household: str = "Companion House") -> dict:
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": email.split("@")[0],
            "household_name": household,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


async def create_token(client: AsyncClient, label: str = "Windows Chrome") -> dict:
    response = await client.post("/api/v1/households/companion-tokens", json={"label": label})
    assert response.status_code == 201, response.text
    return response.json()


async def test_companion_token_crud_hashes_and_revokes_immediately(
    client: AsyncClient, client_factory: ClientFactory
) -> None:
    await register(client, "owner@example.com")
    created = await create_token(client)
    assert created["token"].startswith("sgc_")
    assert created["token_prefix"] == created["token"][:12]

    async with TestSession() as db:
        stored = await db.scalar(select(CompanionToken))
    assert stored is not None
    assert stored.token_hash != created["token"]
    assert len(stored.token_hash) == 64
    assert created["token"] not in str(stored.__dict__)

    listed = await client.get("/api/v1/households/companion-tokens")
    assert listed.status_code == 200
    rows = listed.json()
    assert len(rows) == 1
    assert rows[0]["label"] == "Windows Chrome"
    assert rows[0]["user_display_name"] == "owner"
    assert "token" not in rows[0]
    assert "token_hash" not in rows[0]

    revoked = await client.delete(f"/api/v1/households/companion-tokens/{created['id']}")
    assert revoked.status_code == 204
    assert (await client.get("/api/v1/households/companion-tokens")).json() == []

    async with client_factory() as extension:
        response = await extension.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {created['token']}"}
        )
    assert response.status_code == 401


async def test_companion_token_cannot_mint_or_revoke_tokens(
    client: AsyncClient, client_factory: ClientFactory
) -> None:
    await register(client, "least-privilege@example.com")
    created = await create_token(client)
    headers = {"Authorization": f"Bearer {created['token']}"}
    async with client_factory() as extension:
        mint = await extension.post(
            "/api/v1/households/companion-tokens", headers=headers, json={"label": "Replacement"}
        )
        revoke = await extension.delete(
            f"/api/v1/households/companion-tokens/{created['id']}", headers=headers
        )
        listed = await extension.get("/api/v1/households/companion-tokens", headers=headers)
    assert mint.status_code == 403
    assert revoke.status_code == 403
    assert listed.status_code == 200


async def test_companion_bearer_auth_me_shopping_clip_and_last_used(
    client: AsyncClient, client_factory: ClientFactory
) -> None:
    await register(client, "extension@example.com")
    created = await create_token(client, "Laptop Edge")
    headers = {"Authorization": f"Bearer {created['token']}"}
    async with client_factory() as extension:
        me = await extension.get("/api/v1/auth/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["household"]["name"] == "Companion House"

        shopping = await extension.get("/api/v1/shopping-lists/current", headers=headers)
        assert shopping.status_code == 200

        clip = await extension.post(
            "/api/v1/meals/clip",
            headers=headers,
            json={
                "source_url": "https://food.example.com/simple-soup",
                "page_title": "Simple Soup",
                "extracted_text": "Simple Soup\n1 onion\n2 cups broth\nSimmer 20 minutes.",
                "auto_enrich": False,
            },
        )
        assert clip.status_code == 201, clip.text

    async with TestSession() as db:
        stored = await db.scalar(select(CompanionToken))
    assert stored is not None
    assert stored.last_used_at is not None


async def test_companion_token_rejected_for_inactive_user_or_removed_member(
    client: AsyncClient, client_factory: ClientFactory
) -> None:
    session = await register(client, "inactive@example.com")
    created = await create_token(client)
    user_id = uuid.UUID(session["user"]["id"])

    async with TestSession() as db:
        await db.execute(update(User).where(User.id == user_id).values(is_active=False))
        await db.commit()
    async with client_factory() as extension:
        response = await extension.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {created['token']}"}
        )
    assert response.status_code == 401

    async with TestSession() as db:
        await db.execute(update(User).where(User.id == user_id).values(is_active=True))
        await db.execute(delete(HouseholdMember).where(HouseholdMember.user_id == user_id))
        await db.commit()
    async with client_factory() as extension:
        response = await extension.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {created['token']}"}
        )
    assert response.status_code == 401


async def test_last_used_write_is_throttled(
    client: AsyncClient, client_factory: ClientFactory
) -> None:
    await register(client, "throttle@example.com")
    created = await create_token(client)
    old = datetime.now(UTC) - timedelta(minutes=2)
    async with TestSession() as db:
        await db.execute(update(CompanionToken).values(last_used_at=old))
        await db.commit()

    async with client_factory() as extension:
        response = await extension.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {created['token']}"}
        )
    assert response.status_code == 200
    async with TestSession() as db:
        stored = await db.scalar(select(CompanionToken))
    assert stored is not None
    assert stored.last_used_at == old


async def test_clip_extracts_json_ld_enriches_without_url_fetch(
    client: AsyncClient, recipe_fetcher
) -> None:
    await register(client, "clip@example.com")
    source_url = "https://foodblog.example.com/cozy-chicken-rice"
    response = await client.post(
        "/api/v1/meals/clip",
        json={
            "source_url": source_url,
            "page_title": "Fallback title",
            "json_ld_recipe": {
                "@graph": [
                    {"@type": "WebPage", "name": "Not the recipe"},
                    {
                        "@type": ["Article", "Recipe"],
                        "name": "Cozy Chicken Rice",
                        "prepTime": "PT20M",
                        "cookTime": "PT1H15M",
                        "recipeIngredient": ["1 lb chicken", "2 cups rice"],
                        "recipeInstructions": [
                            {"@type": "HowToStep", "text": "Season the chicken."},
                            {
                                "@type": "HowToSection",
                                "name": "Bake",
                                "itemListElement": [
                                    {"@type": "HowToStep", "text": "Bake until tender."}
                                ],
                            },
                        ],
                    },
                ]
            },
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["title"] == "Cozy Chicken Rice"
    assert body["prep_minutes"] == 20
    assert body["cook_minutes"] == 75
    assert "Season the chicken." in body["raw_input"]
    assert "Bake until tender." in body["raw_input"]
    # The clipped source page itself is never re-fetched (the clip captured the
    # recipe); linked reference pages may still be fetched for photo thumbnails.
    assert source_url not in recipe_fetcher.fetched_urls

    detail = (await client.get(f"/api/v1/meals/{body['id']}")).json()
    assert detail["enrichment_status"] == "ready"
    assert detail["title"] == "Cozy Chicken Rice"
    assert detail["prep_minutes"] == 20
    assert detail["cook_minutes"] == 75
    assert source_url not in recipe_fetcher.fetched_urls
    async with TestSession() as db:
        meal = await db.scalar(select(Meal).where(Meal.id == uuid.UUID(body["id"])))
    assert meal is not None
    assert meal.enrichment_skip_url_fetch is True

    retry = await client.post(f"/api/v1/meals/{body['id']}/enrich")
    assert retry.status_code == 202, retry.text
    detail = (await client.get(f"/api/v1/meals/{body['id']}")).json()
    assert detail["enrichment_status"] == "ready"
    assert detail["title"] == "Cozy Chicken Rice"
    assert detail["prep_minutes"] == 20
    assert detail["cook_minutes"] == 75
    assert source_url not in recipe_fetcher.fetched_urls


async def test_clearing_clipped_source_url_keeps_clip_metadata_protection(
    client: AsyncClient,
) -> None:
    await register(client, "clip-clear-url@example.com")
    source_url = "https://foodblog.example.com/cozy-chicken-rice"
    created = await client.post(
        "/api/v1/meals/clip",
        json={
            "source_url": source_url,
            "json_ld_recipe": {
                "@type": "Recipe",
                "name": "Cozy Chicken Rice",
                "prepTime": "PT20M",
                "cookTime": "PT1H15M",
                "recipeIngredient": ["1 lb chicken", "2 cups rice"],
                "recipeInstructions": ["Season the chicken.", "Bake until tender."],
            },
        },
    )
    assert created.status_code == 201, created.text
    meal_id = created.json()["id"]

    cleared = await client.patch(f"/api/v1/meals/{meal_id}", json={"source_url": None})
    assert cleared.status_code == 200, cleared.text
    async with TestSession() as db:
        meal = await db.scalar(select(Meal).where(Meal.id == uuid.UUID(meal_id)))
    assert meal is not None
    assert meal.enrichment_skip_url_fetch is True

    retry = await client.post(f"/api/v1/meals/{meal_id}/enrich")
    assert retry.status_code == 202, retry.text
    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["title"] == "Cozy Chicken Rice"
    assert detail["prep_minutes"] == 20
    assert detail["cook_minutes"] == 75


async def test_clip_extracted_text_fallback_and_content_validation(client: AsyncClient) -> None:
    await register(client, "clip-fallback@example.com")
    response = await client.post(
        "/api/v1/meals/clip",
        json={
            "source_url": "https://food.example.com/plain-page",
            "page_title": "Beans and Rice",
            "extracted_text": "Beans and Rice\n1 can beans\n1 cup rice",
            "auto_enrich": False,
        },
    )
    assert response.status_code == 201, response.text
    assert response.json()["source_type"] == "recipe_url"
    assert response.json()["enrichment_status"] == "ready"
    assert "1 can beans" in response.json()["raw_input"]

    invalid_urls = ["javascript:alert(1)", "ftp://example.com/recipe"]
    for url in invalid_urls:
        bad = await client.post(
            "/api/v1/meals/clip",
            json={"source_url": url, "page_title": "Nope"},
        )
        assert bad.status_code == 422

    empty = await client.post(
        "/api/v1/meals/clip",
        json={"source_url": "https://food.example.com/empty"},
    )
    assert empty.status_code == 422


async def test_clip_reenrichment_uses_corrected_raw_input_times(client: AsyncClient) -> None:
    await register(client, "clip-corrected@example.com")
    source_url = "https://food.example.com/no-time-soup"
    created = await client.post(
        "/api/v1/meals/clip",
        json={
            "source_url": source_url,
            "json_ld_recipe": {"@type": "Recipe", "name": "No Time Soup"},
            "extracted_text": "No Time Soup 1 onion 2 cups broth",
        },
    )
    assert created.status_code == 201, created.text
    meal_id = created.json()["id"]
    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["prep_minutes"] == 10
    assert detail["cook_minutes"] == 20

    corrected_raw = (
        "Clipped recipe: Corrected Soup\n"
        f"Source: {source_url}\n"
        "Prep time: 30 minutes\n"
        "Cook time: 45 minutes\n\n"
        "Extracted page text:\nCorrected Soup 1 onion 2 cups broth"
    )
    updated = await client.patch(f"/api/v1/meals/{meal_id}", json={"raw_input": corrected_raw})
    assert updated.status_code == 200, updated.text
    retry = await client.post(f"/api/v1/meals/{meal_id}/enrich")
    assert retry.status_code == 202, retry.text

    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["title"] == "No Time Soup"
    assert detail["prep_minutes"] == 30
    assert detail["cook_minutes"] == 45

    manual = await client.patch(
        f"/api/v1/meals/{meal_id}",
        json={"title": "Family Soup", "prep_minutes": 12, "cook_minutes": 18},
    )
    assert manual.status_code == 200, manual.text
    retry = await client.post(f"/api/v1/meals/{meal_id}/enrich")
    assert retry.status_code == 202, retry.text
    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["title"] == "Family Soup"
    assert detail["prep_minutes"] == 12
    assert detail["cook_minutes"] == 18


async def test_clip_sparse_json_ld_keeps_visible_text(client: AsyncClient) -> None:
    await register(client, "clip-sparse@example.com")
    response = await client.post(
        "/api/v1/meals/clip",
        json={
            "source_url": "https://food.example.com/sparse-soup",
            "json_ld_recipe": {"@type": "Recipe", "name": "Sparse Soup"},
            "extracted_text": "Sparse Soup 1 onion 2 cups broth Simmer gently.",
            "auto_enrich": False,
        },
    )
    assert response.status_code == 201, response.text
    assert "1 onion" in response.json()["raw_input"]


async def _staples_only_shopping(
    client: AsyncClient, staple_name: str = "Milk"
) -> tuple[dict, dict]:
    staple = await client.post(
        "/api/v1/staples",
        json={"display_name": staple_name, "preferred_product_url": None},
    )
    assert staple.status_code == 201, staple.text
    shopping = await client.post(
        "/api/v1/shopping-lists/generate", json={"allow_staples_only": True}
    )
    assert shopping.status_code == 201, shopping.text
    return staple.json(), shopping.json()


async def test_product_link_marks_item_and_updates_matching_household_staple(
    client: AsyncClient,
) -> None:
    await register(client, "product@example.com")
    staple, shopping = await _staples_only_shopping(client)
    item = shopping["items"][0]
    product_url = "https://www.hannaford.com/product/12345/milk"

    response = await client.post(
        f"/api/v1/shopping-lists/{shopping['id']}/items/{item['id']}/product-link",
        json={"preferred_product_url": product_url, "mark_in_cart": True, "save_to_staple": True},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["preferred_product_url"] == product_url
    assert body["status"] == "in_cart"

    async with TestSession() as db:
        stored = await db.scalar(
            select(PantryStaple).where(PantryStaple.id == uuid.UUID(staple["id"]))
        )
    assert stored is not None
    assert stored.preferred_product_url == product_url


async def test_product_link_rejects_non_https_urls(client: AsyncClient) -> None:
    await register(client, "product-validation@example.com")
    _staple, shopping = await _staples_only_shopping(client)
    item = shopping["items"][0]
    for url in ("http://www.hannaford.com/product/1", "javascript:alert(1)"):
        response = await client.post(
            f"/api/v1/shopping-lists/{shopping['id']}/items/{item['id']}/product-link",
            json={"preferred_product_url": url},
        )
        assert response.status_code == 422


async def test_product_link_survives_shopping_list_sync_without_staple(client: AsyncClient) -> None:
    await register(client, "sync-product@example.com")
    confirmed = await client.patch(
        "/api/v1/households/current", json={"allergies": [], "confirm_allergies": True}
    )
    assert confirmed.status_code == 200, confirmed.text
    meal = await client.post(
        "/api/v1/meals",
        json={
            "title": "Cereal night",
            "auto_enrich": False,
            "components": [{"role": "main", "name": "Cereal night"}],
            "ingredients": [{"display_name": "Milk", "quantity": 1, "unit": "gallon"}],
        },
    )
    assert meal.status_code == 201, meal.text
    meal_id = meal.json()["id"]
    fixture = {
        "slots": [
            {
                "day_of_week": day,
                "existing_meal_id": meal_id,
                "new_meal": None,
                "custom_kid_notes": None,
                "custom_pre_prep_notes": None,
                "reasoning_badge": "Favorite",
                "matched_deal_ids": [],
            }
            for day in range(1, 6)
        ]
    }
    from app.core.deps import get_llm_provider
    from app.main import app

    provider = app.dependency_overrides.get(get_llm_provider, get_llm_provider)()
    provider.set_json_fixture("SlimPlannedWeekDraft", fixture)
    plan = await client.post("/api/v1/meal-plans/generate", json={"new_meal_ratio": 0.0})
    assert plan.status_code == 201, plan.text

    shopping = await client.post("/api/v1/shopping-lists/generate", json={})
    assert shopping.status_code == 201, shopping.text
    first = shopping.json()
    item = next(row for row in first["items"] if row["canonical_name"] == "milk")
    product_url = "https://www.hannaford.com/product/12345/milk"
    linked = await client.post(
        f"/api/v1/shopping-lists/{first['id']}/items/{item['id']}/product-link",
        json={"preferred_product_url": product_url},
    )
    assert linked.status_code == 200, linked.text

    regenerated = await client.post("/api/v1/shopping-lists/generate", json={})
    assert regenerated.status_code == 201, regenerated.text
    synced = next(row for row in regenerated.json()["items"] if row["canonical_name"] == "milk")
    assert synced["preferred_product_url"] == product_url


async def test_companion_multi_tenant_isolation(client_factory: ClientFactory) -> None:
    async with client_factory() as household_a, client_factory() as household_b:
        await register(household_a, "a@example.com", "Household A")
        await register(household_b, "b@example.com", "Household B")
        token_a = await create_token(household_a, "A Chrome")
        token_b = await create_token(household_b, "B Chrome")
        staple_a, shopping_a = await _staples_only_shopping(household_a)
        staple_b, shopping_b = await _staples_only_shopping(household_b)
        item_a = shopping_a["items"][0]
        item_b = shopping_b["items"][0]

        forbidden_revoke = await household_b.delete(
            f"/api/v1/households/companion-tokens/{token_a['id']}"
        )
        assert forbidden_revoke.status_code == 404

        forbidden_link = await household_b.post(
            f"/api/v1/shopping-lists/{shopping_a['id']}/items/{item_a['id']}/product-link",
            json={"preferred_product_url": "https://www.hannaford.com/product/999/milk"},
        )
        assert forbidden_link.status_code == 404

        own_link = await household_b.post(
            f"/api/v1/shopping-lists/{shopping_b['id']}/items/{item_b['id']}/product-link",
            json={"preferred_product_url": "https://www.hannaford.com/product/111/milk"},
        )
        assert own_link.status_code == 200

    async with TestSession() as db:
        stored_a = await db.scalar(
            select(PantryStaple).where(PantryStaple.id == uuid.UUID(staple_a["id"]))
        )
        stored_b = await db.scalar(
            select(PantryStaple).where(PantryStaple.id == uuid.UUID(staple_b["id"]))
        )
    assert stored_a is not None and stored_a.preferred_product_url is None
    assert stored_b is not None
    assert stored_b.preferred_product_url == "https://www.hannaford.com/product/111/milk"

    async with client_factory() as extension_b:
        response = await extension_b.get(
            "/api/v1/households/companion-tokens",
            headers={"Authorization": f"Bearer {token_b['token']}"},
        )
    assert response.status_code == 200
    assert [row["id"] for row in response.json()] == [token_b["id"]]
    assert token_a["id"] not in [row["id"] for row in response.json()]
