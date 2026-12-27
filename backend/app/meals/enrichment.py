from __future__ import annotations

import asyncio
import logging
import re
import uuid
from collections.abc import Callable
from typing import Literal, Self
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.images.base import ImageProvider
from app.adapters.llm.base import LLMProvider
from app.adapters.llm.coordinator import background_enrichment_slot
from app.adapters.recipes.base import RecipeFetcher, RecipeFetchError, ScrapedRecipe
from app.adapters.search.base import SearchProvider
from app.adapters.storage.base import StorageProvider
from app.core.config import get_settings
from app.households.models import Household
from app.households.schemas import validate_url_template
from app.meals.images import apply_resolved_recipe_photo, fetch_recipe_link_photo
from app.meals.models import Meal, MealComponent, MealIngredient
from app.meals.pre_prep import sanitize_pre_prep_notes
from app.meals.references import find_reference_recipes
from app.meals.safety import (
    component_safety_values,
    load_household_allergies,
    load_household_people_profiles,
    refresh_meal_safety,
)
from app.meals.schemas import (
    MAX_INGREDIENT_QUANTITY,
    ComponentRole,
    MealTags,
    PrepStyle,
)
from app.meals.service import valid_recipe_summary_text
from app.planner.models import MealPlanSlot
from app.safety.allergens import AllergenHit, assess_meal_safety
from app.shopping.aggregator import extract_embedded_quantity
from app.staples.schemas import Category, canonicalize

SessionFactory = Callable[[], AsyncSession]
logger = logging.getLogger(__name__)

PRE_PREP_PROMPT_RULE = (
    "Set `pre_prep_notes` ONLY for genuine hours-ahead or night-before preparation "
    "(such as marinating meat overnight, thawing frozen protein in the fridge, "
    "chopping vegetables in the morning, or loading a slow cooker or Instant Pot "
    "earlier in the day). NEVER put active in-the-moment cooking steps like "
    "preheating the oven, patting meat dry, boiling water, or seasoning right "
    "before cooking into `pre_prep_notes`. Do NOT add `pre_prep_notes` for quick "
    "meals under 30 minutes total time unless they require marinating, thawing, "
    "or a slow cooker. If a meal does not genuinely benefit from ahead-of-time "
    "prep, set `pre_prep_notes` to null."
)


def _title_from_url(url: str) -> str | None:
    try:
        parsed = urlparse(url)
    except ValueError:
        return None
    generic = {"index", "recipe", "recipes", "home", "default", "view", "print"}
    for segment in reversed([part for part in parsed.path.split("/") if part]):
        slug = re.sub(r"\.(?:html?|php|aspx?)$", "", segment, flags=re.IGNORECASE)
        words = re.sub(r"[-_+]+", " ", slug).strip()
        compact = " ".join(words.split())
        compact = re.sub(r"(?:\s+recipe)+$", "", compact, flags=re.IGNORECASE).strip()
        if not compact or compact.lower() in generic or compact.isdigit():
            continue
        if not re.search(r"[A-Za-z]", compact):
            continue
        return compact.title()[:200]
    return None


def _usable_fallback_title(title: str | None) -> str | None:
    if title is None:
        return None
    cleaned = title.strip()
    generic = {"index", "recipe", "recipes", "home", "default", "view", "print", "untitled meal"}
    if not cleaned or cleaned.isdigit() or cleaned.lower() in generic:
        return None
    if cleaned.startswith(("http://", "https://")):
        return None
    if re.fullmatch(r"(?:www\.)?[a-z0-9.-]+\.[a-z]{2,}(?:/\S*)?", cleaned, re.IGNORECASE):
        return None
    return cleaned


def _normalize_instruction_steps(text: str | None) -> str | None:
    if text is None:
        return None
    normalized = text.strip()
    if not normalized:
        return None
    lines = []
    for line in normalized.splitlines():
        if re.search(r"\b1\.\s+", line) and re.search(r"\b2\.\s+", line):
            line = re.sub(r"(?<!\n)\s+(?=\d+\.\s+)", "\n", line)
        lines.append(line)
    return "\n".join(lines)


def _normalize_allergen_flags(values: list[str]) -> list[str]:
    normalized: list[str] = []
    for value in values:
        flag = " ".join(value.strip().lower().split())
        if flag and flag not in normalized:
            normalized.append(flag)
    return normalized


_SEASONING_OR_GARNISH = re.compile(
    r"\b(?:salt|pepper|oil|cooking spray|herbs?|parsley|cilantro)\b", re.IGNORECASE
)


def _normalize_enrichment_result(result: MealEnrichmentResult) -> MealEnrichmentResult:
    result.allergen_flags = _normalize_allergen_flags(result.allergen_flags)
    for component in result.components:
        component.instructions = _normalize_instruction_steps(component.instructions)
    for ingredient in result.ingredients:
        (
            ingredient.display_name,
            ingredient.quantity,
            ingredient.unit,
        ) = extract_embedded_quantity(ingredient.display_name, ingredient.quantity, ingredient.unit)
        if (
            ingredient.quantity is None
            and ingredient.unit is None
            and _SEASONING_OR_GARNISH.search(ingredient.display_name)
        ):
            ingredient.unit = "to taste"
    return result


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
    quantity: float | None = Field(..., ge=0, le=MAX_INGREDIENT_QUANTITY, multiple_of=0.01)
    unit: str | None = Field(..., max_length=32)
    category: Category = "other"
    is_optional: bool = False
    for_kid_variation: bool = False


class MealEnrichmentResult(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=240)
    source_type: Literal["text_casual", "recipe_url", "meal_helper"] = "text_casual"
    prep_minutes: int | None = Field(default=None, ge=0, le=1440)
    cook_minutes: int | None = Field(default=None, ge=0, le=1440)
    pre_prep_notes: str | None = Field(default=None, max_length=4000)
    kid_variation_notes: str | None = Field(default=None, max_length=4000)
    tags: MealTags = Field(default_factory=MealTags)
    allergen_flags: list[str] = Field(default_factory=list, max_length=30)
    components: list[EnrichedComponent] = Field(min_length=1, max_length=30)
    ingredients: list[EnrichedIngredient] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def _require_actionable_steps(self) -> Self:
        if not any(component.role == "main" for component in self.components):
            raise ValueError("Meal must include at least one main component")
        if any(
            len(" ".join((component.instructions or "").split())) < 15
            for component in self.components
            if component.role == "main" or component.prep_style == "from_scratch"
        ):
            raise ValueError(
                "Main and from-scratch components must include step-by-step cooking instructions"
            )
        return self


class MealEnrichmentResultWithKidForks(MealEnrichmentResult):
    kid_variation_notes: str = Field(min_length=1, max_length=4000)

    @field_validator("kid_variation_notes")
    @classmethod
    def _kid_variation_notes_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("kid_variation_notes cannot be blank")
        return value


def _sanitized_error(exc: Exception) -> str:
    if _is_blocked_fetch_error(exc) or "automatic import" in str(exc):
        return (
            "This recipe site blocked automatic import. Use Enrich from Title or "
            "Paste Recipe Text to finish this meal."
        )
    return " ".join(str(exc).split())[:500] or exc.__class__.__name__


def _is_blocked_fetch_error(exc: Exception) -> bool:
    status_code = getattr(exc, "status_code", None)
    return bool(
        (isinstance(exc, RecipeFetchError) and status_code in {401, 402, 403, 429})
        or re.search(r"status\s+(401|402|403|429)\b", str(exc), re.IGNORECASE)
    )


async def _set_enrichment_notice(
    session_factory: SessionFactory,
    meal_id: uuid.UUID,
    household_id: uuid.UUID,
    notice: str,
) -> None:
    async with session_factory() as notice_session:
        meal = await _get_meal(notice_session, meal_id, household_id)
        if meal is None:
            return
        tags = dict(meal.tags or {})
        tags["enrichment_notice"] = notice
        meal.tags = tags
        await notice_session.commit()


def _enrichment_user_prompt(
    title: str | None,
    raw_input: str | None,
    scraped_text: str = "",
    *,
    enable_kid_forks: bool = True,
    complete_meals_with_sides: bool = True,
    health_focus: str = "balanced",
    nutrition_goals: list[str] | None = None,
    household_allergies: list[str] | None = None,
    source_type: str | None = None,
) -> str:
    kid_forks_instruction = (
        "Always provide a concise, dish-specific kid_variation_notes tip (under 140 "
        "characters) explaining an easy parallel kid-friendly tweak for THIS exact meal "
        "(e.g., holding back sauce/glaze, keeping veggies separate, mild seasoning, or "
        "plain pasta/rice/protein on the side). Never repeat generic boilerplate; if the "
        "dish is already completely plain for kids, still provide a short serving note "
        "rather than null."
        if enable_kid_forks
        else "Set kid_variation_notes to null (kid variations are disabled for this household)."
    )
    nutrition_goals = nutrition_goals or []
    household_allergies = household_allergies or []
    side_text = " ".join(value for value in (title, raw_input) if value)
    user_specified_sides = bool(
        re.search(
            r"\b(?:side|sides|rice(?! paper)|potatoes?|pasta|noodles?|salad|vegetables?|"
            r"veggies?)\b",
            side_text,
            re.IGNORECASE,
        )
    )
    short_casual_title = source_type in {None, "text_casual"} and len((title or "").split()) <= 8
    pair_sides = complete_meals_with_sides and (
        source_type in {"ai_discovered", "recipe_url"}
        or (short_casual_title and not user_specified_sides)
    )
    complete_dinner_instruction = (
        " Complete Dinner Rule: ALWAYS write full grocery ingredients and clear, numbered "
        "step-by-step cooking instructions inside 'components' (including at least one "
        "role='main' component with explicit oven/stovetop temperatures, cook times, and "
        "doneness cues). If the dish already includes a vegetable or starch (e.g., sheet pan "
        "salmon with carrots and broccoli, one-pot chicken with spinach, soup/stew, bowl, "
        "stir-fry over rice, pasta with veg, tacos), do NOT add extra side components—simply "
        "write the complete recipe steps and ingredients for the dish itself. Only when the "
        "dish is a standalone protein or main with no vegetable or starch (e.g., plain baked "
        "salmon, pork chops, grilled chicken thighs), also add 1–2 quick, practical "
        "complementary components with role='side', write brief cooking steps for each side, "
        "and include their grocery ingredients in 'ingredients' so they flow onto the "
        "shopping list."
        if pair_sides
        else ""
    )
    health_hints: list[str] = []
    if health_focus == "healthy":
        health_hints.append(
            "prefer roasted or steamed vegetables, crisp salads, whole grains, brown rice, "
            "quinoa, or sweet potatoes; avoid heavy cream, breading, and ultra-processed shortcuts"
        )
    if "lower_carb" in nutrition_goals:
        health_hints.append(
            "for lower_carb, favor extra vegetables or salad instead of heavy starch sides"
        )
    if "high_protein" in nutrition_goals:
        health_hints.append("for high_protein, keep protein portions generous")
    if "veggie_forward" in nutrition_goals:
        health_hints.append("for veggie_forward, make vegetables prominent")
    if "whole_foods" in nutrition_goals:
        health_hints.append("for whole_foods, choose minimally processed ingredients")
    if "budget_friendly" in nutrition_goals:
        health_hints.append("for budget_friendly, choose practical low-cost sides")
    health_instruction = (
        (
            " Health & Nutrition Alignment: Keep recipe phrasing and any added sides aligned: "
            + "; ".join(health_hints)
            + "."
        )
        if health_hints
        else ""
    )
    allergen_instruction = (
        (
            " HARD ALLERGEN SAFETY: Never add any side, ingredient, sauce, bread, butter, or "
            "garnish containing these household allergens: " + ", ".join(household_allergies) + "."
        )
        if household_allergies
        else ""
    )
    return (
        "Extract a practical family meal into structured JSON. If the user provides only "
        "a short dish name (e.g. 'Beef tacos', 'Cheese burgers', 'Spaghetti'), expand it "
        "into a practical, realistic family-of-5 weeknight dinner with typical grocery "
        "ingredients, sensible prep/cook minutes, simple components, and a helpful "
        "kid_variation_notes suggestion (such as holding back seasoning/sauce). "
        + kid_forks_instruction
        + complete_dinner_instruction
        + health_instruction
        + allergen_instruction
        + " If the "
        "user provides specific sides, shortcuts (e.g. frozen Spanish rice), or kid tweaks, "
        "preserve every detail they gave. Provide `description`: one concise, appetizing "
        "sentence describing what the finished dish is (main protein/base, flavors, sides)—NOT "
        "a cooking step or instruction (never start with 'Preheat', 'Heat', 'Bring', or "
        "'Step 1'). Preserve casual or semi-prepared items "
        "(frozen rice, store-bought shells, meal helpers) as components with prep_style "
        "semi_prepared or store_bought. Normalize ingredients for grocery lists and assign "
        "the best category. For every entry in `ingredients`, put ONLY the clean grocery "
        "item name in `display_name` (never put quantities, units, or sizes like '1 large' "
        "or '2 lbs' inside `display_name`). Always include a realistic approximate numeric "
        "`quantity` and canonical `unit` (`lb`, `oz`, `cup`, `tbsp`, `tsp`, `clove`, `can`, "
        "`bag`, `box`, `pack`, `bunch`, `head`, `count`) scaled for the household on every "
        "grocery ingredient; only leave `quantity` null for 'to taste' salt, pepper, or "
        "optional garnishes. In tags.cooking_methods, use canonical appliance slugs such as "
        "air_fryer, instant_pot, slow_cooker, grill, smoker, oven, stovetop, sheet_pan, "
        "rice_cooker, dutch_oven, or skillet_cast_iron whenever they apply. Every main "
        "component's instructions must be clear, numbered, novice-safe cooking steps with "
        "explicit oven or stovetop temperatures, cook durations, visual doneness cues, and "
        "USDA safe internal temperatures for proteins: 165°F for poultry, 160°F for "
        "ground beef or pork, and 145°F for pork chops, fish, and steaks. When scraped "
        "instructions are present, preserve their specific steps, temperatures, and times "
        "faithfully while filling any missing food-safety details; when expanding a casual "
        "description, write concise practical steps rather than vague summaries. "
        + PRE_PREP_PROMPT_RULE
        + " REQUIRED: 'components' MUST contain at least one role='main' component with "
        "numbered step-by-step cooking instructions (never empty or null), and 'ingredients' "
        "MUST list every grocery item needed to cook the meal." + "\n"
        f"Meal title: {title or ''}\n"
        f"User input: {raw_input or ''}"
        f"{scraped_text}"
    )


def _allergen_in_source_evidence(
    hit: AllergenHit,
    *,
    title: str | None,
    raw_input: str | None,
    scraped: ScrapedRecipe | None,
) -> bool:
    evidence = [title or "", raw_input or ""]
    if scraped is not None:
        evidence.extend(
            [
                scraped.title or "",
                *scraped.raw_ingredients,
                scraped.instructions or "",
                scraped.fallback_text or "",
            ]
        )
    assessment = assess_meal_safety(
        title="",
        ingredients=[value for value in evidence if value],
        components=[],
        llm_allergen_flags=[],
        household_allergies=[hit.allergen],
    )
    return assessment.status == "blocked_allergen"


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


async def _enrichment_is_obsolete(
    session_factory: SessionFactory, meal_id: uuid.UUID, household_id: uuid.UUID
) -> bool:
    async with session_factory() as session:
        meal = await _get_meal(session, meal_id, household_id)
        if meal is None or meal.enrichment_status != "pending":
            return True
        if meal.status != "candidate":
            return False
        linked_slot_id = await session.scalar(
            select(MealPlanSlot.id)
            .where(
                MealPlanSlot.household_id == household_id,
                MealPlanSlot.meal_id == meal.id,
            )
            .limit(1)
        )
        return linked_slot_id is None


async def _mark_failed(
    session_factory: SessionFactory, meal_id: uuid.UUID, household_id: uuid.UUID, exc: Exception
) -> None:
    async with session_factory() as session:
        meal = await _get_meal(session, meal_id, household_id)
        if meal is not None:
            meal.enrichment_status = "failed"
            meal.enrichment_error = _sanitized_error(exc)
            await session.commit()


async def _recipe_state(session: AsyncSession, meal: Meal) -> tuple[object, ...]:
    components = list(
        (
            await session.scalars(
                select(MealComponent)
                .where(
                    MealComponent.meal_id == meal.id,
                    MealComponent.household_id == meal.household_id,
                )
                .order_by(MealComponent.sort_order, MealComponent.id)
            )
        ).all()
    )
    ingredients = list(
        (
            await session.scalars(
                select(MealIngredient)
                .where(
                    MealIngredient.meal_id == meal.id,
                    MealIngredient.household_id == meal.household_id,
                )
                .order_by(MealIngredient.sort_order, MealIngredient.id)
            )
        ).all()
    )
    return (
        meal.title,
        meal.source_type,
        meal.source_url,
        meal.raw_input,
        meal.prep_minutes,
        meal.cook_minutes,
        meal.pre_prep_notes,
        meal.kid_variation_notes,
        {key: value for key, value in (meal.tags or {}).items() if key != "enrichment_notice"},
        list(meal.allergen_flags or []),
        tuple(
            (
                component.role,
                component.name,
                component.prep_style,
                component.instructions,
                component.recipe_url,
            )
            for component in components
        ),
        tuple(
            (
                ingredient.canonical_name,
                ingredient.display_name,
                ingredient.quantity,
                ingredient.unit,
                ingredient.category,
                ingredient.is_optional,
                ingredient.for_kid_variation,
            )
            for ingredient in ingredients
        ),
    )


async def _enrich_meal_task(
    meal_id: uuid.UUID,
    household_id: uuid.UUID,
    session_factory: SessionFactory,
    llm: LLMProvider,
    recipe_fetcher: RecipeFetcher,
    skip_url_fetch: bool = False,
    search_provider: SearchProvider | None = None,
    image_provider: ImageProvider | None = None,
    storage: StorageProvider | None = None,
    scraped_image_url: str | None = None,
) -> None:
    if image_provider is None or storage is None:
        from app.core.deps import get_image_provider, get_storage_provider

        if image_provider is None:
            image_provider = get_image_provider()
        if storage is None:
            storage = get_storage_provider()
    async with session_factory() as session:
        meal = await _get_meal(session, meal_id, household_id, for_update=True)
        if meal is None or meal.enrichment_status != "pending":
            return
        if meal.status == "candidate":
            linked_slot_id = await session.scalar(
                select(MealPlanSlot.id)
                .where(
                    MealPlanSlot.household_id == household_id,
                    MealPlanSlot.meal_id == meal.id,
                )
                .limit(1)
            )
            if linked_slot_id is None:
                logger.info("Skipping enrichment for orphaned candidate meal %s", meal_id)
                return
        title = meal.title
        raw_input = meal.raw_input
        source_url = meal.source_url
        source_type = meal.source_type
        initial_recipe_state = await _recipe_state(session, meal)
        initial_reference_recipes = list(meal.reference_recipes or [])
        initial_image_storage_key = meal.image_storage_key
        household = await session.get(Household, household_id)
        preferred_recipe_sites = (
            list(household.preferred_recipe_sites) if household is not None else []
        )
        enable_kid_forks = household.enable_kid_forks if household is not None else True
        complete_meals_with_sides = (
            household.complete_meals_with_sides if household is not None else True
        )
        health_focus = household.health_focus if household is not None else "balanced"
        nutrition_goals = household.nutrition_goals if household is not None else []
        household_allergies = await load_household_allergies(session, household_id)
        people = await load_household_people_profiles(session, household_id)
        for person in people:
            if person.block_household_plan:
                for allergy in person.allergies:
                    if allergy not in household_allergies:
                        household_allergies.append(allergy)
        preserve_clipped_metadata = (
            meal.enrichment_skip_url_fetch
            and meal.source_type == "recipe_url"
            and (meal.raw_input or "").startswith("Clipped recipe:")
        )

    blocked_title_fallback = False
    try:
        scraped = None
        if source_url and not skip_url_fetch:
            try:
                scraped = await recipe_fetcher.fetch(source_url)
            except Exception as fetch_exc:
                fallback_title = _usable_fallback_title(title) or (
                    _title_from_url(source_url) if source_url else None
                )
                if fallback_title is not None:
                    blocked_title_fallback = True
                    title = fallback_title
                    raw_input = raw_input or fallback_title
                    await _set_enrichment_notice(
                        session_factory,
                        meal_id,
                        household_id,
                        "This site was blocked — generating meal based on title…",
                    )
                    logger.info(
                        "Recipe fetch failed for meal %s; enriching from title fallback",
                        meal_id,
                    )
                elif source_type == "ai_discovered" and raw_input:
                    logger.info(
                        "Recipe refetch failed for AI-discovered meal %s; enriching from brief",
                        meal_id,
                    )
                else:
                    raise fetch_exc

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
        user_prompt = _enrichment_user_prompt(
            title,
            raw_input,
            scraped_text,
            enable_kid_forks=enable_kid_forks,
            complete_meals_with_sides=complete_meals_with_sides,
            health_focus=health_focus,
            nutrition_goals=nutrition_goals,
            household_allergies=household_allergies,
            source_type=source_type,
        )
        result = await llm.complete_json(
            system_prompt=(
                "You are SupperGrid's meal enrichment parser. Return only practical structured "
                "meal data for a busy family; do not invent precise quantities when unknown. "
                "Recipe instructions must be numbered, novice-safe, and include explicit heat "
                "or oven temperatures, cook durations, visual doneness cues, and USDA safe "
                "internal temperatures for any protein."
            ),
            user_prompt=user_prompt,
            response_model=(
                MealEnrichmentResultWithKidForks if enable_kid_forks else MealEnrichmentResult
            ),
            max_tokens=3000,
        )
        result = _normalize_enrichment_result(result)
        reference_recipes: list[dict[str, str | None]] = []
        if search_provider is not None and not initial_reference_recipes:
            reference_recipes = await find_reference_recipes(
                search_provider,
                title=result.title or title or "",
                exclude_url=source_url,
                preferred_sites=preferred_recipe_sites,
                limit=3,
            )
    except Exception as exc:
        await _mark_failed(session_factory, meal_id, household_id, exc)
        return

    # Fetch and process the linked recipe photo BEFORE acquiring the final
    # FOR UPDATE commit lock so no database lock is held across external HTTP I/O.
    resolved_photo = None
    settings = get_settings()
    if settings.allow_recipe_image_import and initial_image_storage_key is None:
        # Never re-fetch a page we already scraped this run purely for its image:
        # the HTML is unchanged seconds later, so fall back to references. Likewise
        # never re-fetch a clipped page (skip_url_fetch) just for a photo.
        effective_scraped_image_url = (scraped.image_url if scraped else None) or scraped_image_url
        photo_source_url = source_url
        if not effective_scraped_image_url and (scraped is not None or skip_url_fetch):
            photo_source_url = None
        try:
            resolved_photo = await asyncio.wait_for(
                fetch_recipe_link_photo(
                    title=result.title or title or "",
                    source_url=photo_source_url,
                    reference_recipes=reference_recipes or initial_reference_recipes,
                    scraped_image_url=effective_scraped_image_url,
                    recipe_fetcher=recipe_fetcher,
                    image_provider=image_provider,
                ),
                timeout=max(settings.image_download_timeout_seconds, 12.0),
            )
        except Exception as exc:
            logger.info(
                "Meal image fetch skipped/failed for meal %s: %s: %s",
                meal_id,
                type(exc).__name__,
                exc,
            )

    async with session_factory() as session:
        try:
            meal = await _get_meal(session, meal_id, household_id, for_update=True)
            if meal is None:
                return
            if meal.enrichment_status != "pending":
                return
            if await _recipe_state(session, meal) != initial_recipe_state:
                meal.enrichment_status = "failed"
                meal.enrichment_error = "Meal was edited during enrichment; retry AI enrich."
                await session.commit()
                return

            household_allergies = await load_household_allergies(session, household_id)
            people = await load_household_people_profiles(session, household_id)
            assessment = assess_meal_safety(
                title=result.title,
                ingredients=[ingredient.display_name for ingredient in result.ingredients],
                components=[
                    value
                    for component in result.components
                    for value in component_safety_values(component.name, component.prep_style)
                ],
                llm_allergen_flags=result.allergen_flags,
                household_allergies=household_allergies,
                people=people,
            )
            introduced_hits = [
                hit
                for hit in assessment.hits
                if not _allergen_in_source_evidence(
                    hit, title=title, raw_input=raw_input, scraped=scraped
                )
            ]
            if assessment.status == "blocked_allergen" and introduced_hits:
                hit = introduced_hits[0]
                meal.enrichment_status = "failed"
                meal.enrichment_error = (
                    "Enrichment introduced a hard-blocked allergen "
                    f"({hit.allergen}: {hit.ingredient}); recipe details were not saved."
                )
                await session.commit()
                return

            await _replace_children(session, meal, result)
            if not preserve_clipped_metadata:
                meal.title = result.title
            if meal.source_type not in {"recipe_url", "ai_discovered"}:
                meal.source_type = result.source_type
            if not preserve_clipped_metadata or meal.prep_minutes is None:
                meal.prep_minutes = result.prep_minutes
            if not preserve_clipped_metadata or meal.cook_minutes is None:
                meal.cook_minutes = result.cook_minutes
            total_minutes = (
                None
                if meal.prep_minutes is None and meal.cook_minutes is None
                else (meal.prep_minutes or 0) + (meal.cook_minutes or 0)
            )
            meal.pre_prep_notes = sanitize_pre_prep_notes(
                result.pre_prep_notes,
                total_minutes=total_minutes,
                cooking_methods=result.tags.cooking_methods,
            )
            user_requested_kid_tweak = bool(
                raw_input
                and re.search(r"\b(kid|child|toddler|baby|infant)s?\b", raw_input, re.IGNORECASE)
            )
            if enable_kid_forks or user_requested_kid_tweak:
                meal.kid_variation_notes = result.kid_variation_notes
            else:
                meal.kid_variation_notes = None
            existing_tags = meal.tags if isinstance(meal.tags, dict) else {}
            tag_data = result.tags.model_dump()
            summary = valid_recipe_summary_text(result.description) or valid_recipe_summary_text(
                existing_tags.get("summary")
            )
            if summary:
                tag_data["summary"] = summary
            if blocked_title_fallback:
                tag_data["enrichment_notice"] = (
                    "This site was blocked — generated meal based on title."
                )
            elif scraped is not None or skip_url_fetch:
                tag_data.pop("enrichment_notice", None)
            meal.tags = tag_data
            meal.allergen_flags = result.allergen_flags
            if reference_recipes and not meal.reference_recipes:
                meal.reference_recipes = reference_recipes[:5]
            if resolved_photo is not None and meal.image_storage_key is None:
                try:
                    await apply_resolved_recipe_photo(storage, meal, resolved_photo)
                except Exception as exc:
                    logger.info(
                        "Meal image storage failed for meal %s: %s: %s",
                        meal_id,
                        type(exc).__name__,
                        exc,
                    )
            meal.enrichment_status = "ready"
            meal.enrichment_error = None
            await refresh_meal_safety(session, meal)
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
    search_provider: SearchProvider | None = None,
    image_provider: ImageProvider | None = None,
    storage: StorageProvider | None = None,
    scraped_image_url: str | None = None,
) -> None:
    try:
        while True:
            async with background_enrichment_slot(household_id, meal_id) as decision:
                if decision.reason == "duplicate":
                    return
                if not decision:
                    if await _enrichment_is_obsolete(session_factory, meal_id, household_id):
                        return
                    continue
                await _enrich_meal_task(
                    meal_id,
                    household_id,
                    session_factory,
                    llm,
                    recipe_fetcher,
                    skip_url_fetch,
                    search_provider,
                    image_provider,
                    storage,
                    scraped_image_url,
                )
                return
    except Exception as exc:
        try:
            await _mark_failed(session_factory, meal_id, household_id, exc)
        except Exception:
            logger.exception("Failed to mark meal enrichment as failed")
