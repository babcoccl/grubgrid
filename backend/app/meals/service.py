import logging
import re
import uuid
from collections.abc import Sequence
from urllib.parse import urlparse

from fastapi import HTTPException, status
from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.storage.base import StorageProvider
from app.core.deps import AuthContext
from app.meals.clipper import parse_clipped_metadata
from app.meals.models import Meal, MealComponent, MealIngredient
from app.meals.pre_prep import is_active_cooking_text, sanitize_pre_prep_notes
from app.meals.safety import (
    apply_safety_metadata,
    assess_loaded_meal,
    component_safety_text,
    load_household_allergies,
    load_household_people_profiles,
    load_meal_safety_texts,
    refresh_meal_safety,
)
from app.meals.schemas import (
    MealBulkCreateRequest,
    MealComponentIn,
    MealComponentOut,
    MealCreateRequest,
    MealDetailOut,
    MealIngredientIn,
    MealIngredientOut,
    MealSummaryOut,
    MealUpdateRequest,
    empty_tags,
    normalize_cooking_method,
)
from app.safety.allergens import AllergenAssessment
from app.staples.schemas import canonicalize
from app.staples.service import verify_store_in_household

logger = logging.getLogger(__name__)


def derive_title(raw_input: str | None, source_url: str | None, title: str | None = None) -> str:
    if title and title.strip():
        return title.strip()[:200]
    if raw_input and raw_input.strip():
        text = " ".join(raw_input.strip().split())
        parts = re.split(r"[\n:.]", text, maxsplit=1)
        lead = parts[0].strip() or text
        return (lead[:57].rstrip() + "…" if len(lead) > 60 else lead)[:200]
    if source_url:
        try:
            parsed = urlparse(source_url)
            hostname = parsed.hostname
        except ValueError:
            return "Recipe"
        slug = parsed.path.rstrip("/").split("/")[-1] or hostname or "Recipe"
        return slug.replace("-", " ").replace("_", " ").strip().title()[:200] or "Recipe"
    return "Untitled meal"


def is_probable_url(entry: str) -> bool:
    return entry.lower().startswith(("http://", "https://")) and not any(
        char.isspace() for char in entry
    )


async def validate_ingredient_stores(
    db: AsyncSession, ctx: AuthContext, ingredients: Sequence[MealIngredientIn] | None
) -> None:
    if not ingredients:
        return
    for store_id in {item.default_store_id for item in ingredients if item.default_store_id}:
        await verify_store_in_household(db, ctx, store_id)


def add_components(
    db: AsyncSession,
    meal: Meal,
    components: Sequence[MealComponentIn],
    household_id: uuid.UUID,
) -> None:
    for index, component in enumerate(components):
        db.add(
            MealComponent(
                household_id=household_id,
                meal_id=meal.id,
                role=component.role,
                name=component.name.strip(),
                prep_style=component.prep_style,
                instructions=component.instructions,
                recipe_url=component.recipe_url,
                sort_order=index,
            )
        )


def add_ingredients(
    db: AsyncSession,
    meal: Meal,
    ingredients: Sequence[MealIngredientIn],
    household_id: uuid.UUID,
) -> None:
    for index, ingredient in enumerate(ingredients):
        db.add(
            MealIngredient(
                household_id=household_id,
                meal_id=meal.id,
                canonical_name=canonicalize(ingredient.display_name),
                display_name=ingredient.display_name.strip(),
                quantity=ingredient.quantity,
                unit=ingredient.unit,
                category=ingredient.category,
                is_optional=ingredient.is_optional,
                for_kid_variation=ingredient.for_kid_variation,
                default_store_id=ingredient.default_store_id,
                sort_order=index,
            )
        )


async def count_children(
    db: AsyncSession, meals: Sequence[Meal]
) -> dict[uuid.UUID, tuple[int, int]]:
    if not meals:
        return {}
    meal_ids = [meal.id for meal in meals]
    household_id = meals[0].household_id
    ingredient_counts = dict(
        (
            await db.execute(
                select(MealIngredient.meal_id, func.count())
                .where(
                    MealIngredient.household_id == household_id,
                    MealIngredient.meal_id.in_(meal_ids),
                )
                .group_by(MealIngredient.meal_id)
            )
        ).all()
    )
    component_counts = dict(
        (
            await db.execute(
                select(MealComponent.meal_id, func.count())
                .where(
                    MealComponent.household_id == household_id,
                    MealComponent.meal_id.in_(meal_ids),
                )
                .group_by(MealComponent.meal_id)
            )
        ).all()
    )
    return {
        meal.id: (int(ingredient_counts.get(meal.id, 0)), int(component_counts.get(meal.id, 0)))
        for meal in meals
    }


RECIPE_SUMMARY_LIMIT = 240


def _truncate_summary(text: str) -> str:
    if len(text) <= RECIPE_SUMMARY_LIMIT:
        return text
    return text[: RECIPE_SUMMARY_LIMIT - 1].rstrip() + "…"


_SUMMARY_INSTRUCTION_LEAD = re.compile(
    r"^(?:step\s+\d+[.)]?:?|\d+[.)])?\s*"
    r"(?:preheat|heat|bring|pat|line|grease|cook|bake|season|stir|mix|combine|add)\b",
    re.IGNORECASE,
)


def valid_recipe_summary_text(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    text = " ".join(value.split()).strip()
    if (
        not text
        or len(text) > RECIPE_SUMMARY_LIMIT
        or is_active_cooking_text(text)
        or _SUMMARY_INSTRUCTION_LEAD.search(text)
    ):
        return None
    return text


_STAPLE_SEASONINGS = {
    "salt",
    "kosher salt",
    "sea salt",
    "black pepper",
    "pepper",
    "garlic powder",
    "onion powder",
    "paprika",
    "smoked paprika",
    "chili powder",
    "cumin",
    "oregano",
    "basil",
    "thyme",
    "rosemary",
    "italian seasoning",
    "taco seasoning",
    "olive oil",
    "vegetable oil",
    "canola oil",
    "cooking spray",
}


def _ingredient_summary(ingredients: Sequence[MealIngredient] | None) -> str | None:
    if not ingredients:
        return None
    names: list[str] = []
    seen: set[str] = set()
    for ingredient in sorted(ingredients, key=lambda item: item.sort_order):
        display = " ".join(ingredient.display_name.split()).strip()
        canonical = canonicalize(display)
        if not display or canonical in _STAPLE_SEASONINGS or canonical in seen:
            continue
        seen.add(canonical)
        names.append(display)
        if len(names) == 5:
            break
    if not names:
        return None
    if len(names) == 1:
        joined = names[0]
    elif len(names) == 2:
        joined = f"{names[0]} and {names[1]}"
    else:
        joined = f"{', '.join(names[:-1])}, and {names[-1]}"
    return _truncate_summary(f"Made with {joined}")


def _component_summary(meal: Meal, components: Sequence[MealComponent]) -> str | None:
    ordered = sorted(components, key=lambda component: component.sort_order)
    names = [" ".join(component.name.split()).strip() for component in ordered]
    names = [name for name in dict.fromkeys(names) if name]
    if not names:
        return None
    title_key = canonicalize(meal.title)
    if len(names) == 1:
        return None if canonicalize(names[0]) == title_key else _truncate_summary(names[0])
    main_component = next(
        (component for component in ordered if component.role == "main"), ordered[0]
    )
    main_name = " ".join(main_component.name.split()).strip()
    other_name = next(
        (
            " ".join(component.name.split()).strip()
            for component in ordered
            if component.role != "kid_fork"
            and canonicalize(component.name) != canonicalize(main_name)
        ),
        None,
    )
    if not main_name:
        return None
    text = f"{main_name} with {other_name}" if other_name else main_name
    return _truncate_summary(text)


_RAW_INPUT_COOKING_LEAD = re.compile(
    r"^(?:step\s+\d+[.)]?:?|\d+[.)])?\s*(?:preheat|heat|bring|pat|line|grease|cook|season)\b",
    re.IGNORECASE,
)


def _raw_input_summary(meal: Meal) -> str | None:
    if not meal.raw_input:
        return None
    text = " ".join(meal.raw_input.split()).strip()
    lowered = text.lower()
    if (
        not text
        or len(text) > RECIPE_SUMMARY_LIMIT
        or lowered.startswith(("scraped recipe", "clipped recipe", "http://", "https://"))
        or _RAW_INPUT_COOKING_LEAD.search(text)
        or is_active_cooking_text(text)
    ):
        return None
    return _truncate_summary(text)


def derive_recipe_summary(
    meal: Meal,
    components: Sequence[MealComponent],
    ingredients: Sequence[MealIngredient] | None = None,
) -> str | None:
    tags = meal.tags if isinstance(meal.tags, dict) else {}
    tagged_summary = valid_recipe_summary_text(tags.get("summary"))
    if tagged_summary:
        return _truncate_summary(tagged_summary)
    return (
        _ingredient_summary(ingredients)
        or _component_summary(meal, components)
        or _raw_input_summary(meal)
    )


async def load_meal_ingredients(
    db: AsyncSession, meals: Sequence[Meal]
) -> dict[uuid.UUID, list[MealIngredient]]:
    if not meals:
        return {}
    rows = (
        await db.scalars(
            select(MealIngredient)
            .where(
                MealIngredient.household_id == meals[0].household_id,
                MealIngredient.meal_id.in_([meal.id for meal in meals]),
            )
            .order_by(MealIngredient.sort_order)
        )
    ).all()
    grouped: dict[uuid.UUID, list[MealIngredient]] = {}
    for row in rows:
        grouped.setdefault(row.meal_id, []).append(row)
    return grouped


async def load_meal_components(
    db: AsyncSession, meals: Sequence[Meal]
) -> dict[uuid.UUID, list[MealComponent]]:
    if not meals:
        return {}
    rows = (
        await db.scalars(
            select(MealComponent)
            .where(
                MealComponent.household_id == meals[0].household_id,
                MealComponent.meal_id.in_([meal.id for meal in meals]),
            )
            .order_by(MealComponent.sort_order)
        )
    ).all()
    grouped: dict[uuid.UUID, list[MealComponent]] = {}
    for row in rows:
        grouped.setdefault(row.meal_id, []).append(row)
    return grouped


def summary_out(
    meal: Meal,
    ingredient_count: int = 0,
    component_count: int = 0,
    *,
    safety: AllergenAssessment,
    recipe_summary: str | None = None,
) -> MealSummaryOut:
    tags = meal.tags if isinstance(meal.tags, dict) else {}
    methods = tags.get("cooking_methods", [])
    total_minutes = (
        None
        if meal.prep_minutes is None and meal.cook_minutes is None
        else (meal.prep_minutes or 0) + (meal.cook_minutes or 0)
    )
    return MealSummaryOut(
        id=meal.id,
        title=meal.title,
        recipe_summary=recipe_summary,
        source_type=meal.source_type,
        source_url=meal.source_url,
        prep_minutes=meal.prep_minutes,
        cook_minutes=meal.cook_minutes,
        pre_prep_notes=sanitize_pre_prep_notes(
            meal.pre_prep_notes,
            total_minutes=total_minutes,
            cooking_methods=[str(item) for item in methods] if isinstance(methods, list) else [],
        ),
        kid_variation_notes=meal.kid_variation_notes,
        tags=meal.tags or empty_tags(),
        allergen_flags=[str(item) for item in meal.allergen_flags or []],
        safety=safety,
        status=meal.status,
        enrichment_status=meal.enrichment_status,
        enrichment_error=meal.enrichment_error,
        enrichment_notice=(
            str(tags.get("enrichment_notice")) if tags.get("enrichment_notice") else None
        ),
        ingredient_count=ingredient_count,
        component_count=component_count,
        last_planned_at=meal.last_planned_at,
        times_planned=meal.times_planned,
        avg_rating=meal.avg_rating,
        image_url=(
            f"/api/v1/meals/{meal.id}/image?v={meal.image_source_id or '1'}"
            if meal.image_storage_key
            else None
        ),
        image_source=meal.image_source,
        image_attribution_url=meal.image_attribution_url if meal.image_storage_key else None,
        image_attribution_label=meal.image_attribution_label if meal.image_storage_key else None,
        created_at=meal.created_at,
        updated_at=meal.updated_at,
    )


async def detail_out(db: AsyncSession, meal: Meal) -> MealDetailOut:
    components = (
        await db.scalars(
            select(MealComponent)
            .where(
                MealComponent.meal_id == meal.id,
                MealComponent.household_id == meal.household_id,
            )
            .order_by(MealComponent.sort_order)
        )
    ).all()
    ingredients = (
        await db.scalars(
            select(MealIngredient)
            .where(
                MealIngredient.meal_id == meal.id,
                MealIngredient.household_id == meal.household_id,
            )
            .order_by(MealIngredient.sort_order)
        )
    ).all()
    ingredient_texts = [
        value
        for ingredient in ingredients
        for value in (ingredient.display_name, ingredient.canonical_name)
    ]
    component_texts = [
        value for component in components for value in component_safety_text(component)
    ]
    allergies = await load_household_allergies(db, meal.household_id)
    people = await load_household_people_profiles(db, meal.household_id)
    safety = assess_loaded_meal(meal, ingredient_texts, component_texts, allergies, people)
    base = summary_out(
        meal,
        len(ingredients),
        len(components),
        safety=safety,
        recipe_summary=derive_recipe_summary(meal, components, ingredients),
    ).model_dump()
    return MealDetailOut(
        **base,
        raw_input=meal.raw_input,
        reference_recipes=[
            item for item in (meal.reference_recipes or []) if isinstance(item, dict)
        ],
        components=[MealComponentOut.model_validate(item) for item in components],
        ingredients=[MealIngredientOut.model_validate(item) for item in ingredients],
    )


def tag_matches(meal: Meal, tag: str) -> bool:
    needle = tag.strip().lower()
    method_needle = normalize_cooking_method(tag)
    tags = meal.tags or {}
    values: list[str] = []
    for key in ("proteins", "cuisines"):
        raw = tags.get(key, [])
        if isinstance(raw, list):
            values.extend(str(item).lower() for item in raw)
    effort = tags.get("effort_level")
    if effort:
        values.append(str(effort).lower())
    raw_methods = tags.get("cooking_methods", [])
    cooking_methods = (
        [normalize_cooking_method(str(item)) for item in raw_methods]
        if isinstance(raw_methods, list)
        else []
    )
    return needle in values or method_needle in cooking_methods


async def list_meals(
    db: AsyncSession,
    ctx: AuthContext,
    *,
    q: str | None,
    meal_status: str,
    source_type: str | None,
    has_kid_fork: bool | None,
    tag: str | None,
) -> list[MealSummaryOut]:
    stmt = select(Meal).where(Meal.household_id == ctx.household_id)
    if meal_status != "all":
        stmt = stmt.where(Meal.status == meal_status)
    if source_type is not None:
        stmt = stmt.where(Meal.source_type == source_type)
    if has_kid_fork is True:
        stmt = stmt.where(Meal.kid_variation_notes.is_not(None), Meal.kid_variation_notes != "")
    elif has_kid_fork is False:
        stmt = stmt.where(or_(Meal.kid_variation_notes.is_(None), Meal.kid_variation_notes == ""))
    if q:
        escaped = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pattern = f"%{escaped}%"
        stmt = stmt.where(
            or_(
                Meal.title.ilike(pattern, escape="\\"),
                Meal.raw_input.ilike(pattern, escape="\\"),
                Meal.kid_variation_notes.ilike(pattern, escape="\\"),
            )
        )
    stmt = stmt.order_by(Meal.updated_at.desc(), Meal.title.asc())
    meals = list((await db.scalars(stmt)).all())
    if tag:
        meals = [meal for meal in meals if tag_matches(meal, tag)]
    counts = await count_children(db, meals)
    components_by_meal = await load_meal_components(db, meals)
    ingredients_by_meal = await load_meal_ingredients(db, meals)
    ingredient_texts, component_texts = await load_meal_safety_texts(db, meals)
    allergies = await load_household_allergies(db, ctx.household_id)
    people = await load_household_people_profiles(db, ctx.household_id)
    return [
        summary_out(
            meal,
            *counts.get(meal.id, (0, 0)),
            safety=assess_loaded_meal(
                meal,
                ingredient_texts.get(meal.id, []),
                component_texts.get(meal.id, []),
                allergies,
                people,
            ),
            recipe_summary=derive_recipe_summary(
                meal,
                components_by_meal.get(meal.id, []),
                ingredients_by_meal.get(meal.id, []),
            ),
        )
        for meal in meals
    ]


async def summaries_out(
    db: AsyncSession, ctx: AuthContext, meals: Sequence[Meal]
) -> list[MealSummaryOut]:
    counts = await count_children(db, meals)
    components_by_meal = await load_meal_components(db, meals)
    ingredients_by_meal = await load_meal_ingredients(db, meals)
    ingredient_texts, component_texts = await load_meal_safety_texts(db, meals)
    allergies = await load_household_allergies(db, ctx.household_id)
    people = await load_household_people_profiles(db, ctx.household_id)
    return [
        summary_out(
            meal,
            *counts.get(meal.id, (0, 0)),
            safety=assess_loaded_meal(
                meal,
                ingredient_texts.get(meal.id, []),
                component_texts.get(meal.id, []),
                allergies,
                people,
            ),
            recipe_summary=derive_recipe_summary(
                meal,
                components_by_meal.get(meal.id, []),
                ingredients_by_meal.get(meal.id, []),
            ),
        )
        for meal in meals
    ]


async def get_meal(db: AsyncSession, ctx: AuthContext, meal_id: uuid.UUID) -> Meal:
    meal = await db.scalar(
        select(Meal).where(Meal.id == meal_id, Meal.household_id == ctx.household_id)
    )
    if meal is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal not found")
    return meal


def build_meal(ctx: AuthContext, data: MealCreateRequest) -> Meal:
    source_type = data.source_type or ("recipe_url" if data.source_url else "text_casual")
    should_enrich = bool(
        data.auto_enrich and (data.raw_input or data.source_url) and data.ingredients is None
    )
    return Meal(
        household_id=ctx.household_id,
        title=derive_title(data.raw_input, data.source_url, data.title),
        source_type=source_type,
        source_url=data.source_url,
        raw_input=data.raw_input,
        prep_minutes=data.prep_minutes,
        cook_minutes=data.cook_minutes,
        pre_prep_notes=sanitize_pre_prep_notes(data.pre_prep_notes),
        kid_variation_notes=data.kid_variation_notes,
        tags=data.tags.model_dump() if data.tags is not None else empty_tags(),
        allergen_flags=data.allergen_flags or [],
        enrichment_status="pending" if should_enrich else "ready",
    )


def should_enrich(data: MealCreateRequest) -> bool:
    return bool(
        data.auto_enrich and (data.raw_input or data.source_url) and data.ingredients is None
    )


async def create_meal(db: AsyncSession, ctx: AuthContext, data: MealCreateRequest) -> Meal:
    await validate_ingredient_stores(db, ctx, data.ingredients)
    meal = build_meal(ctx, data)
    db.add(meal)
    await db.flush()
    if data.components:
        add_components(db, meal, data.components, ctx.household_id)
    if data.ingredients:
        add_ingredients(db, meal, data.ingredients, ctx.household_id)
    await refresh_meal_safety(db, meal)
    await db.commit()
    await db.refresh(meal)
    return meal


def bulk_entry_request(entry: str, auto_enrich: bool) -> MealCreateRequest:
    if is_probable_url(entry):
        return MealCreateRequest(source_url=entry, auto_enrich=auto_enrich)
    return MealCreateRequest(raw_input=entry, auto_enrich=auto_enrich)


async def bulk_create_meals(
    db: AsyncSession, ctx: AuthContext, data: MealBulkCreateRequest
) -> list[tuple[Meal, MealCreateRequest]]:
    created: list[tuple[Meal, MealCreateRequest]] = []
    for entry in data.entries:
        request = bulk_entry_request(entry, data.auto_enrich)
        meal = build_meal(ctx, request)
        apply_safety_metadata(meal, [], [])
        db.add(meal)
        created.append((meal, request))
    await db.commit()
    for meal, _ in created:
        await db.refresh(meal)
    return created


async def replace_components(
    db: AsyncSession, meal: Meal, components: Sequence[MealComponentIn], household_id: uuid.UUID
) -> None:
    await db.execute(
        delete(MealComponent).where(
            MealComponent.meal_id == meal.id, MealComponent.household_id == household_id
        )
    )
    add_components(db, meal, components, household_id)


async def replace_ingredients(
    db: AsyncSession, meal: Meal, ingredients: Sequence[MealIngredientIn], household_id: uuid.UUID
) -> None:
    await db.execute(
        delete(MealIngredient).where(
            MealIngredient.meal_id == meal.id, MealIngredient.household_id == household_id
        )
    )
    add_ingredients(db, meal, ingredients, household_id)


async def update_meal(
    db: AsyncSession, ctx: AuthContext, meal_id: uuid.UUID, data: MealUpdateRequest
) -> Meal:
    meal = await get_meal(db, ctx, meal_id)
    if data.ingredients is not None:
        await validate_ingredient_stores(db, ctx, data.ingredients)
    previous_title = meal.title
    previous_source_url = meal.source_url
    fields = data.model_fields_set
    for field in (
        "title",
        "raw_input",
        "source_url",
        "source_type",
        "prep_minutes",
        "cook_minutes",
        "pre_prep_notes",
        "kid_variation_notes",
        "status",
    ):
        if field in fields:
            value = getattr(data, field)
            if field == "pre_prep_notes":
                value = sanitize_pre_prep_notes(value)
            setattr(meal, field, value)
    if (
        "raw_input" in fields
        and meal.enrichment_skip_url_fetch
        and meal.source_type == "recipe_url"
        and (meal.raw_input or "").startswith("Clipped recipe:")
    ):
        _, clipped_prep_minutes, clipped_cook_minutes = parse_clipped_metadata(meal.raw_input or "")
        if "prep_minutes" not in fields:
            meal.prep_minutes = clipped_prep_minutes
        if "cook_minutes" not in fields:
            meal.cook_minutes = clipped_cook_minutes
    if "tags" in fields:
        meal.tags = data.tags.model_dump() if data.tags is not None else empty_tags()
    if "allergen_flags" in fields:
        meal.allergen_flags = data.allergen_flags or []
    recipe_details_replaced = False
    if "components" in fields and data.components is not None:
        await replace_components(db, meal, data.components, ctx.household_id)
        recipe_details_replaced = True
    if "ingredients" in fields and data.ingredients is not None:
        await replace_ingredients(db, meal, data.ingredients, ctx.household_id)
        recipe_details_replaced = True
    if recipe_details_replaced and "tags" not in fields:
        tags = dict(meal.tags or {})
        if tags.pop("summary", None) is not None:
            meal.tags = tags
    if meal.enrichment_status == "failed" and data.ingredients:
        meal.enrichment_status = "ready"
        meal.enrichment_error = None
    if (
        "source_url" in fields
        and meal.source_url != previous_source_url
        and meal.source_url is not None
    ):
        meal.enrichment_skip_url_fetch = False
    if ("title" in fields and meal.title != previous_title) or (
        "source_url" in fields and meal.source_url != previous_source_url
    ):
        meal.reference_recipes = []
    await refresh_meal_safety(db, meal)
    await db.commit()
    await db.refresh(meal)
    return meal


async def mark_pending_enrichment(
    db: AsyncSession,
    ctx: AuthContext,
    meal_id: uuid.UUID,
    *,
    pasted_text: str | None = None,
    title_only: bool = False,
) -> Meal:
    meal = await get_meal(db, ctx, meal_id)
    if pasted_text is not None:
        meal.raw_input = pasted_text
    if not title_only and not meal.raw_input and not meal.source_url:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "Meal needs raw input or a source URL to enrich"
        )
    meal.enrichment_status = "pending"
    meal.enrichment_error = None
    meal.enrichment_skip_url_fetch = (
        meal.enrichment_skip_url_fetch or pasted_text is not None or title_only
    )
    await db.commit()
    await db.refresh(meal)
    return meal


async def delete_meal(
    db: AsyncSession,
    ctx: AuthContext,
    meal_id: uuid.UUID,
    storage: "StorageProvider | None" = None,
) -> None:
    image_key = await db.scalar(
        select(Meal.image_storage_key).where(
            Meal.id == meal_id, Meal.household_id == ctx.household_id
        )
    )
    deleted = await db.scalar(
        delete(Meal)
        .where(Meal.id == meal_id, Meal.household_id == ctx.household_id)
        .returning(Meal.id)
    )
    if deleted is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal not found")
    if image_key and storage is not None:
        try:
            await storage.delete(image_key)
        except Exception:
            logger.warning("Failed to delete meal image %s", image_key)
    await db.commit()
