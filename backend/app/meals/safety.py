import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.households.models import Household, HouseholdPerson
from app.meals.models import Meal, MealComponent, MealIngredient
from app.safety.allergens import (
    AllergenAssessment,
    PersonAllergenProfile,
    assess_meal_safety,
    detect_meal_allergens,
)


def component_safety_values(name: str, prep_style: str) -> list[str]:
    if prep_style == "store_bought":
        return [f"{name} store-bought"]
    if prep_style == "semi_prepared":
        return [f"{name} premade"]
    return [name]


def component_safety_text(component: MealComponent) -> list[str]:
    return component_safety_values(component.name, component.prep_style)


async def load_household_allergies(db: AsyncSession, household_id: uuid.UUID) -> list[str]:
    values = await db.scalar(select(Household.allergies).where(Household.id == household_id))
    return [str(item) for item in values or []]


async def load_household_people_profiles(
    db: AsyncSession, household_id: uuid.UUID
) -> list[PersonAllergenProfile]:
    rows = (
        (
            await db.execute(
                select(HouseholdPerson)
                .where(
                    HouseholdPerson.household_id == household_id,
                    HouseholdPerson.is_active.is_(True),
                )
                .order_by(HouseholdPerson.sort_order, HouseholdPerson.role, HouseholdPerson.name)
            )
        )
        .scalars()
        .all()
    )
    return [
        PersonAllergenProfile(
            person_id=str(person.id),
            person_name=person.name,
            role=person.role if person.role in {"adult", "kid"} else "kid",
            allergies=[str(item) for item in person.allergies or []],
            dislikes=[str(item) for item in person.dislikes or []],
            likes=[str(item) for item in person.likes or []],
            block_household_plan=bool(person.block_household_plan),
        )
        for person in rows
    ]


async def load_meal_safety_texts(
    db: AsyncSession,
    meals: Sequence[Meal],
    ingredient_rows: Sequence[MealIngredient] | None = None,
) -> tuple[dict[uuid.UUID, list[str]], dict[uuid.UUID, list[str]]]:
    if not meals:
        return {}, {}
    meal_ids = [meal.id for meal in meals]
    household_id = meals[0].household_id
    if ingredient_rows is None:
        ingredient_rows = list(
            (
                await db.scalars(
                    select(MealIngredient)
                    .where(
                        MealIngredient.household_id == household_id,
                        MealIngredient.meal_id.in_(meal_ids),
                    )
                    .order_by(MealIngredient.sort_order)
                )
            ).all()
        )
    component_rows = (
        await db.execute(
            select(
                MealComponent.meal_id,
                MealComponent.name,
                MealComponent.prep_style,
            )
            .where(
                MealComponent.household_id == household_id,
                MealComponent.meal_id.in_(meal_ids),
            )
            .order_by(MealComponent.sort_order)
        )
    ).all()
    ingredients: dict[uuid.UUID, list[str]] = {meal_id: [] for meal_id in meal_ids}
    components: dict[uuid.UUID, list[str]] = {meal_id: [] for meal_id in meal_ids}
    for ingredient in ingredient_rows:
        ingredients.setdefault(ingredient.meal_id, []).extend(
            [ingredient.display_name, ingredient.canonical_name]
        )
    for meal_id, name, prep_style in component_rows:
        components.setdefault(meal_id, []).extend(component_safety_values(name, prep_style))
    return ingredients, components


def assess_loaded_meal(
    meal: Meal,
    ingredient_texts: list[str],
    component_texts: list[str],
    household_allergies: list[str],
    people: Sequence[PersonAllergenProfile] = (),
) -> AllergenAssessment:
    return assess_meal_safety(
        title=meal.title,
        ingredients=ingredient_texts,
        components=component_texts,
        llm_allergen_flags=[str(item) for item in meal.allergen_flags or []],
        household_allergies=household_allergies,
        people=people,
    )


def apply_safety_metadata(
    meal: Meal, ingredient_texts: list[str], component_texts: list[str]
) -> None:
    meal.safety_metadata = detect_meal_allergens(
        title=meal.title,
        ingredients=ingredient_texts,
        components=component_texts,
        llm_allergen_flags=[str(item) for item in meal.allergen_flags or []],
    )
    meal.safety_checked_at = datetime.now(UTC)


async def refresh_meal_safety(db: AsyncSession, meal: Meal) -> None:
    ingredients, components = await load_meal_safety_texts(db, [meal])
    apply_safety_metadata(meal, ingredients.get(meal.id, []), components.get(meal.id, []))
