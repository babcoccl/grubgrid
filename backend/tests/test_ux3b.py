import uuid

from httpx import AsyncClient
from sqlalchemy import select

from app.adapters.llm.stub import StubLLMProvider
from app.adapters.recipes.stub import StubRecipeFetcher
from app.core.deps import AuthContext
from app.households.models import Household
from app.meals.enrichment import enrich_meal_task
from app.meals.models import Meal, MealComponent, MealIngredient
from app.meals.pre_prep import sanitize_pre_prep_notes
from app.meals.service import derive_recipe_summary
from app.planner.engine import DiscoveryContext, _persist_candidate_meal
from app.planner.models import MealPlanSlot
from app.planner.schemas import SlimProposedNewMeal
from tests.conftest import TestSession, meal_enrichment_fixture

PASSWORD = "correct-horse-battery"


async def register(client: AsyncClient, email: str) -> None:
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": email.split("@")[0],
            "household_name": "UX3B House",
        },
    )
    assert response.status_code == 201, response.text
    patch = await client.patch(
        "/api/v1/households/current",
        json={"allergies": [], "confirm_allergies": True},
    )
    assert patch.status_code == 200, patch.text


def test_sanitize_pre_prep_notes_strips_active_cooking_and_preserves_ahead_prep() -> None:
    assert sanitize_pre_prep_notes("Preheat oven to 400°F (200°C). Line a baking sheet.") is None
    assert (
        sanitize_pre_prep_notes("Bring a large pot of salted water to boil. Preheat oven to 400°F.")
        is None
    )
    assert (
        sanitize_pre_prep_notes("Dice tomatoes and onions in the morning. Preheat oven to 400°F.")
        == "Dice tomatoes and onions in the morning."
    )
    assert (
        sanitize_pre_prep_notes("Marinate chicken overnight in the fridge.")
        == "Marinate chicken overnight in the fridge."
    )
    assert (
        sanitize_pre_prep_notes("Dice tomatoes in the morning\nPreheat oven to 400°F")
        == "Dice tomatoes in the morning"
    )
    assert sanitize_pre_prep_notes("Chop veggies in the morning.", total_minutes=25) is None
    assert (
        sanitize_pre_prep_notes("Chop veggies in the morning.", total_minutes=40)
        == "Chop veggies in the morning."
    )
    assert (
        sanitize_pre_prep_notes("Marinate chicken overnight.", total_minutes=20)
        == "Marinate chicken overnight."
    )
    assert (
        sanitize_pre_prep_notes(
            "Chop veggies in the morning.", total_minutes=20, cooking_methods=["slow_cooker"]
        )
        == "Chop veggies in the morning."
    )


def _meal(title: str = "Sheet-Pan Chicken", **overrides: object) -> Meal:
    values = {
        "id": uuid.uuid4(),
        "household_id": uuid.uuid4(),
        "title": title,
        "tags": {},
        "raw_input": None,
    }
    values.update(overrides)
    return Meal(**values)


def _component(name: str, role: str = "main", sort_order: int = 0) -> MealComponent:
    return MealComponent(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        meal_id=uuid.uuid4(),
        role=role,
        name=name,
        instructions="Preheat oven to 400°F. Bake until crisp.",
        sort_order=sort_order,
    )


def _ingredient(name: str, sort_order: int) -> MealIngredient:
    return MealIngredient(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        meal_id=uuid.uuid4(),
        canonical_name=name.lower(),
        display_name=name,
        sort_order=sort_order,
    )


def test_derive_recipe_summary_prefers_tags_then_ingredients_and_never_instructions() -> None:
    components = [_component("Sheet-pan chicken"), _component("Roasted broccoli", "side", 1)]
    ingredients = [
        _ingredient("chicken thighs", 0),
        _ingredient("baby potatoes", 1),
        _ingredient("zucchini", 2),
        _ingredient("garlic", 3),
        _ingredient("salt", 4),
    ]
    meal = _meal()

    assert (
        derive_recipe_summary(meal, components, ingredients)
        == "Made with chicken thighs, baby potatoes, zucchini, and garlic"
    )
    assert "Preheat oven" not in (derive_recipe_summary(meal, components, ingredients) or "")

    meal.tags = {"summary": "Crispy chicken with roasted potatoes, zucchini, and garlic."}
    assert (
        derive_recipe_summary(meal, components, ingredients)
        == "Crispy chicken with roasted potatoes, zucchini, and garlic."
    )

    meal.tags = {"summary": "Preheat oven to 400°F."}
    assert derive_recipe_summary(meal, components, ingredients) == (
        "Made with chicken thighs, baby potatoes, zucchini, and garlic"
    )
    meal.tags = {"summary": "Step 1: Cook chicken in a skillet."}
    assert derive_recipe_summary(meal, components, ingredients) == (
        "Made with chicken thighs, baby potatoes, zucchini, and garlic"
    )
    meal.tags = {"summary": "Roast beef with carrots, potatoes, and pan gravy."}
    assert (
        derive_recipe_summary(meal, [], []) == "Roast beef with carrots, potatoes, and pan gravy."
    )


def test_derive_recipe_summary_component_and_raw_input_fallbacks_are_safe() -> None:
    components = [_component("Sheet-pan chicken"), _component("roasted broccoli", "side", 1)]
    assert (
        derive_recipe_summary(_meal(), components, []) == "Sheet-pan chicken with roasted broccoli"
    )

    duplicate_only = [_component("Sheet-Pan Chicken")]
    assert derive_recipe_summary(_meal(), duplicate_only, []) is None

    meal = _meal(raw_input="Scraped recipe: Preheat oven to 400°F.")
    assert derive_recipe_summary(meal, [], []) is None
    meal.raw_input = "Chicken tacos with mild salsa for the kids"
    assert derive_recipe_summary(meal, [], []) == "Chicken tacos with mild salsa for the kids"


async def test_persist_candidate_meal_saves_brief_description_as_tag_summary() -> None:
    household = Household(id=uuid.uuid4(), name="UX3B Candidate House", settings_json={})
    async with TestSession() as session:
        session.add(household)
        await session.flush()
        meal = await _persist_candidate_meal(
            session,
            AuthContext(
                user_id=uuid.uuid4(),
                household_id=household.id,
                role="owner",
                email="candidate@example.com",
                display_name="Candidate",
            ),
            SlimProposedNewMeal(
                title="Lemon Chicken Orzo",
                brief_description="Lemony chicken with orzo, spinach, and parmesan.",
                source_url=None,
            ),
            DiscoveryContext(results=[], scraped={}, allowed_urls=set()),
        )

    assert meal.tags["summary"] == "Lemony chicken with orzo, spinach, and parmesan."


async def test_enrichment_persists_safe_description_and_sanitizes_pre_prep(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await register(client, "ux3b-enrichment@example.com")
    fixture = meal_enrichment_fixture()
    fixture["description"] = "Seasoned beef tacos with frozen Spanish rice and crisp toppings."
    fixture["pre_prep_notes"] = "Dice tomatoes and onions in the morning. Preheat oven to 400°F."
    llm_provider.set_json_fixture("MealEnrichmentResult", fixture)

    response = await client.post("/api/v1/meals", json={"raw_input": "Beef tacos"})

    assert response.status_code == 201, response.text
    detail = (await client.get(f"/api/v1/meals/{response.json()['id']}")).json()
    assert (
        detail["tags"]["summary"]
        == "Seasoned beef tacos with frozen Spanish rice and crisp toppings."
    )
    assert detail["pre_prep_notes"] == "Dice tomatoes and onions in the morning."
    assert (
        "Provide `description`: one concise, appetizing sentence"
        in llm_provider.calls[-1]["user_prompt"]
    )


async def test_enrichment_preserves_existing_candidate_summary_when_description_is_omitted(
    client: AsyncClient, llm_provider: StubLLMProvider, recipe_fetcher: StubRecipeFetcher
) -> None:
    await register(client, "ux3b-preserve-summary@example.com")
    response = await client.post(
        "/api/v1/meals",
        json={"title": "Chicken tacos", "raw_input": "Chicken tacos", "auto_enrich": False},
    )
    assert response.status_code == 201, response.text
    meal_id = uuid.UUID(response.json()["id"])
    async with TestSession() as session:
        meal = await session.get(Meal, meal_id)
        assert meal is not None
        meal.tags = {"summary": "Chicken tacos with mild salsa and warm tortillas."}
        meal.enrichment_status = "pending"
        await session.commit()
        household_id = meal.household_id

    await enrich_meal_task(meal_id, household_id, TestSession, llm_provider, recipe_fetcher)

    detail = (await client.get(f"/api/v1/meals/{meal_id}")).json()
    assert detail["tags"]["summary"] == "Chicken tacos with mild salsa and warm tortillas."


async def test_meal_write_sanitizes_pre_prep_notes(client: AsyncClient) -> None:
    await register(client, "ux3b-write@example.com")
    response = await client.post(
        "/api/v1/meals",
        json={
            "title": "Chicken rice",
            "auto_enrich": False,
            "pre_prep_notes": "Preheat oven to 400°F. Line a baking sheet.",
            "components": [{"role": "main", "name": "Chicken rice"}],
            "ingredients": [{"display_name": "Chicken", "category": "meat"}],
        },
    )
    assert response.status_code == 201, response.text
    assert response.json()["pre_prep_notes"] is None

    patch = await client.patch(
        f"/api/v1/meals/{response.json()['id']}",
        json={"pre_prep_notes": "Thaw chicken overnight. Pat chicken dry."},
    )
    assert patch.status_code == 200, patch.text
    assert patch.json()["pre_prep_notes"] == "Thaw chicken overnight."


async def test_recipe_detail_edits_invalidate_stale_tag_summary(client: AsyncClient) -> None:
    await register(client, "ux3b-stale-summary@example.com")
    response = await client.post(
        "/api/v1/meals",
        json={
            "title": "Chicken rice",
            "auto_enrich": False,
            "tags": {"summary": "Chicken rice with garlic and scallions."},
            "components": [{"role": "main", "name": "Chicken rice"}],
            "ingredients": [{"display_name": "chicken", "category": "meat"}],
        },
    )
    assert response.status_code == 201, response.text

    patch = await client.patch(
        f"/api/v1/meals/{response.json()['id']}",
        json={"ingredients": [{"display_name": "beef", "category": "meat"}]},
    )

    assert patch.status_code == 200, patch.text
    assert patch.json()["tags"].get("summary") is None
    assert patch.json()["recipe_summary"] == "Made with beef"


async def test_hydrate_plan_omits_sanitized_legacy_pre_prep_notes(
    client: AsyncClient, llm_provider: StubLLMProvider
) -> None:
    await register(client, "ux3b-hydrate@example.com")
    meal_response = await client.post(
        "/api/v1/meals",
        json={
            "title": "Legacy Chicken",
            "auto_enrich": False,
            "components": [{"role": "main", "name": "Legacy Chicken"}],
            "ingredients": [{"display_name": "Chicken", "category": "meat"}],
        },
    )
    assert meal_response.status_code == 201, meal_response.text
    meal_id = meal_response.json()["id"]
    llm_provider.set_json_fixture(
        "SlimPlannedWeekDraft",
        {
            "slots": [
                {
                    "day_of_week": 1,
                    "existing_meal_id": meal_id,
                    "new_meal": None,
                    "custom_kid_notes": None,
                    "custom_pre_prep_notes": (
                        "Dice vegetables in the morning. Preheat oven to 400°F."
                    ),
                    "reasoning_badge": "Family favorite",
                    "matched_deal_ids": [],
                }
            ]
        },
    )
    generated = await client.post(
        "/api/v1/meal-plans/generate",
        json={"days": [1], "dinners_count": 1, "new_meal_ratio": 0.0},
    )
    assert generated.status_code == 201, generated.text
    generated_monday = next(slot for slot in generated.json()["slots"] if slot["day_of_week"] == 1)
    assert generated_monday["custom_pre_prep_notes"] == "Dice vegetables in the morning."
    slot_id = generated_monday["id"]

    async with TestSession() as session:
        meal = await session.get(Meal, uuid.UUID(meal_id))
        slot = await session.scalar(
            select(MealPlanSlot).where(MealPlanSlot.id == uuid.UUID(slot_id))
        )
        assert meal is not None and slot is not None
        meal.pre_prep_notes = "Preheat oven to 400°F. Line a baking sheet."
        slot.custom_pre_prep_notes = "Bring a large pot of salted water to boil."
        await session.commit()

    current = await client.get("/api/v1/meal-plans/current")
    assert current.status_code == 200, current.text
    plan = current.json()["plan"]
    monday = next(slot for slot in plan["slots"] if slot["day_of_week"] == 1)
    assert plan["pre_prep_reminders"] == []
    assert monday["meal"]["pre_prep_notes"] is None
    assert monday["custom_pre_prep_notes"] is None
