import logging
import re
import uuid
from collections.abc import Callable
from typing import Literal

from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.llm.base import LLMProvider
from app.adapters.recipes.base import RecipeFetcher
from app.households.schemas import validate_url_template
from app.meals.models import Meal, MealComponent, MealIngredient
from app.meals.schemas import (
    MAX_INGREDIENT_QUANTITY,
    ComponentRole,
    MealTags,
    PrepStyle,
)
from app.staples.schemas import Category, canonicalize

SessionFactory = Callable[[], AsyncSession]
logger = logging.getLogger(__name__)


class EnrichedComponent(BaseModel):
    role: ComponentRole = "main"
    name: str = Field(min_length=1, max_length=200)
    prep_style: PrepStyle = "from_scratch"
    instructions: str | None = Field(default=None, max_length=4000)
    recipe_url: str | None = Field(default=None, max_length=1000)

    @field_validator("recipe_url")
    @classmethod
    def _validate_recipe_url(cls, value: str | None) -> str | None:
        return validate_url_template(value)


class EnrichedIngredient(BaseModel):
    display_name: str = Field(min_length=1, max_length=200)
    quantity: float | None = Field(default=None, ge=0, le=MAX_INGREDIENT_QUANTITY, multiple_of=0.01)
    unit: str | None = Field(default=None, max_length=32)
    category: Category = "other"
    is_optional: bool = False
    for_kid_variation: bool = False


class MealEnrichmentResult(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    source_type: Literal["text_casual", "recipe_url", "meal_helper"] = "text_casual"
    prep_minutes: int | None = Field(default=None, ge=0, le=1440)
    cook_minutes: int | None = Field(default=None, ge=0, le=1440)
    pre_prep_notes: str | None = Field(default=None, max_length=4000)
    kid_variation_notes: str | None = Field(default=None, max_length=4000)
    tags: MealTags = Field(default_factory=MealTags)
    allergen_flags: list[str] = Field(default_factory=list, max_length=30)
    components: list[EnrichedComponent] = Field(default_factory=list, max_length=30)
    ingredients: list[EnrichedIngredient] = Field(default_factory=list, max_length=100)


def _sanitized_error(exc: Exception) -> str:
    return " ".join(str(exc).split())[:500] or exc.__class__.__name__


def _clipped_minutes(raw_input: str, label: str) -> int | None:
    match = re.search(rf"^{re.escape(label)}: (\d+) minutes$", raw_input, re.MULTILINE)
    return int(match.group(1)) if match else None


def _clipped_metadata(raw_input: str) -> tuple[str | None, int | None, int | None]:
    if not raw_input.startswith("Clipped recipe:"):
        return None, None, None
    first_line = raw_input.splitlines()[0]
    title = first_line.removeprefix("Clipped recipe:").strip() or None
    return (
        title,
        _clipped_minutes(raw_input, "Prep time"),
        _clipped_minutes(raw_input, "Cook time"),
    )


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


async def _get_meal(
    session: AsyncSession, meal_id: uuid.UUID, household_id: uuid.UUID, *, for_update: bool = False
) -> Meal | None:
    stmt = select(Meal).where(Meal.id == meal_id, Meal.household_id == household_id)
    if for_update:
        stmt = stmt.with_for_update()
    return await session.scalar(stmt)


async def _mark_failed(
    session_factory: SessionFactory, meal_id: uuid.UUID, household_id: uuid.UUID, exc: Exception
) -> None:
    async with session_factory() as session:
        meal = await _get_meal(session, meal_id, household_id)
        if meal is not None:
            meal.enrichment_status = "failed"
            meal.enrichment_error = _sanitized_error(exc)
            await session.commit()


async def _enrich_meal_task(
    meal_id: uuid.UUID,
    household_id: uuid.UUID,
    session_factory: SessionFactory,
    llm: LLMProvider,
    recipe_fetcher: RecipeFetcher,
    skip_url_fetch: bool = False,
) -> None:
    async with session_factory() as session:
        meal = await _get_meal(session, meal_id, household_id)
        if meal is None or meal.enrichment_status != "pending":
            return
        title = meal.title
        raw_input = meal.raw_input
        source_url = meal.source_url
        initial_updated_at = meal.updated_at
        clipped_title, clipped_prep_minutes, clipped_cook_minutes = _clipped_metadata(
            meal.raw_input or ""
        )
        preserve_clipped_metadata = (
            meal.enrichment_skip_url_fetch
            and meal.source_type == "recipe_url"
            and clipped_title is not None
        )

    try:
        scraped = None
        if source_url and not skip_url_fetch:
            scraped = await recipe_fetcher.fetch(source_url)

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
            "Extract a practical family meal into structured JSON. If the user provides only "
            "a short dish name (e.g. 'Beef tacos', 'Cheese burgers', 'Spaghetti'), expand it "
            "into a practical, realistic family-of-5 weeknight dinner with typical grocery "
            "ingredients, sensible prep/cook minutes, simple components, and a helpful "
            "kid_variation_notes suggestion (such as holding back seasoning/sauce). If the "
            "user provides specific sides, shortcuts (e.g. frozen Spanish rice), or kid tweaks, "
            "preserve every detail they gave. Preserve casual or semi-prepared items "
            "(frozen rice, store-bought shells, meal helpers) as components with prep_style "
            "semi_prepared or store_bought. Normalize ingredients for grocery lists and assign "
            "the best category.\n"
            f"Meal title: {title or ''}\n"
            f"User input: {raw_input or ''}"
            f"{scraped_text}"
        )
        result = await llm.complete_json(
            system_prompt=(
                "You are SupperGrid's meal enrichment parser. Return only practical structured "
                "meal data for a busy family; do not invent precise quantities when unknown."
            ),
            user_prompt=user_prompt,
            response_model=MealEnrichmentResult,
        )
    except Exception as exc:
        await _mark_failed(session_factory, meal_id, household_id, exc)
        return

    async with session_factory() as session:
        try:
            meal = await _get_meal(session, meal_id, household_id, for_update=True)
            if meal is None:
                return
            if meal.enrichment_status != "pending":
                return
            if meal.updated_at != initial_updated_at:
                meal.enrichment_status = "failed"
                meal.enrichment_error = "Meal was edited during enrichment; retry AI enrich."
                await session.commit()
                return

            await _replace_children(session, meal, result)
            meal.title = (
                clipped_title if preserve_clipped_metadata and clipped_title else result.title
            )
            if meal.source_type != "recipe_url":
                meal.source_type = result.source_type
            meal.prep_minutes = (
                clipped_prep_minutes
                if preserve_clipped_metadata and clipped_prep_minutes is not None
                else result.prep_minutes
            )
            meal.cook_minutes = (
                clipped_cook_minutes
                if preserve_clipped_metadata and clipped_cook_minutes is not None
                else result.cook_minutes
            )
            meal.pre_prep_notes = result.pre_prep_notes
            meal.kid_variation_notes = result.kid_variation_notes
            meal.tags = result.tags.model_dump()
            meal.allergen_flags = result.allergen_flags
            meal.enrichment_status = "ready"
            meal.enrichment_error = None
            await session.commit()
        except Exception as exc:
            await session.rollback()
            meal = await _get_meal(session, meal_id, household_id)
            if meal is not None:
                meal.enrichment_status = "failed"
                meal.enrichment_error = _sanitized_error(exc)
                await session.commit()


async def enrich_meal_task(
    meal_id: uuid.UUID,
    household_id: uuid.UUID,
    session_factory: SessionFactory,
    llm: LLMProvider,
    recipe_fetcher: RecipeFetcher,
    skip_url_fetch: bool = False,
) -> None:
    try:
        await _enrich_meal_task(
            meal_id, household_id, session_factory, llm, recipe_fetcher, skip_url_fetch
        )
    except Exception as exc:
        try:
            await _mark_failed(session_factory, meal_id, household_id, exc)
        except Exception:
            logger.exception("Failed to mark meal enrichment as failed")
