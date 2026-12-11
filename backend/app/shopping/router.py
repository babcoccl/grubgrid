import hashlib
import json
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.exports.base import ExportItem
from app.adapters.exports.instacart_idp import InstacartIDPError
from app.adapters.exports.search_links import build_item_search_url
from app.core.deps import (
    AuthContext,
    CartExportAdapterDep,
    CurrentContext,
    DbSession,
    DigitalCartProviderDep,
)
from app.deals.models import StoreDeal
from app.deals.service import current_week_start
from app.households.models import Household, HouseholdPerson, HouseholdStore
from app.meals.models import Meal, MealIngredient
from app.meals.safety import (
    assess_loaded_meal,
    load_household_allergies,
    load_household_people_profiles,
    load_meal_safety_texts,
)
from app.planner.models import MealPlan, MealPlanDayBreakfast, MealPlanDayLunch, MealPlanSlot
from app.routines.models import RoutineMealTemplate
from app.shopping.aggregator import (
    AggregatedItem,
    IngredientInput,
    aggregate_items,
    grocery_merge_key,
    normalize_unit,
)
from app.shopping.current_list import lock_shopping_list_week
from app.shopping.models import HouseholdProductLink, ShoppingList, ShoppingListItem
from app.shopping.normalizer import matches_pantry_on_hand
from app.shopping.product_links import (
    clear_product_link_dependents,
    upsert_household_product_link,
)
from app.shopping.schemas import (
    CurrentShoppingListResponse,
    DigitalCartLinkRequest,
    DigitalCartLinkResponse,
    MoveStoreItemsRequest,
    SaveProductLinkRequest,
    ShoppingItemCreateRequest,
    ShoppingItemUpdateRequest,
    ShoppingListCounts,
    ShoppingListExportResponse,
    ShoppingListGenerateRequest,
    ShoppingListItemOut,
    ShoppingListOut,
    ShoppingListUpdateRequest,
)
from app.staples.models import PantryStaple
from app.staples.schemas import canonicalize
from app.staples.service import verify_store_in_household

shopping_router = APIRouter(prefix="/shopping-lists", tags=["shopping"])

CATEGORY_ORDER = {
    name: index
    for index, name in enumerate(
        ("produce", "meat", "dairy", "bakery", "frozen", "pantry", "household", "other")
    )
}


def _completed_quantity_covers(
    old_quantity: float | None,
    old_unit: str | None,
    new_quantity: float | None,
    new_unit: str | None,
    old_quantity_display: str | None = None,
    new_quantity_display: str | None = None,
) -> bool:
    if old_unit != new_unit:
        return False
    if old_quantity is None or new_quantity is None:
        return old_quantity == new_quantity and old_quantity_display == new_quantity_display
    return new_quantity <= old_quantity


# Generic pack/cut adjectives ignored in deal token-subset matching.
_DEAL_GENERIC_TOKENS = {
    "assorted",
    "family",
    "value",
    "pack",
    "bone",
    "in",
    "center",
    "cut",
    "style",
    "select",
    "choice",
}


def _deal_tokens(name: str) -> set[str]:
    return {
        token
        for token in grocery_merge_key(name).split()
        if token and token not in _DEAL_GENERIC_TOKENS
    }


def _token_subset_match(deal_name: str, item_name: str) -> bool:
    deal_tokens = _deal_tokens(deal_name)
    item_tokens = _deal_tokens(item_name)
    if not deal_tokens or not item_tokens:
        return False
    shared = deal_tokens & item_tokens
    if not shared:
        return False
    if len(deal_tokens) <= len(item_tokens):
        shorter, longer = deal_tokens, item_tokens
    else:
        shorter, longer = item_tokens, deal_tokens
    if len(shorter) < 2 and len(longer) > 1:
        # Never match a single generic token ("sauce", "oil") against unrelated items.
        return False
    return shorter <= longer


async def _blocked_meal_ids(
    db: AsyncSession,
    ctx: AuthContext,
    meals: list[Meal],
    ingredient_rows: list[MealIngredient],
) -> set[uuid.UUID]:
    if not meals:
        return set()
    ingredient_texts, component_texts = await load_meal_safety_texts(db, meals, ingredient_rows)
    household_allergies = await load_household_allergies(db, ctx.household_id)
    people = await load_household_people_profiles(db, ctx.household_id)
    return {
        meal.id
        for meal in meals
        if assess_loaded_meal(
            meal,
            ingredient_texts.get(meal.id, []),
            component_texts.get(meal.id, []),
            household_allergies,
            people,
        ).status
        == "blocked_allergen"
    }


def _match_deal_for_item(
    item: AggregatedItem,
    deals: list[StoreDeal],
    slot_deal_ids_by_meal: dict[uuid.UUID, set[str]],
    plan_matched_deal_ids: set[str],
) -> StoreDeal | None:
    """Three-tier deterministic deal match: meal-linked plan deals first (exact,
    then merge-key, then safe token-subset), then merge-key across all deals."""
    canonical = item.canonical_name
    merge_key = grocery_merge_key(canonical)
    meal_linked_ids: set[str] = set()
    for meal_id in item.source_meal_ids:
        meal_linked_ids.update(slot_deal_ids_by_meal.get(uuid.UUID(str(meal_id)), set()))

    def exact_or_key(candidates: list[StoreDeal]) -> StoreDeal | None:
        for deal in candidates:
            if deal.normalized_ingredient == canonical:
                return deal
        for deal in candidates:
            if grocery_merge_key(deal.normalized_ingredient) == merge_key:
                return deal
        return None

    meal_linked = [deal for deal in deals if str(deal.id) in meal_linked_ids]
    hit = exact_or_key(meal_linked)
    if hit is not None:
        return hit
    for deal in meal_linked:
        if _token_subset_match(deal.normalized_ingredient, canonical):
            return deal
    plan_matched = [deal for deal in deals if str(deal.id) in plan_matched_deal_ids]
    hit = exact_or_key(plan_matched)
    if hit is not None:
        return hit
    return exact_or_key(deals)


async def _week(db: AsyncSession, ctx: AuthContext, requested: date | None) -> date:
    tz = (
        await db.scalar(select(Household.timezone).where(Household.id == ctx.household_id))
        or "America/New_York"
    )
    return current_week_start(tz, requested)


async def _get_list(db: AsyncSession, ctx: AuthContext, list_id: uuid.UUID) -> ShoppingList:
    obj = await db.scalar(
        select(ShoppingList).where(
            ShoppingList.id == list_id,
            ShoppingList.household_id == ctx.household_id,
        )
    )
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Shopping list not found")
    return obj


def _store_for(
    stores: dict[uuid.UUID, HouseholdStore], store_id: uuid.UUID | None
) -> HouseholdStore | None:
    return stores.get(store_id) if store_id is not None else None


def resolve_household_product_link(
    links_by_key: dict[tuple[str, uuid.UUID | None], tuple[str, str | None]],
    canonical_name: str,
    store_id: uuid.UUID | None,
) -> tuple[str | None, str | None]:
    merge_key = grocery_merge_key(canonical_name)
    keys_by_store: list[str] = []
    if store_id is not None:
        keys_by_store = [canonical_name, merge_key]
    for candidate in keys_by_store:
        hit = links_by_key.get((candidate, store_id))
        if hit is not None:
            return hit
    for candidate in (canonical_name, merge_key):
        hit = links_by_key.get((candidate, None))
        if hit is not None:
            return hit
    return (None, None)


async def load_product_links_map(
    db: AsyncSession, ctx: AuthContext
) -> dict[tuple[str, uuid.UUID | None], tuple[str, str | None]]:
    rows = list(
        (
            await db.scalars(
                select(HouseholdProductLink).where(
                    HouseholdProductLink.household_id == ctx.household_id
                )
            )
        ).all()
    )
    exact = {
        (row.canonical_name, row.store_id): (row.product_url, row.product_label) for row in rows
    }
    merged = dict(exact)
    for row in rows:
        merged.setdefault(
            (grocery_merge_key(row.canonical_name), row.store_id),
            (row.product_url, row.product_label),
        )
    return merged


async def _hydrate(db: AsyncSession, ctx: AuthContext, shopping: ShoppingList) -> ShoppingListOut:
    rows = list(
        (
            await db.scalars(
                select(ShoppingListItem).where(
                    ShoppingListItem.shopping_list_id == shopping.id,
                    ShoppingListItem.household_id == ctx.household_id,
                )
            )
        ).all()
    )
    stores = {
        store.id: store
        for store in (
            await db.scalars(
                select(HouseholdStore).where(HouseholdStore.household_id == ctx.household_id)
            )
        ).all()
    }
    pantry_on_hand = set(
        (
            await db.scalars(
                select(PantryStaple.canonical_name).where(
                    PantryStaple.household_id == ctx.household_id,
                    PantryStaple.is_active.is_(True),
                    PantryStaple.stock_mode == "always_on_hand",
                )
            )
        ).all()
    )
    meal_ids = {uuid.UUID(str(mid)) for row in rows for mid in (row.source_meal_ids or [])}
    meals = (
        {
            meal.id: meal
            for meal in (
                await db.scalars(
                    select(Meal).where(
                        Meal.household_id == ctx.household_id,
                        Meal.id.in_(meal_ids),
                    )
                )
            ).all()
        }
        if meal_ids
        else {}
    )

    def key(row: ShoppingListItem) -> tuple[object, ...]:
        store = _store_for(stores, row.store_id)
        return (
            0 if store and store.is_primary_curbside else 1,
            store.sort_order if store else 999,
            store.name if store else "",
            CATEGORY_ORDER.get(row.category, 99),
            row.display_name.lower(),
        )

    rows.sort(key=key)
    items: list[ShoppingListItemOut] = []
    for row in rows:
        store = _store_for(stores, row.store_id)
        search_url = build_item_search_url(
            row.display_name,
            store.search_url_template if store else None,
            row.preferred_product_url,
        )
        row_meal_ids = [uuid.UUID(str(value)) for value in row.source_meal_ids or []]
        items.append(
            ShoppingListItemOut(
                id=row.id,
                store_id=row.store_id,
                store_name=store.name if store else None,
                store_slug=store.chain_slug if store else None,
                is_primary_curbside=bool(store and store.is_primary_curbside),
                store_search_url=search_url,
                canonical_name=row.canonical_name,
                display_name=row.display_name,
                quantity=float(row.quantity) if row.quantity is not None else None,
                unit=row.unit,
                quantity_display=row.quantity_display,
                category=row.category,
                source_type=row.source_type,
                source_meal_ids=row_meal_ids,
                source_meal_titles=[meals[mid].title for mid in row_meal_ids if mid in meals],
                source_routine_titles=[str(title) for title in row.source_routine_titles or []],
                deal_badge=row.deal_badge,
                status=row.status,
                in_pantry=matches_pantry_on_hand(row.canonical_name, pantry_on_hand),
                preferred_product_url=row.preferred_product_url,
                preferred_product_label=row.preferred_product_label,
                sort_order=row.sort_order,
            )
        )
    counts = {
        value: sum(row.status == value for row in rows)
        for value in ("needed", "have_at_home", "in_cart", "purchased")
    }
    return ShoppingListOut(
        id=shopping.id,
        meal_plan_id=shopping.meal_plan_id,
        title=shopping.title,
        week_start_date=shopping.week_start_date,
        status=shopping.status,
        created_at=shopping.created_at,
        updated_at=shopping.updated_at,
        items=items,
        counts=ShoppingListCounts(**counts, total=len(rows)),
    )


async def _enrichment_status_counts(
    db: AsyncSession, ctx: AuthContext, week: date
) -> dict[str, int]:
    rows = (
        await db.execute(
            select(Meal.enrichment_status, func.count(func.distinct(Meal.id)))
            .select_from(Meal)
            .join(MealPlanSlot, MealPlanSlot.meal_id == Meal.id)
            .join(MealPlan, MealPlan.id == MealPlanSlot.meal_plan_id)
            .where(
                Meal.household_id == ctx.household_id,
                MealPlanSlot.household_id == ctx.household_id,
                MealPlan.household_id == ctx.household_id,
                MealPlan.week_start_date == week,
                Meal.enrichment_status.in_(["pending", "failed"]),
            )
            .group_by(Meal.enrichment_status)
        )
    ).all()
    return {str(status): int(count) for status, count in rows}


@shopping_router.get("/current")
async def current(
    ctx: CurrentContext,
    db: DbSession,
    week_start: Annotated[date | None, Query()] = None,
) -> CurrentShoppingListResponse:
    week = await _week(db, ctx, week_start)
    shopping = await db.scalar(
        select(ShoppingList)
        .where(
            ShoppingList.household_id == ctx.household_id,
            ShoppingList.week_start_date == week,
        )
        .order_by(
            ShoppingList.meal_plan_id.is_not(None).desc(),
            ShoppingList.created_at.desc(),
        )
    )
    enrichment_counts = await _enrichment_status_counts(db, ctx, week)
    return CurrentShoppingListResponse(
        week_start_date=week,
        shopping_list=await _hydrate(db, ctx, shopping) if shopping else None,
        pending_enrichment_count=enrichment_counts.get("pending", 0),
        failed_enrichment_count=enrichment_counts.get("failed", 0),
    )


@shopping_router.post("/generate", status_code=status.HTTP_201_CREATED)
async def generate(
    data: ShoppingListGenerateRequest, ctx: CurrentContext, db: DbSession
) -> ShoppingListOut:
    week = await _week(db, ctx, data.week_start_date)
    # Serialize first-time creation of this week's list across concurrent sessions
    # (see current_list.lock_shopping_list_week; dedicated partial unique index
    # planned in Phase 4 / migration 0016 as belt-and-suspenders enforcement).
    await lock_shopping_list_week(db, ctx, week)
    stmt = select(MealPlan).where(MealPlan.household_id == ctx.household_id)
    if data.meal_plan_id is not None:
        stmt = stmt.where(MealPlan.id == data.meal_plan_id)
    else:
        stmt = stmt.where(MealPlan.week_start_date == week)
    plan = await db.scalar(stmt)
    if plan is None and not data.allow_staples_only:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            "Generate a meal plan for this week before building a shopping list.",
        )
    if plan is not None:
        enrichment_counts = await _enrichment_status_counts(db, ctx, plan.week_start_date)
        breakfast_enrichment_rows = (
            await db.execute(
                select(Meal.enrichment_status, func.count())
                .join(MealPlanDayBreakfast, MealPlanDayBreakfast.meal_id == Meal.id)
                .where(
                    Meal.household_id == ctx.household_id,
                    MealPlanDayBreakfast.household_id == ctx.household_id,
                    MealPlanDayBreakfast.meal_plan_id == plan.id,
                    MealPlanDayBreakfast.mode == "prepared_meal",
                    Meal.enrichment_status.in_(["pending", "failed"]),
                )
                .group_by(Meal.enrichment_status)
            )
        ).all()
        for breakfast_status, breakfast_count in breakfast_enrichment_rows:
            key = str(breakfast_status)
            enrichment_counts[key] = enrichment_counts.get(key, 0) + int(breakfast_count)
        if enrichment_counts.get("pending", 0) > 0:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "Wait for planned meal recipe preparation to finish before refreshing "
                "the shopping list.",
            )
        if enrichment_counts.get("failed", 0) > 0:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "Resolve failed planned meal recipe preparation before refreshing "
                "the shopping list.",
            )
    slots = (
        list(
            (
                await db.scalars(
                    select(MealPlanSlot).where(
                        MealPlanSlot.household_id == ctx.household_id,
                        MealPlanSlot.meal_plan_id == plan.id,
                        MealPlanSlot.slot_type == "planned_meal",
                        MealPlanSlot.meal_id.is_not(None),
                    )
                )
            ).all()
        )
        if plan is not None
        else []
    )
    breakfast_rows: list[MealPlanDayBreakfast] = []
    prepared_breakfast_meal_ids: list[uuid.UUID] = []
    if plan is not None:
        breakfast_rows = list(
            (
                await db.scalars(
                    select(MealPlanDayBreakfast).where(
                        MealPlanDayBreakfast.household_id == ctx.household_id,
                        MealPlanDayBreakfast.meal_plan_id == plan.id,
                    )
                )
            ).all()
        )
        prepared_breakfast_meal_ids = [
            row.meal_id
            for row in breakfast_rows
            if row.mode == "prepared_meal" and row.meal_id is not None
        ]
    slot_meal_ids = {slot.meal_id for slot in slots if slot.meal_id is not None}
    meal_ids = slot_meal_ids | set(prepared_breakfast_meal_ids)
    meals = (
        list(
            (
                await db.scalars(
                    select(Meal).where(
                        Meal.household_id == ctx.household_id,
                        Meal.id.in_(list(meal_ids)),
                    )
                )
            ).all()
        )
        if meal_ids
        else []
    )
    meals_by_id = {meal.id: meal for meal in meals}
    ingredient_rows = (
        list(
            (
                await db.scalars(
                    select(MealIngredient)
                    .where(
                        MealIngredient.household_id == ctx.household_id,
                        MealIngredient.meal_id.in_(list(meal_ids)),
                    )
                    .order_by(MealIngredient.sort_order)
                )
            ).all()
        )
        if meal_ids
        else []
    )
    ingredients_by_meal: dict[uuid.UUID, list[MealIngredient]] = {}
    for ingredient in ingredient_rows:
        ingredients_by_meal.setdefault(ingredient.meal_id, []).append(ingredient)
    blocked_meal_ids = await _blocked_meal_ids(db, ctx, meals, ingredient_rows)
    if blocked_meal_ids:
        blocked_titles = sorted({meals_by_id[meal_id].title for meal_id in blocked_meal_ids})
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Replace allergy-blocked planned meals before building the shopping list: "
            + ", ".join(blocked_titles),
        )
    if plan is None:
        existing = await db.scalar(
            select(ShoppingList)
            .where(
                ShoppingList.household_id == ctx.household_id,
                ShoppingList.week_start_date == week,
                ShoppingList.meal_plan_id.is_(None),
            )
            .with_for_update()
        )
        list_week = week
    else:
        list_week = plan.week_start_date
        existing = await db.scalar(
            select(ShoppingList)
            .where(
                ShoppingList.household_id == ctx.household_id,
                ShoppingList.meal_plan_id == plan.id,
            )
            .with_for_update()
        )
        if existing is None:
            existing = await db.scalar(
                select(ShoppingList)
                .where(
                    ShoppingList.household_id == ctx.household_id,
                    ShoppingList.week_start_date == list_week,
                    ShoppingList.meal_plan_id.is_(None),
                )
                .with_for_update()
            )
            if existing is not None:
                existing.meal_plan_id = plan.id
                await db.flush()
    if existing is None:
        existing = ShoppingList(
            household_id=ctx.household_id,
            meal_plan_id=plan.id if plan else None,
            title="Weekly Shopping List",
            week_start_date=list_week,
            status="draft",
        )
        db.add(existing)
        await db.flush()
    old = list(
        (
            await db.scalars(
                select(ShoppingListItem).where(
                    ShoppingListItem.shopping_list_id == existing.id,
                    ShoppingListItem.household_id == ctx.household_id,
                )
            )
        ).all()
    )
    preserved = {
        grocery_merge_key(row.canonical_name): (
            row.status,
            row.store_id,
            float(row.quantity) if row.quantity is not None else None,
            row.unit,
            row.quantity_display,
            row.preferred_product_url,
            row.preferred_product_label,
            row.deal_badge,
        )
        for row in old
        if row.source_type != "manual"
    }
    manual_canonicals = {
        grocery_merge_key(row.canonical_name) for row in old if row.source_type == "manual"
    }
    await db.execute(
        delete(ShoppingListItem).where(
            ShoppingListItem.shopping_list_id == existing.id,
            ShoppingListItem.household_id == ctx.household_id,
            ShoppingListItem.source_type != "manual",
        )
    )
    slot_counts: dict[uuid.UUID, int] = {}
    plan_matched_deal_ids: set[str] = set()
    slot_deal_ids_by_meal: dict[uuid.UUID, set[str]] = {}
    for slot in slots:
        if slot.meal_id is not None:
            slot_counts[slot.meal_id] = slot_counts.get(slot.meal_id, 0) + 1
            slot_deal_ids_by_meal.setdefault(slot.meal_id, set()).update(
                str(deal_id) for deal_id in slot.matched_deal_ids or []
            )
        plan_matched_deal_ids.update(str(deal_id) for deal_id in slot.matched_deal_ids or [])
    inputs: list[IngredientInput] = []
    for meal in meals:
        if meal.id not in slot_counts:
            continue
        ingredients = ingredients_by_meal.get(meal.id, [])
        inputs.extend(
            IngredientInput(
                canonical_name=ingredient.canonical_name,
                display_name=ingredient.display_name,
                quantity=float(ingredient.quantity) if ingredient.quantity is not None else None,
                unit=ingredient.unit,
                category=ingredient.category,
                source_type="meal",
                meal_id=meal.id,
                default_store_id=ingredient.default_store_id,
            )
            for ingredient in ingredients
            if data.include_optional_ingredients or not ingredient.is_optional
            for _ in range(slot_counts[meal.id])
        )
    pantry_on_hand = set(
        (
            await db.scalars(
                select(PantryStaple.canonical_name).where(
                    PantryStaple.household_id == ctx.household_id,
                    PantryStaple.is_active.is_(True),
                    PantryStaple.stock_mode == "always_on_hand",
                )
            )
        ).all()
    )
    if data.include_staples:
        staples = (
            await db.scalars(
                select(PantryStaple).where(
                    PantryStaple.household_id == ctx.household_id,
                    PantryStaple.is_active.is_(True),
                    PantryStaple.stock_mode == "buy_regularly",
                    PantryStaple.cadence.in_(data.staple_cadences),
                )
            )
        ).all()
        inputs.extend(
            IngredientInput(
                canonical_name=staple.canonical_name,
                display_name=staple.display_name,
                quantity=(
                    float(staple.default_quantity) if staple.default_quantity is not None else None
                ),
                unit=staple.default_unit,
                category=staple.category,
                source_type="staple",
                meal_id=None,
                default_store_id=staple.default_store_id,
                preferred_product_url=staple.preferred_product_url,
            )
            for staple in staples
        )
    # Prepared breakfast meals (Phase 4A): merge their ingredients once per week.
    lunch_overrides: dict[tuple[int, uuid.UUID | None], str] = {}
    if plan is not None:
        lunch_rows = list(
            (
                await db.scalars(
                    select(MealPlanDayLunch).where(
                        MealPlanDayLunch.household_id == ctx.household_id,
                        MealPlanDayLunch.meal_plan_id == plan.id,
                    )
                )
            ).all()
        )
        lunch_overrides = {(row.day_of_week, row.person_id): row.mode for row in lunch_rows}
    for breakfast_meal_id in prepared_breakfast_meal_ids:
        breakfast_meal = meals_by_id.get(breakfast_meal_id)
        if breakfast_meal is None:
            continue
        ingredients = ingredients_by_meal.get(breakfast_meal.id, [])
        inputs.extend(
            IngredientInput(
                canonical_name=ingredient.canonical_name,
                display_name=ingredient.display_name,
                quantity=float(ingredient.quantity) if ingredient.quantity is not None else None,
                unit=ingredient.unit,
                category=ingredient.category,
                source_type="meal",
                meal_id=breakfast_meal.id,
                default_store_id=ingredient.default_store_id,
            )
            for ingredient in ingredients
            if data.include_optional_ingredients or not ingredient.is_optional
        )
    breakfast_skip_days = {
        row.day_of_week
        for row in breakfast_rows
        if row.mode == "skip" or (row.mode == "prepared_meal" and row.meal_id is not None)
    }

    kid_ids: list[uuid.UUID] = []
    if plan is not None and lunch_overrides:
        kid_ids = list(
            (
                await db.scalars(
                    select(HouseholdPerson.id).where(
                        HouseholdPerson.household_id == ctx.household_id,
                        HouseholdPerson.is_active.is_(True),
                        HouseholdPerson.role == "kid",
                    )
                )
            ).all()
        )

    def _lunch_mode(day: int, person_id: uuid.UUID | None) -> str:
        if person_id is not None:
            if (day, person_id) in lunch_overrides:
                return lunch_overrides[(day, person_id)]
            if (day, None) in lunch_overrides:
                return lunch_overrides[(day, None)]
            return "pack"
        # Household-wide routine: every kid defaults to "pack" unless explicitly
        # flipped, so one child buying school lunch never drops a sibling's
        # packed-lunch groceries for that day.
        if kid_ids:
            modes = [
                lunch_overrides.get((day, kid_id)) or lunch_overrides.get((day, None)) or "pack"
                for kid_id in kid_ids
            ]
            if "pack" in modes:
                return "pack"
            if "school_plus_snacks" in modes:
                return "school_plus_snacks"
            return "off"
        if (day, None) in lunch_overrides:
            return lunch_overrides[(day, None)]
        return "pack"

    if data.include_routines:
        routine_templates = list(
            (
                await db.scalars(
                    select(RoutineMealTemplate).where(
                        RoutineMealTemplate.household_id == ctx.household_id,
                        RoutineMealTemplate.is_active.is_(True),
                    )
                )
            ).all()
        )
        for template in routine_templates:
            active_days = [int(day) for day in template.active_days or []]
            if template.period == "school_lunch":
                pack_days = 0
                snack_days = 0
                for day in active_days:
                    mode = _lunch_mode(day, template.person_id)
                    if mode == "pack":
                        pack_days += 1
                        snack_days += 1
                    elif mode == "school_plus_snacks":
                        snack_days += 1
                for routine_item in template.items:
                    effective_days = snack_days if routine_item.item_role == "snack" else pack_days
                    if effective_days == 0:
                        continue
                    quantity = (
                        float(Decimal(str(routine_item.quantity)) * effective_days)
                        if routine_item.per_occurrence and routine_item.quantity is not None
                        else float(routine_item.quantity)
                        if routine_item.quantity is not None
                        else None
                    )
                    inputs.append(
                        IngredientInput(
                            canonical_name=routine_item.canonical_name,
                            display_name=routine_item.display_name,
                            quantity=quantity,
                            unit=routine_item.unit,
                            category=routine_item.category,
                            source_type="routine",
                            default_store_id=routine_item.default_store_id,
                            routine_title=template.title,
                        )
                    )
                continue
            if template.period == "breakfast" and breakfast_skip_days:
                effective_active_days = [
                    day for day in active_days if day not in breakfast_skip_days
                ]
            else:
                effective_active_days = active_days
            active_day_count = len(effective_active_days)
            for routine_item in template.items:
                if routine_item.per_occurrence and active_day_count == 0:
                    continue
                quantity = (
                    float(Decimal(str(routine_item.quantity)) * max(1, active_day_count))
                    if routine_item.per_occurrence and routine_item.quantity is not None
                    else float(routine_item.quantity)
                    if routine_item.quantity is not None
                    else None
                )
                inputs.append(
                    IngredientInput(
                        canonical_name=routine_item.canonical_name,
                        display_name=routine_item.display_name,
                        quantity=quantity,
                        unit=routine_item.unit,
                        category=routine_item.category,
                        source_type="routine",
                        default_store_id=routine_item.default_store_id,
                        routine_title=template.title,
                    )
                )
    aggregated = aggregate_items(inputs)
    stores = list(
        (
            await db.scalars(
                select(HouseholdStore).where(HouseholdStore.household_id == ctx.household_id)
            )
        ).all()
    )
    store_names = {store.id: store.name for store in stores}
    primary = next((store.id for store in stores if store.is_primary_curbside), None)
    deals = list(
        (
            await db.scalars(
                select(StoreDeal).where(
                    StoreDeal.household_id == ctx.household_id,
                    StoreDeal.week_start_date == list_week,
                )
            )
        ).all()
    )
    deals.sort(
        key=lambda deal: (
            str(deal.id) in plan_matched_deal_ids,
            deal.is_featured,
            deal.updated_at,
        ),
        reverse=True,
    )
    links_by_key = await load_product_links_map(db, ctx)
    for item in aggregated:
        item_merge_key = grocery_merge_key(item.canonical_name)
        if item_merge_key in manual_canonicals:
            # Manually stocked-up items (e.g. deal add-to-list) survive refresh as-is;
            # regenerating a second row for the same grocery would duplicate them.
            continue
        deal = _match_deal_for_item(item, deals, slot_deal_ids_by_meal, plan_matched_deal_ids)
        deal_is_plan_matched = deal is not None and str(deal.id) in plan_matched_deal_ids
        auto_store_id: uuid.UUID | None
        if deal_is_plan_matched and deal is not None:
            # Plan-matched deals route their items to the deal's vendor store
            # (e.g. Shaw's) so deal-driven groceries segment under that vendor.
            auto_store_id = deal.store_id
        else:
            auto_store_id = item.default_store_id or (deal.store_id if deal else primary)
        old_preferred_product_url = None
        old_preferred_product_label = None
        if item_merge_key in preserved:
            # Surviving items keep their exact prior store assignment,
            # including an explicit Unassigned (None) selection.
            (
                old_status,
                store_id,
                old_quantity,
                old_unit,
                old_quantity_display,
                old_preferred_product_url,
                old_preferred_product_label,
                old_deal_badge,
            ) = preserved[item_merge_key]
            preserved_store_id = store_id
            if deal_is_plan_matched and deal is not None and deal.store_id != store_id:
                deal_store_name = store_names.get(deal.store_id, "")

                # A badge naming the deal's own store is the same deal lineage even
                # when a flyer refresh changed the price text — the shopper may have
                # moved that item deliberately, so the assignment is preserved. Only
                # badges auto-assigned from a *different* store's deal are stale.
                def _badge_store_name(badge: str) -> str | None:
                    # Longest match wins so "Walmart Supercenter ..." is not
                    # mistaken for a "Walmart" badge.
                    matches = [
                        name
                        for name in store_names.values()
                        if name and badge.startswith(f"{name} ")
                    ]
                    return max(matches, key=len) if matches else None

                same_lineage_badge = (
                    old_deal_badge is not None
                    and _badge_store_name(old_deal_badge) == deal_store_name
                )
                stale_auto_badge = old_deal_badge is not None and not same_lineage_badge
                if (old_deal_badge is None and store_id == primary) or stale_auto_badge:
                    # Previously auto-defaulted (no sale, or a deal that no longer
                    # matches); a new plan-matched deal now routes it to the deal's
                    # vendor.
                    store_id = deal.store_id
            if old_status in {"have_at_home", "purchased"} and not _completed_quantity_covers(
                old_quantity,
                old_unit,
                item.quantity,
                item.unit,
                old_quantity_display,
                item.quantity_display,
            ):
                old_status = "needed"
        else:
            old_status, store_id = "needed", auto_store_id
            if item.purely_meal_sourced and matches_pantry_on_hand(
                item.canonical_name, pantry_on_hand
            ):
                # Pantry staple already on hand: auto-check on first creation only.
                # A user flip back to "needed" is preserved via `preserved` above.
                old_status = "have_at_home"
            preserved_store_id = store_id
        if store_id != preserved_store_id:
            # Re-routed to a different vendor: the previous row's saved product
            # link points at the former retailer and must not carry over.
            old_preferred_product_url = None
            old_preferred_product_label = None
        badge = None
        if deal is not None:
            badge = f"{store_names.get(deal.store_id, '')} {deal.sale_price_text}"[:160]
        link_url, link_label = resolve_household_product_link(
            links_by_key, item.canonical_name, store_id
        )
        db.add(
            ShoppingListItem(
                household_id=ctx.household_id,
                shopping_list_id=existing.id,
                store_id=store_id,
                canonical_name=item.canonical_name,
                display_name=item.display_name,
                quantity=item.quantity,
                unit=item.unit,
                quantity_display=item.quantity_display,
                category=item.category,
                source_type=item.source_type,
                source_meal_ids=[str(value) for value in item.source_meal_ids],
                source_routine_titles=item.source_routine_titles,
                deal_badge=badge,
                status=old_status,
                preferred_product_url=link_url
                or item.preferred_product_url
                or old_preferred_product_url,
                preferred_product_label=(link_label if link_url else old_preferred_product_label),
            )
        )
    await db.commit()
    await db.refresh(existing)
    return await _hydrate(db, ctx, existing)


@shopping_router.patch("/{list_id}")
async def update_list(
    list_id: uuid.UUID, data: ShoppingListUpdateRequest, ctx: CurrentContext, db: DbSession
) -> ShoppingListOut:
    obj = await _get_list(db, ctx, list_id)
    for field in data.model_fields_set:
        setattr(obj, field, getattr(data, field))
    await db.commit()
    await db.refresh(obj)
    return await _hydrate(db, ctx, obj)


async def _item_out(
    db: AsyncSession, ctx: AuthContext, shopping: ShoppingList, item_id: uuid.UUID
) -> ShoppingListItemOut:
    out = await _hydrate(db, ctx, shopping)
    return next(item for item in out.items if item.id == item_id)


@shopping_router.post("/{list_id}/move-store-items")
async def move_store_items(
    list_id: uuid.UUID, data: MoveStoreItemsRequest, ctx: CurrentContext, db: DbSession
) -> ShoppingListOut:
    shopping = await _get_list(db, ctx, list_id)
    if data.from_store_id == data.to_store_id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Source and target stores must differ")
    for store_id in (data.from_store_id, data.to_store_id):
        store = await db.scalar(
            select(HouseholdStore).where(
                HouseholdStore.id == store_id,
                HouseholdStore.household_id == ctx.household_id,
            )
        )
        if store is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Store not found")
    rows = list(
        (
            await db.scalars(
                select(ShoppingListItem).where(
                    ShoppingListItem.shopping_list_id == shopping.id,
                    ShoppingListItem.household_id == ctx.household_id,
                    ShoppingListItem.store_id == data.from_store_id,
                    ShoppingListItem.status.in_(data.statuses),
                )
            )
        ).all()
    )
    links_by_key = await load_product_links_map(db, ctx)
    for row in rows:
        row.store_id = data.to_store_id
        link_url, link_label = resolve_household_product_link(
            links_by_key, row.canonical_name, data.to_store_id
        )
        row.preferred_product_url = link_url
        row.preferred_product_label = link_label if link_url else None
    await db.commit()
    return await _hydrate(db, ctx, shopping)


@shopping_router.post("/{list_id}/items", status_code=status.HTTP_201_CREATED)
async def add_item(
    list_id: uuid.UUID, data: ShoppingItemCreateRequest, ctx: CurrentContext, db: DbSession
) -> ShoppingListItemOut:
    shopping = await _get_list(db, ctx, list_id)
    if data.store_id is not None:
        await verify_store_in_household(db, ctx, data.store_id)
    canonical = canonicalize(data.display_name)
    links_by_key = await load_product_links_map(db, ctx)
    link_url, link_label = resolve_household_product_link(links_by_key, canonical, data.store_id)
    row = ShoppingListItem(
        household_id=ctx.household_id,
        shopping_list_id=shopping.id,
        store_id=data.store_id,
        canonical_name=canonical,
        display_name=data.display_name,
        quantity=data.quantity,
        unit=normalize_unit(data.unit),
        category=data.category,
        source_type="manual",
        source_meal_ids=[],
        preferred_product_url=link_url,
        preferred_product_label=link_label if link_url else None,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return await _item_out(db, ctx, shopping, row.id)


@shopping_router.patch("/{list_id}/items/{item_id}")
async def update_item(
    list_id: uuid.UUID,
    item_id: uuid.UUID,
    data: ShoppingItemUpdateRequest,
    ctx: CurrentContext,
    db: DbSession,
) -> ShoppingListItemOut:
    shopping = await _get_list(db, ctx, list_id)
    row = await db.scalar(
        select(ShoppingListItem).where(
            ShoppingListItem.id == item_id,
            ShoppingListItem.shopping_list_id == shopping.id,
            ShoppingListItem.household_id == ctx.household_id,
        )
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Shopping item not found")
    if "store_id" in data.model_fields_set and data.store_id is not None:
        await verify_store_in_household(db, ctx, data.store_id)
    for field in data.model_fields_set:
        if field == "unit":
            row.unit = normalize_unit(data.unit)
        else:
            setattr(row, field, getattr(data, field))
    if "display_name" in data.model_fields_set:
        row.canonical_name = canonicalize(data.display_name or "")
    if "store_id" in data.model_fields_set or "display_name" in data.model_fields_set:
        links_by_key = await load_product_links_map(db, ctx)
        link_url, link_label = resolve_household_product_link(
            links_by_key, row.canonical_name, row.store_id
        )
        row.preferred_product_url = link_url
        row.preferred_product_label = link_label if link_url else None
    await db.commit()
    return await _item_out(db, ctx, shopping, row.id)


@shopping_router.post("/{list_id}/items/{item_id}/product-link")
async def save_product_link(
    list_id: uuid.UUID,
    item_id: uuid.UUID,
    data: SaveProductLinkRequest,
    ctx: CurrentContext,
    db: DbSession,
) -> ShoppingListItemOut:
    shopping = await _get_list(db, ctx, list_id)
    row = await db.scalar(
        select(ShoppingListItem).where(
            ShoppingListItem.id == item_id,
            ShoppingListItem.shopping_list_id == shopping.id,
            ShoppingListItem.household_id == ctx.household_id,
        )
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Shopping item not found")
    row.preferred_product_url = data.preferred_product_url
    row.preferred_product_label = data.product_label.strip() if data.product_label else None
    if data.mark_in_cart:
        row.status = "in_cart"
    if data.save_to_household:
        await upsert_household_product_link(
            db,
            ctx,
            canonical=row.canonical_name,
            store_id=row.store_id,
            product_url=data.preferred_product_url,
            product_label=data.product_label,
            notes=data.notes,
        )
    if data.save_to_staple:
        staples = list(
            (
                await db.scalars(
                    select(PantryStaple).where(
                        PantryStaple.household_id == ctx.household_id,
                        PantryStaple.canonical_name == row.canonical_name,
                    )
                )
            ).all()
        )
        for staple in staples:
            staple.preferred_product_url = data.preferred_product_url
    await db.commit()
    return await _item_out(db, ctx, shopping, row.id)


@shopping_router.delete("/{list_id}/items/{item_id}/product-link")
async def clear_product_link(
    list_id: uuid.UUID,
    item_id: uuid.UUID,
    ctx: CurrentContext,
    db: DbSession,
    remove_from_household: bool = False,
) -> ShoppingListItemOut:
    shopping = await _get_list(db, ctx, list_id)
    row = await db.scalar(
        select(ShoppingListItem).where(
            ShoppingListItem.id == item_id,
            ShoppingListItem.shopping_list_id == shopping.id,
            ShoppingListItem.household_id == ctx.household_id,
        )
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Shopping item not found")
    row.preferred_product_url = None
    row.preferred_product_label = None
    if remove_from_household:
        stmt = select(HouseholdProductLink).where(
            HouseholdProductLink.household_id == ctx.household_id,
        )
        if row.store_id is None:
            stmt = stmt.where(HouseholdProductLink.store_id.is_(None))
        else:
            stmt = stmt.where(HouseholdProductLink.store_id == row.store_id)
        merge_key = grocery_merge_key(row.canonical_name)
        candidates = list((await db.scalars(stmt)).all())
        link = next(
            (
                candidate
                for candidate in candidates
                if candidate.canonical_name == row.canonical_name
            ),
            None,
        )
        if link is None:
            link = next(
                (
                    candidate
                    for candidate in candidates
                    if grocery_merge_key(candidate.canonical_name) == merge_key
                ),
                None,
            )
        if link is not None:
            await clear_product_link_dependents(
                db,
                ctx,
                canonical=link.canonical_name,
                store_id=row.store_id,
                product_url=link.product_url,
            )
            await db.delete(link)
    await db.commit()
    return await _item_out(db, ctx, shopping, row.id)


@shopping_router.delete("/{list_id}/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_item(
    list_id: uuid.UUID, item_id: uuid.UUID, ctx: CurrentContext, db: DbSession
) -> None:
    shopping = await _get_list(db, ctx, list_id)
    row = await db.scalar(
        select(ShoppingListItem.id).where(
            ShoppingListItem.id == item_id,
            ShoppingListItem.shopping_list_id == shopping.id,
            ShoppingListItem.household_id == ctx.household_id,
        )
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Shopping item not found")
    await db.execute(
        delete(ShoppingListItem).where(
            ShoppingListItem.id == item_id,
            ShoppingListItem.household_id == ctx.household_id,
        )
    )
    await db.commit()


def _digital_cart_payload_hash(store: HouseholdStore, rows: list[ShoppingListItem]) -> str:
    tuples = sorted(
        (
            (
                row.canonical_name,
                row.display_name,
                (str(float(row.quantity)) if row.quantity is not None else row.quantity_display),
                row.unit,
            )
            for row in rows
        ),
        key=lambda row: tuple("" if value is None else str(value) for value in row),
    )
    payload = {
        "store_id": str(store.id),
        "external_retailer_key": store.external_retailer_key,
        "items": tuples,
    }
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


@shopping_router.post("/{list_id}/digital-cart-link")
async def create_digital_cart_link(
    list_id: uuid.UUID,
    data: DigitalCartLinkRequest,
    ctx: CurrentContext,
    db: DbSession,
    digital_cart: DigitalCartProviderDep,
) -> DigitalCartLinkResponse:
    shopping = await _get_list(db, ctx, list_id)
    store = await db.scalar(
        select(HouseholdStore).where(
            HouseholdStore.id == data.store_id,
            HouseholdStore.household_id == ctx.household_id,
        )
    )
    if store is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Store not found")
    if store.cart_integration_type != "instacart_idp" or not store.cart_integration_enabled:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "Digital cart integration is not enabled for this store.",
        )
    if not digital_cart.is_configured:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "Instacart digital cart integration is not configured on this server yet "
            "(set INSTACART_API_KEY).",
        )
    statuses = ["needed", "in_cart"] if data.include_in_cart else ["needed"]
    rows = list(
        (
            await db.scalars(
                select(ShoppingListItem).where(
                    ShoppingListItem.shopping_list_id == shopping.id,
                    ShoppingListItem.household_id == ctx.household_id,
                    ShoppingListItem.store_id == store.id,
                    ShoppingListItem.status.in_(statuses),
                )
            )
        ).all()
    )
    if not rows:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No needed items assigned to this store.")
    payload_hash = _digital_cart_payload_hash(store, rows)
    cache_key = f"{store.id}:{payload_hash}"
    cache = dict(shopping.cart_export_cache or {})
    cached = cache.get(cache_key)
    if not data.force_refresh and isinstance(cached, dict) and isinstance(cached.get("url"), str):
        return DigitalCartLinkResponse(
            provider="instacart_idp",
            store_id=store.id,
            store_name=store.name,
            cart_url=cached["url"],
            item_count=len(rows),
            cached=True,
        )

    household_zip = await db.scalar(
        select(Household.zip_code).where(Household.id == ctx.household_id)
    )
    export_items = [
        ExportItem(
            display_name=row.display_name,
            quantity=float(row.quantity) if row.quantity is not None else None,
            unit=row.unit,
            quantity_display=row.quantity_display,
            preferred_product_url=row.preferred_product_url,
        )
        for row in rows
    ]
    try:
        result = await digital_cart.create_shopping_list_link(
            title=f"SupperGrid — {store.name} (Week of {shopping.week_start_date.isoformat()})",
            items=export_items,
            store_name=store.name,
            store_slug=store.chain_slug,
            postal_code=household_zip,
            retailer_key=store.external_retailer_key,
        )
    except InstacartIDPError as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, "Instacart cart link generation failed"
        ) from exc
    if result.retailer_key and result.retailer_key != store.external_retailer_key:
        store.external_retailer_key = result.retailer_key
        payload_hash = _digital_cart_payload_hash(store, rows)
        cache_key = f"{store.id}:{payload_hash}"
    cache[cache_key] = {
        "provider": result.provider,
        "url": result.cart_url,
        "created_at": datetime.now(UTC).isoformat(),
    }
    shopping.cart_export_cache = cache
    await db.commit()
    return DigitalCartLinkResponse(
        provider=result.provider,
        store_id=store.id,
        store_name=store.name,
        cart_url=result.cart_url,
        item_count=result.item_count,
        cached=False,
    )


@shopping_router.get("/{list_id}/export")
async def export_list(
    list_id: uuid.UUID,
    ctx: CurrentContext,
    db: DbSession,
    adapter: CartExportAdapterDep,
    store_id: uuid.UUID | None = None,
    include_in_cart: bool = True,
) -> ShoppingListExportResponse:
    shopping = await _get_list(db, ctx, list_id)
    rows = list(
        (
            await db.scalars(
                select(ShoppingListItem).where(
                    ShoppingListItem.shopping_list_id == shopping.id,
                    ShoppingListItem.household_id == ctx.household_id,
                )
            )
        ).all()
    )
    rows = [
        row
        for row in rows
        if row.status == "needed" or (include_in_cart and row.status == "in_cart")
    ]
    stores = {
        store.id: store
        for store in (
            await db.scalars(
                select(HouseholdStore).where(HouseholdStore.household_id == ctx.household_id)
            )
        ).all()
    }
    if store_id is not None:
        rows = [row for row in rows if row.store_id == store_id]
    grouped: dict[uuid.UUID | None, list[ShoppingListItem]] = {}
    for row in rows:
        grouped.setdefault(row.store_id, []).append(row)
    results: list[dict[str, object]] = []
    for sid, values in grouped.items():
        store = stores.get(sid) if sid else None
        result = adapter.export_items(
            store_name=store.name if store else "Unassigned",
            search_url_template=store.search_url_template if store else None,
            items=[
                ExportItem(
                    display_name=row.display_name,
                    quantity=float(row.quantity) if row.quantity is not None else None,
                    unit=row.unit,
                    quantity_display=row.quantity_display,
                    preferred_product_url=row.preferred_product_url,
                )
                for row in values
            ],
        )
        results.append(result.model_dump())
    full_text = "\n\n".join(f"{result['store_name']}\n{result['content']}" for result in results)
    return ShoppingListExportResponse(results=results, full_text=full_text)
