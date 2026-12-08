import uuid
from collections import Counter
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.core.deps import AuthContext
from app.deals.models import StoreDeal
from app.households.models import HouseholdStore
from app.insights.schemas import (
    DealUtilizationOut,
    FavoriteMealInsightOut,
    HouseholdInsightsOut,
    InsightsOverviewOut,
    LabelCountOut,
    OverdueFavoriteOut,
    StoreDealWinOut,
)
from app.meals.models import Meal, MealFeedback
from app.planner.models import MealPlan, MealPlanSlot
from app.shopping.models import ShoppingList, ShoppingListItem

OVERDUE_DAYS = 21
OVERDUE_MIN_RATING = 4.0
OVERDUE_MIN_TIMES_PLANNED = 2


def _non_empty_deal_ids() -> ColumnElement[bool]:
    return func.coalesce(func.jsonb_array_length(MealPlanSlot.matched_deal_ids), 0) > 0


async def _overview(db: AsyncSession, ctx: AuthContext) -> InsightsOverviewOut:
    hid = ctx.household_id
    active = Meal.status == "active"
    total_active = (
        await db.scalar(
            select(func.count()).select_from(Meal).where(Meal.household_id == hid, active)
        )
        or 0
    )
    kid_forks = (
        await db.scalar(
            select(func.count())
            .select_from(Meal)
            .where(
                Meal.household_id == hid,
                active,
                Meal.kid_variation_notes.isnot(None),
                func.trim(Meal.kid_variation_notes) != "",
            )
        )
        or 0
    )
    locked = (
        await db.scalar(
            select(func.count())
            .select_from(MealPlan)
            .where(MealPlan.household_id == hid, MealPlan.status.in_(["locked", "completed"]))
        )
        or 0
    )
    feedback = (
        await db.scalar(
            select(func.count()).select_from(MealFeedback).where(MealFeedback.household_id == hid)
        )
        or 0
    )
    blocked = (
        await db.scalar(
            select(func.count())
            .select_from(Meal)
            .where(Meal.household_id == hid, Meal.status == "blocked")
        )
        or 0
    )
    rows = (
        await db.execute(
            select(Meal.source_type, func.count())
            .where(Meal.household_id == hid, active)
            .group_by(Meal.source_type)
            .order_by(func.count().desc())
        )
    ).all()
    pct = round(100 * kid_forks / total_active) if total_active else 0
    return InsightsOverviewOut(
        total_active_meals=total_active,
        meals_with_kid_forks=kid_forks,
        kid_fork_coverage_pct=pct,
        total_plans_locked=locked,
        total_feedback_count=feedback,
        blocked_meals_count=blocked,
        source_breakdown=[LabelCountOut(label=label, count=count) for label, count in rows],
    )


async def _top_favorites(db: AsyncSession, ctx: AuthContext) -> list[FavoriteMealInsightOut]:
    rows = (
        (
            await db.execute(
                select(Meal)
                .where(
                    Meal.household_id == ctx.household_id,
                    Meal.status == "active",
                    (Meal.avg_rating.isnot(None)) | (Meal.times_planned > 0),
                )
                .order_by(
                    Meal.avg_rating.desc().nullslast(),
                    Meal.times_planned.desc(),
                    Meal.updated_at.desc(),
                )
                .limit(8)
            )
        )
        .scalars()
        .all()
    )
    return [
        FavoriteMealInsightOut(
            meal_id=meal.id,
            title=meal.title,
            avg_rating=meal.avg_rating,
            times_planned=meal.times_planned,
            last_planned_at=meal.last_planned_at,
            kid_variation_notes=meal.kid_variation_notes,
            source_type=meal.source_type,
        )
        for meal in rows
    ]


async def _overdue_favorites(db: AsyncSession, ctx: AuthContext) -> list[OverdueFavoriteOut]:
    now = datetime.now(UTC)
    cutoff = now - timedelta(days=OVERDUE_DAYS)
    rows = (
        (
            await db.execute(
                select(Meal)
                .where(
                    Meal.household_id == ctx.household_id,
                    Meal.status == "active",
                    (Meal.avg_rating >= OVERDUE_MIN_RATING)
                    | (Meal.times_planned >= OVERDUE_MIN_TIMES_PLANNED),
                    Meal.last_planned_at.isnot(None),
                    Meal.last_planned_at < cutoff,
                )
                .order_by(Meal.last_planned_at.asc())
                .limit(6)
            )
        )
        .scalars()
        .all()
    )
    out = []
    for meal in rows:
        if meal.last_planned_at is None:
            continue
        last = meal.last_planned_at
        if last.tzinfo is None:
            last = last.replace(tzinfo=UTC)
        out.append(
            OverdueFavoriteOut(
                meal_id=meal.id,
                title=meal.title,
                avg_rating=meal.avg_rating,
                times_planned=meal.times_planned,
                days_since_planned=(now - last).days,
                last_planned_at=meal.last_planned_at,
            )
        )
    return out


async def _deal_utilization(db: AsyncSession, ctx: AuthContext, weeks: int) -> DealUtilizationOut:
    hid = ctx.household_id
    cutoff = date.today() - timedelta(weeks=weeks)
    in_window = (
        select(MealPlan.id)
        .where(MealPlan.household_id == hid, MealPlan.week_start_date >= cutoff)
        .scalar_subquery()
    )
    plans_in_window = (
        await db.scalar(
            select(func.count())
            .select_from(MealPlan)
            .where(MealPlan.household_id == hid, MealPlan.week_start_date >= cutoff)
        )
        or 0
    )
    plans_using_deals = (
        await db.scalar(
            select(func.count(func.distinct(MealPlanSlot.meal_plan_id))).where(
                MealPlanSlot.household_id == hid,
                MealPlanSlot.meal_plan_id.in_(in_window),
                _non_empty_deal_ids(),
            )
        )
        or 0
    )
    deal_matched_dinners = (
        await db.scalar(
            select(func.count())
            .select_from(MealPlanSlot)
            .where(
                MealPlanSlot.household_id == hid,
                MealPlanSlot.meal_plan_id.in_(in_window),
                MealPlanSlot.slot_type == "planned_meal",
                _non_empty_deal_ids(),
            )
        )
        or 0
    )
    items_in_window = (
        select(ShoppingList.id)
        .where(ShoppingList.household_id == hid, ShoppingList.week_start_date >= cutoff)
        .scalar_subquery()
    )
    shopping_items_on_sale = (
        await db.scalar(
            select(func.count())
            .select_from(ShoppingListItem)
            .where(
                ShoppingListItem.household_id == hid,
                ShoppingListItem.shopping_list_id.in_(items_in_window),
                ShoppingListItem.deal_badge.isnot(None),
                ShoppingListItem.deal_badge != "",
            )
        )
        or 0
    )

    # Per-store deal win counts: deal references from planned slots plus
    # on-sale shopping items attributed to their store.
    store_counts: Counter[uuid.UUID] = Counter()
    slot_rows = (
        (
            await db.execute(
                select(MealPlanSlot.matched_deal_ids).where(
                    MealPlanSlot.household_id == hid,
                    MealPlanSlot.meal_plan_id.in_(in_window),
                    _non_empty_deal_ids(),
                )
            )
        )
        .scalars()
        .all()
    )
    referenced_ids: list[uuid.UUID] = []
    for ids in slot_rows:
        for raw in ids or []:
            try:
                referenced_ids.append(uuid.UUID(str(raw)))
            except (ValueError, AttributeError):
                continue
    if referenced_ids:
        # The same offer can legitimately cover several distinct dinners;
        # count each dinner's reference, not just distinct deals.
        store_rows = await db.execute(
            select(StoreDeal.id, StoreDeal.store_id).where(
                StoreDeal.household_id == hid, StoreDeal.id.in_(set(referenced_ids))
            )
        )
        store_by_deal = {deal_id: store_id for deal_id, store_id in store_rows.all()}
        store_counts.update(
            store_by_deal[deal_id] for deal_id in referenced_ids if deal_id in store_by_deal
        )
    item_store_rows = (
        await db.execute(
            select(ShoppingListItem.store_id, func.count())
            .where(
                ShoppingListItem.household_id == hid,
                ShoppingListItem.shopping_list_id.in_(items_in_window),
                ShoppingListItem.deal_badge.isnot(None),
                ShoppingListItem.deal_badge != "",
                ShoppingListItem.store_id.isnot(None),
            )
            .group_by(ShoppingListItem.store_id)
        )
    ).all()
    for store_id, count in item_store_rows:
        if store_id is not None:
            store_counts[store_id] += count

    top_deal_stores: list[StoreDealWinOut] = []
    if store_counts:
        top_ids = [sid for sid, _ in store_counts.most_common(6)]
        stores = (
            (
                await db.execute(
                    select(HouseholdStore).where(
                        HouseholdStore.household_id == hid, HouseholdStore.id.in_(top_ids)
                    )
                )
            )
            .scalars()
            .all()
        )
        by_id = {store.id: store for store in stores}
        for store_id, count in store_counts.most_common(6):
            store = by_id.get(store_id)
            if store is None:
                continue
            top_deal_stores.append(
                StoreDealWinOut(
                    store_id=store.id,
                    store_name=store.name,
                    store_slug=store.chain_slug,
                    matched_count=count,
                )
            )
    return DealUtilizationOut(
        weeks_analyzed=weeks,
        plans_in_window=plans_in_window,
        plans_using_deals=plans_using_deals,
        deal_matched_dinners=deal_matched_dinners,
        shopping_items_on_sale=shopping_items_on_sale,
        top_deal_stores=top_deal_stores,
    )


async def _taste_mix(
    db: AsyncSession, ctx: AuthContext
) -> tuple[list[LabelCountOut], list[LabelCountOut]]:
    rows = (
        (
            await db.execute(
                select(Meal.tags).where(
                    Meal.household_id == ctx.household_id, Meal.status == "active"
                )
            )
        )
        .scalars()
        .all()
    )
    proteins: Counter[str] = Counter()
    cuisines: Counter[str] = Counter()
    for tags in rows:
        if not isinstance(tags, dict):
            continue
        for value in tags.get("proteins") or []:
            cleaned = str(value).strip().lower()
            if cleaned:
                proteins[cleaned] += 1
        for value in tags.get("cuisines") or []:
            cleaned = str(value).strip().lower()
            if cleaned:
                cuisines[cleaned] += 1

    def top(counter: Counter[str]) -> list[LabelCountOut]:
        ordered = sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))[:6]
        return [LabelCountOut(label=label, count=count) for label, count in ordered]

    return top(proteins), top(cuisines)


async def get_household_insights(
    db: AsyncSession, ctx: AuthContext, weeks: int
) -> HouseholdInsightsOut:
    proteins, cuisines = await _taste_mix(db, ctx)
    return HouseholdInsightsOut(
        overview=await _overview(db, ctx),
        top_favorites=await _top_favorites(db, ctx),
        overdue_favorites=await _overdue_favorites(db, ctx),
        deal_utilization=await _deal_utilization(db, ctx, weeks),
        top_proteins=proteins,
        top_cuisines=cuisines,
    )
