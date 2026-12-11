import uuid
from datetime import date

from httpx import AsyncClient

from app.adapters.recipes import ScrapedRecipe
from app.adapters.recipes.http_fetcher import parse_recipe_html
from app.households.models import Household
from app.households.profile import HouseholdProfile, HouseholdProfileBrief, HouseholdProfileFacts
from app.meals.enrichment import _enrichment_user_prompt
from app.planner.engine import (
    DayScheduleConfig,
    DiscoveryContext,
    PlannerContext,
    _is_clean_scrape,
    _is_non_dinner_candidate,
    _planner_system_prompt,
    _sanitize_new_meal,
    _search_queries,
    _weekly_prompt,
)
from app.planner.schemas import SlimProposedNewMeal


def _context(settings: dict[str, object] | None = None) -> PlannerContext:
    return PlannerContext(
        household=Household(id=uuid.uuid4(), name="Planner House", settings_json=settings or {}),
        week_start_date=date(2026, 12, 6),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
    )


def test_parse_recipe_html_extracts_schema_org_recipe_category() -> None:
    html = """
    <html><head><script type="application/ld+json">
    {"@context":"https://schema.org","@type":"Recipe","name":"Party Cheese Dip",
     "recipeCategory":"Appetizer","recipeIngredient":["cheese","cream cheese","salsa","chips"]}
    </script></head><body>Recipe</body></html>
    """

    scraped = parse_recipe_html(html, "https://recipes.example.com/party-cheese-dip")

    assert scraped.category == "Appetizer"


def test_non_dinner_filter_rejects_snacks_and_keeps_real_entrees() -> None:
    assert _is_non_dinner_candidate("Air Fryer Corndog Bites", "")
    assert _is_non_dinner_candidate("Jalapeño Poppers", "")
    assert _is_non_dinner_candidate("Party Cheese Dip", "")
    assert _is_non_dinner_candidate(
        "Stuffed Mushrooms",
        "",
        ScrapedRecipe(url="https://x.example.com", category="Appetizer"),
    )
    assert _is_non_dinner_candidate(
        "Stuffed Mushrooms",
        "",
        ScrapedRecipe(url="https://x.example.com", category="Snack"),
    )
    assert not _is_non_dinner_candidate(
        "Hearty Main",
        "",
        ScrapedRecipe(url="https://x.example.com", category="Appetizer, Main Course"),
    )
    assert not _is_non_dinner_candidate("Pan-Seared Salmon with Broccoli", "")
    assert not _is_non_dinner_candidate("Chicken Pot Pie", "")
    assert not _is_non_dinner_candidate("Garlic Steak Bites Bowl with Rice", "")
    assert not _is_non_dinner_candidate("Grilled Chicken with Lemon Marinade", "")
    assert not _is_non_dinner_candidate(
        "Grilled Chicken with Lime", "https://example.com/grilled-chicken-with-lime-marinade"
    )
    assert not _is_non_dinner_candidate(
        "Grilled Chicken", "https://example.com/grilled-chicken-marinade"
    )
    assert not _is_non_dinner_candidate(
        "Roast Turkey", "https://example.com/roast-turkey-with-herb-marinade"
    )
    assert not _is_non_dinner_candidate("Roast Turkey with Herb Marinade", "")
    assert _is_non_dinner_candidate("Chicken Bites with Garlic Marinade", "")
    assert _is_non_dinner_candidate("Homemade Lemon Marinade", "")
    assert _is_non_dinner_candidate("Chicken Marinade with Lemon and Garlic", "")
    assert _is_non_dinner_candidate("Chicken Marinade with Rice Vinegar", "")
    assert not _is_non_dinner_candidate(
        "Grilled Chicken in a Lemon Marinade with Roasted Potatoes", ""
    )
    assert _is_non_dinner_candidate("Savory Jalapeño Poppers", "")
    assert _is_non_dinner_candidate("Savory Guacamole", "")
    assert _is_non_dinner_candidate("Classic Hummus", "")
    assert _is_non_dinner_candidate("White Bean Dip", "https://example.com/white-bean-hummus")
    assert not _is_non_dinner_candidate("French Dip Sandwiches", "")
    assert not _is_non_dinner_candidate("French Dip Sandwich", "")
    assert not _is_non_dinner_candidate("French Dip", "https://example.com/french-dip-sandwiches")
    assert _is_non_dinner_candidate("French Dip Sauce", "")
    assert _is_non_dinner_candidate("Tofu Dip", "https://example.com/tofu-hummus")
    assert not _is_non_dinner_candidate("Chicken Tenders with Honey Mustard Dip", "")
    assert _is_non_dinner_candidate("Buffalo Chicken Dip with Ranch Seasoning Mix", "")
    assert not _is_non_dinner_candidate("Chicken and Hummus Wraps with Tzatziki Dip", "")
    assert not _is_non_dinner_candidate("Savory Chicken Pot Pie", "")
    assert not _is_non_dinner_candidate("Savory Cheddar Waffles with Fried Chicken", "")
    assert not _is_non_dinner_candidate("Chicken and Waffles", "")
    assert _is_non_dinner_candidate("Chicken and Waffles: Party Bites", "")
    assert _is_non_dinner_candidate("Chicken and Waffles Cupcakes", "")
    assert not _is_non_dinner_candidate("Chicken and Waffles with Hummus", "")
    assert _is_non_dinner_candidate("Chicken Pot Pie Bites", "")
    assert _is_non_dinner_candidate("Savory Cornbread Muffins", "")
    assert not _is_non_dinner_candidate("Savory Pancakes with Sausage", "")
    assert not _is_non_dinner_candidate("Garlic Chicken Bites with Rice and Hummus", "")
    assert not _is_non_dinner_candidate("Chicken Shawarma with Hummus", "")
    assert not _is_non_dinner_candidate("Hummus-Crusted Chicken with Roasted Vegetables", "")
    assert _is_non_dinner_candidate("Hummus-Crusted Chicken Dip", "")
    assert not _is_non_dinner_candidate("Hummus-Crusted Chicken Dipped in Buttermilk", "")
    assert not _is_non_dinner_candidate("Hummus-Crusted Chicken", "")
    assert _is_non_dinner_candidate("Chicken with Salsa Recipe", "https://example.com/salsa-recipe")


def test_clean_scrape_requires_four_ingredients_without_fallback_text() -> None:
    assert not _is_clean_scrape(
        ScrapedRecipe(
            url="https://x.example.com",
            title="Frozen Corndogs",
            raw_ingredients=["frozen corndogs", "cooking spray"],
        )
    )
    assert _is_clean_scrape(
        ScrapedRecipe(
            url="https://x.example.com",
            title="Baked Salmon",
            raw_ingredients=["salmon", "broccoli", "olive oil", "lemon"],
        )
    )


def test_sanitize_new_meal_rejects_llm_invented_snack_without_url() -> None:
    snack = SlimProposedNewMeal(
        title="Air Fryer Corndog Bites",
        brief_description="Frozen novelty bites",
        source_url=None,
    )
    warnings: list[str] = []

    assert (
        _sanitize_new_meal(
            snack,
            _context(),
            DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
            warnings,
        )
        is None
    )


async def test_household_health_settings_persist_and_compile_into_profile(
    client: AsyncClient,
) -> None:
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "planner2@example.com",
            "password": "long-enough-password",
            "display_name": "Planner",
        },
    )
    assert response.status_code == 201, response.text

    patch = await client.patch(
        "/api/v1/households/current",
        json={
            "health_focus": "healthy",
            "nutrition_goals": ["High-Protein", "veggie forward"],
            "complete_meals_with_sides": False,
        },
    )
    assert patch.status_code == 200, patch.text
    assert patch.json()["health_focus"] == "healthy"
    assert patch.json()["nutrition_goals"] == ["high_protein", "veggie_forward"]
    assert patch.json()["complete_meals_with_sides"] is False

    profile = await client.get("/api/v1/households/profile")
    assert profile.status_code == 200, profile.text
    facts = profile.json()["deterministic"]
    assert facts["health_focus"] == "healthy"
    assert facts["nutrition_goals"] == ["high_protein", "veggie_forward"]
    assert facts["complete_meals_with_sides"] is False


def test_health_aware_search_queries_avoid_air_fryer_snack_trap() -> None:
    context = _context({"health_focus": "healthy", "nutrition_goals": ["high_protein"]})
    context.appliances = ["air_fryer"]
    context.day_schedules = {
        1: DayScheduleConfig(default_slot_type="planned_meal", preferred_appliances=["air_fryer"])
    }

    queries = _search_queries(context, desired_new=1, planned_days=[1], health_focus="healthy")

    assert queries
    assert not any("easy air fryer" in query for query in queries)
    assert "main dish" in queries[0]
    assert queries[0].count("main dish") == 1
    assert "healthy" in queries[0]
    assert "high protein" in queries[0]


def test_planner_prompts_include_health_override_and_non_appetizer_rule() -> None:
    context = _context({"health_focus": "balanced", "nutrition_goals": ["veggie_forward"]})
    facts = HouseholdProfileFacts(
        household_name="Planner House",
        adults_count=2,
        kids_count=1,
        people=[],
        hard_allergies=[],
        household_dislikes=[],
        dietary_notes=None,
        appliances=["oven"],
        dinner_nights=[],
        preferred_cuisines=[],
        preferred_recipe_sites=[],
        pantry_on_hand=[],
        stores=[],
        favorite_meal_titles=[],
    )
    context.profile = HouseholdProfile(
        deterministic=facts,
        llm_brief=HouseholdProfileBrief(
            cooking_persona="Practical family kitchen.",
            weeknight_strategy="Fast balanced dinners.",
        ),
    )

    system = _planner_system_prompt(context, health_focus="healthy")
    prompt = _weekly_prompt(
        context,
        DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        planned_days=[1],
        desired_new=1,
        notes=None,
        health_focus="healthy",
    )

    assert "never an appetizer, snack" in system
    assert "whole-food dinners" in system
    assert '"health_focus":"healthy"' in prompt
    assert '"nutrition_goals":["veggie_forward"]' in prompt
    assert '"complete_meals_with_sides":true' in prompt


def test_enrichment_prompt_complete_dinner_sides_health_and_allergens() -> None:
    prompt = _enrichment_user_prompt(
        "Baked Salmon",
        None,
        source_type="ai_discovered",
        complete_meals_with_sides=True,
        health_focus="healthy",
        nutrition_goals=["lower_carb"],
        household_allergies=["milk", "wheat"],
    )

    assert "Complete Dinner Rule" in prompt
    assert "role='side'" in prompt
    assert "lower_carb" in prompt
    assert "milk, wheat" in prompt

    wrapped = _enrichment_user_prompt(
        "Rice Paper Wrapped Salmon",
        None,
        source_type="text_casual",
    )
    assert "Complete Dinner Rule" in wrapped

    explicit_side = _enrichment_user_prompt(
        "Baked Salmon",
        "serve with rice",
        source_type="text_casual",
    )
    assert "Complete Dinner Rule" not in explicit_side

    disabled = _enrichment_user_prompt(
        "Baked Salmon",
        None,
        source_type="ai_discovered",
        complete_meals_with_sides=False,
    )
    assert "Complete Dinner Rule" not in disabled
