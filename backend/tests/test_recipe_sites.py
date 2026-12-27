from typing import get_args

from httpx import AsyncClient

from app.households.schemas import (
    CUISINE_LABELS,
    NUTRITION_GOAL_LABELS,
    HealthFocus,
    RecipeSiteCategory,
    normalize_recipe_domains,
)


async def test_recipe_site_catalog_requires_auth(client: AsyncClient) -> None:
    resp = await client.get("/api/v1/households/recipe-sites")
    assert resp.status_code == 401


async def test_recipe_site_catalog(client: AsyncClient) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "sites@example.com",
            "password": "long-enough-password",
            "display_name": "Sites",
            "household_name": "Blog House",
        },
    )
    assert resp.status_code == 201, resp.text

    resp = await client.get("/api/v1/households/recipe-sites")
    assert resp.status_code == 200
    catalog = resp.json()
    domains = [site["domain"] for site in catalog]
    assert len(catalog) == len(set(domains)) == 25
    assert [normalize_recipe_domains([domain]) for domain in domains] == [[d] for d in domains]
    assert set(domains) >= {
        "budgetbytes.com",
        "skinnytaste.com",
        "seriouseats.com",
        "halfbakedharvest.com",
        "recipetineats.com",
        "sallysbakingaddiction.com",
    }
    assert {site["category"] for site in catalog} == set(get_args(RecipeSiteCategory))
    assert len({(site["category"], site["category_label"]) for site in catalog}) == 6

    # A tag outside the known slugs would silently never match a household's picks.
    vibes = {*get_args(HealthFocus), *NUTRITION_GOAL_LABELS, "quick_weeknights", "kid_friendly"}
    for site in catalog:
        assert site["name"].strip()
        assert site["description"].endswith(".")
        assert set(site["vibe_tags"]) <= vibes
        assert set(site["cuisine_tags"]) <= set(CUISINE_LABELS)
