import uuid
from collections.abc import Callable
from typing import Literal

from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.llm.base import LLMProvider
from app.adapters.recipes.base import RecipeFetcher
from app.meals.models import Meal, MealComponent, MealIngredient
from app.meals.schemas import ComponentRole, MealTags, PrepStyle
from app.staples.schemas import Category, canonicalize

SessionFactory = Callable[[], AsyncSession]


class EnrichedComponent(BaseModel):
    role: ComponentRole = "main"
    name: str = Field(min_length=1, max_length=200)
    prep_style: PrepStyle = "from_scratch"
    instructions: str | None = None
    recipe_url: str | None = None


class EnrichedIngredient(BaseModel):
    display_name: str = Field(min_length=1, max_length=200)
    quantity: float | None = Field(default=None, ge=0)
    unit: str | None = None
    category: Category = "other"
    is_optional: bool = False
    for_kid_variation: bool = False


class MealEnrichmentResult(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    source_type: Literal["text_casual", "recipe_url", "meal_helper"] = "text_casual"
    prep_minutes: int | None = Field(default=None, ge=0, le=1440)
    cook_minutes: int | None = Field(default=None, ge=0, le=1440)
    pre_prep_notes: str | None = None
    kid_variation_notes: str | None = None
    tags: MealTags = Field(default_factory=MealTags)
    allergen_flags: list[str] = Field(default_factory=list)
    components: list[EnrichedComponent] = Field(default_factory=list)
    ingredients: list[EnrichedIngredient] = Field(default_factory=list)


def _sanitized_error(exc: Exception) -> str:
    return " ".join(str(exc).split())[:500] or exc.__class__.__name__


async def _replace_children(
    session: AsyncSession, meal: Meal, result: MealEnrichmentResult
) -> None:
    await session.execute(
        delete(MealComponent).where(
            MealComponent.meal_id == meal.id,
            MealComponent.household_id == meal.household_id,
        )
    )
    await session.execute(
        delete(MealIngredient).where(
            MealIngredient.meal_id == meal.id,
            MealIngredient.household_id == meal.household_id,
        )
    )
    for index, component in enumerate(result.components):
        session.add(
            MealComponent(
                household_id=meal.household_id,
                meal_id=meal.id,
                role=component.role,
                name=component.name,
                prep_style=component.prep_style,
                instructions=component.instructions,
                recipe_url=component.recipe_url,
                sort_order=index,
            )
        )
    for index, ingredient in enumerate(result.ingredients):
        session.add(
            MealIngredient(
                household_id=meal.household_id,
                meal_id=meal.id,
                canonical_name=canonicalize(ingredient.display_name),
                display_name=ingredient.display_name,
                quantity=ingredient.quantity,
                unit=ingredient.unit,
                category=ingredient.category,
                is_optional=ingredient.is_optional,
                for_kid_variation=ingredient.for_kid_variation,
                sort_order=index,
            )
        )


async def enrich_meal_task(
    meal_id: uuid.UUID,
    household_id: uuid.UUID,
    session_factory: SessionFactory,
    llm: LLMProvider,
    recipe_fetcher: RecipeFetcher,
) -> None:
    async with session_factory() as session:
        try:
            meal = await session.scalar(
                select(Meal).where(Meal.id == meal_id, Meal.household_id == household_id)
            )
            if meal is None:
                return
            scraped = None
            if meal.source_url:
                scraped = await recipe_fetcher.fetch(meal.source_url)

            scraped_text = ""
            if scraped is not None:
                scraped_text = (
                    f"\nScraped recipe URL: {scraped.url}"
                    f"\nScraped title: {scraped.title or ''}"
                    f"\nScraped ingredients: {scraped.raw_ingredients}"
                    f"\nScraped instructions: {scraped.instructions or ''}"
                    f"\nScraped prep minutes: {scraped.prep_minutes}"
                    f"\nScraped cook minutes: {scraped.cook_minutes}"
                    f"\nFallback page text: {(scraped.fallback_text or '')[:2000]}"
                )
            user_prompt = (
                "Extract a practical family meal into structured JSON. Preserve casual or "
                "semi-prepared items (frozen rice, store-bought shells, meal helpers) as "
                "components "
                "with prep_style semi_prepared or store_bought. Infer concise kid_variation_notes "
                "when the text mentions or obviously implies holding back plain protein/sauce for "
                "children. Normalize ingredients for grocery lists and assign the best category.\n"
                f"User input: {meal.raw_input or ''}"
                f"{scraped_text}"
            )
            result = await llm.complete_json(
                system_prompt=(
                    "You are Grubgrid's meal enrichment parser. Return only practical structured "
                    "meal data for a busy family; do not invent precise quantities when unknown."
                ),
                user_prompt=user_prompt,
                response_model=MealEnrichmentResult,
            )

            await _replace_children(session, meal, result)
            meal.title = result.title
            if meal.source_type != "recipe_url":
                meal.source_type = result.source_type
            meal.prep_minutes = result.prep_minutes
            meal.cook_minutes = result.cook_minutes
            meal.pre_prep_notes = result.pre_prep_notes
            meal.kid_variation_notes = result.kid_variation_notes
            meal.tags = result.tags.model_dump()
            meal.allergen_flags = result.allergen_flags
            meal.enrichment_status = "ready"
            meal.enrichment_error = None
            await session.commit()
        except Exception as exc:
            await session.rollback()
            meal = await session.scalar(
                select(Meal).where(Meal.id == meal_id, Meal.household_id == household_id)
            )
            if meal is not None:
                meal.enrichment_status = "failed"
                meal.enrichment_error = _sanitized_error(exc)
                await session.commit()
