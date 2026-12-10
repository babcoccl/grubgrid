import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.adapters.images.base import ImageProvider
from app.adapters.recipes.base import RecipeFetcher
from app.adapters.search.base import SearchProvider
from app.adapters.storage.base import StorageProvider
from app.core.config import get_settings
from app.core.deps import (
    AuthContext,
    CurrentContext,
    DbSession,
    ImageProviderDep,
    LLMProviderDep,
    RecipeFetcherDep,
    SearchProviderDep,
    SessionFactoryDep,
    StorageProviderDep,
)
from app.deals.service import current_week_start
from app.households.models import Household
from app.meals.models import Meal
from app.meals.router import schedule_enrichment, schedule_media_backfill
from app.planner import service
from app.planner.engine import generate_plan, get_existing_plan, reroll_slot
from app.planner.models import MealPlan, MealPlanSlot
from app.planner.schemas import (
    CurrentMealPlanResponse,
    DayBreakfastUpdateRequest,
    DayLunchUpdateRequest,
    MealPlanGenerateRequest,
    MealPlanOut,
    MealPlanSlotOut,
    MealPlanSummaryOut,
    SlotRerollRequest,
    SlotUpdateRequest,
)

planner_router = APIRouter(prefix="/meal-plans", tags=["planner"])


async def _schedule_placed_favorite_backfill(
    db: AsyncSession,
    ctx: AuthContext,
    meal_ids: list[uuid.UUID],
    pending_enrichment: list[tuple[uuid.UUID, bool, str | None]],
    background_tasks: BackgroundTasks,
    session_factory: async_sessionmaker[AsyncSession],
    recipe_fetcher: RecipeFetcher,
    image_provider: ImageProvider,
    storage: StorageProvider,
    search_provider: SearchProvider,
) -> None:
    pending_ids = {meal_id for meal_id, _skip, _image_url in pending_enrichment}
    candidate_ids = list(
        dict.fromkeys(meal_id for meal_id in meal_ids if meal_id not in pending_ids)
    )
    if not candidate_ids:
        return
    missing_media = [func.coalesce(func.jsonb_array_length(Meal.reference_recipes), 0) == 0]
    if get_settings().allow_recipe_image_import:
        missing_media.append(Meal.image_storage_key.is_(None))
    backfill_ids = list(
        (
            await db.scalars(
                select(Meal.id).where(
                    Meal.household_id == ctx.household_id,
                    Meal.id.in_(candidate_ids),
                    Meal.status == "active",
                    or_(*missing_media),
                )
            )
        ).all()
    )
    schedule_media_backfill(
        background_tasks,
        backfill_ids,
        ctx.household_id,
        session_factory,
        recipe_fetcher,
        image_provider,
        storage,
        search_provider,
    )


@planner_router.get("/current")
async def get_current_plan(
    ctx: CurrentContext,
    db: DbSession,
    week_start: Annotated[date | None, Query()] = None,
) -> CurrentMealPlanResponse:
    household = await db.scalar(select(Household).where(Household.id == ctx.household_id))
    if household is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    timezone = household.timezone or "America/New_York"
    week = current_week_start(timezone, week_start) if week_start else current_week_start(timezone)
    plan = await get_existing_plan(db, ctx, week)
    return CurrentMealPlanResponse(
        week_start_date=week,
        plan=await service.hydrate_plan(db, ctx, plan) if plan is not None else None,
    )


@planner_router.get("")
async def list_plans(ctx: CurrentContext, db: DbSession) -> list[MealPlanSummaryOut]:
    return await service.list_plan_summaries(db, ctx)


@planner_router.post("/generate", status_code=status.HTTP_201_CREATED)
async def generate(
    data: MealPlanGenerateRequest,
    ctx: CurrentContext,
    db: DbSession,
    llm: LLMProviderDep,
    search_provider: SearchProviderDep,
    recipe_fetcher: RecipeFetcherDep,
    background_tasks: BackgroundTasks,
    session_factory: SessionFactoryDep,
    image_provider: ImageProviderDep,
    storage: StorageProviderDep,
) -> MealPlanOut:
    plan, pending_enrichment = await generate_plan(
        db, ctx, llm, search_provider, recipe_fetcher, data
    )
    for meal_id, skip_url_fetch, scraped_image_url in pending_enrichment:
        schedule_enrichment(
            background_tasks,
            meal_id,
            ctx.household_id,
            session_factory,
            llm,
            recipe_fetcher,
            skip_url_fetch,
            search_provider=search_provider,
            image_provider=image_provider,
            storage=storage,
            scraped_image_url=scraped_image_url,
        )
    placed_meal_ids = list(
        (
            await db.scalars(
                select(MealPlanSlot.meal_id).where(
                    MealPlanSlot.household_id == ctx.household_id,
                    MealPlanSlot.meal_plan_id == plan.id,
                    MealPlanSlot.slot_type == "planned_meal",
                    MealPlanSlot.meal_id.is_not(None),
                )
            )
        ).all()
    )
    await _schedule_placed_favorite_backfill(
        db,
        ctx,
        [meal_id for meal_id in placed_meal_ids if meal_id is not None],
        pending_enrichment,
        background_tasks,
        session_factory,
        recipe_fetcher,
        image_provider,
        storage,
        search_provider,
    )
    return await service.hydrate_plan(db, ctx, plan)


async def _plan_and_slot(
    db: AsyncSession,
    ctx: AuthContext,
    plan_id: uuid.UUID,
    slot_id: uuid.UUID,
    *,
    for_update: bool = True,
) -> tuple[MealPlan, MealPlanSlot]:
    plan = await service.get_plan_or_404(db, ctx, plan_id, for_update=for_update)
    slot = await service.get_slot_or_404(db, ctx, plan, slot_id)
    return plan, slot


async def _hydrated_slot(
    db: AsyncSession, ctx: AuthContext, plan_id: uuid.UUID, slot_id: uuid.UUID
) -> MealPlanSlotOut:
    plan = await service.get_plan_or_404(db, ctx, plan_id)
    hydrated = await service.hydrate_plan(db, ctx, plan)
    slot = next((item for item in hydrated.slots if item.id == slot_id), None)
    if slot is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal plan slot not found")
    return slot


@planner_router.patch("/{plan_id}/slots/{slot_id}")
async def update_slot(
    plan_id: uuid.UUID,
    slot_id: uuid.UUID,
    data: SlotUpdateRequest,
    ctx: CurrentContext,
    db: DbSession,
) -> MealPlanSlotOut:
    plan, slot = await _plan_and_slot(db, ctx, plan_id, slot_id)
    await service.update_slot(db, ctx, plan, slot, data)
    return await _hydrated_slot(db, ctx, plan_id, slot_id)


@planner_router.post("/{plan_id}/slots/{slot_id}/reroll")
async def reroll(
    plan_id: uuid.UUID,
    slot_id: uuid.UUID,
    data: SlotRerollRequest,
    ctx: CurrentContext,
    db: DbSession,
    llm: LLMProviderDep,
    search_provider: SearchProviderDep,
    recipe_fetcher: RecipeFetcherDep,
    background_tasks: BackgroundTasks,
    session_factory: SessionFactoryDep,
    image_provider: ImageProviderDep,
    storage: StorageProviderDep,
) -> MealPlanSlotOut:
    plan, slot = await _plan_and_slot(db, ctx, plan_id, slot_id, for_update=False)
    if plan.status == "completed":
        raise HTTPException(status.HTTP_409_CONFLICT, "Completed plans cannot be rerolled")
    updated_slot, pending_enrichment = await reroll_slot(
        db, ctx, llm, search_provider, recipe_fetcher, plan, slot, data
    )
    for meal_id, skip_url_fetch, scraped_image_url in pending_enrichment:
        schedule_enrichment(
            background_tasks,
            meal_id,
            ctx.household_id,
            session_factory,
            llm,
            recipe_fetcher,
            skip_url_fetch,
            search_provider=search_provider,
            image_provider=image_provider,
            storage=storage,
            scraped_image_url=scraped_image_url,
        )
    if updated_slot.meal_id is not None:
        await _schedule_placed_favorite_backfill(
            db,
            ctx,
            [updated_slot.meal_id],
            pending_enrichment,
            background_tasks,
            session_factory,
            recipe_fetcher,
            image_provider,
            storage,
            search_provider,
        )
    return await _hydrated_slot(db, ctx, plan_id, slot_id)


@planner_router.post("/{plan_id}/lock")
async def lock(plan_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> MealPlanOut:
    plan = await service.get_plan_or_404(db, ctx, plan_id, for_update=True)
    locked = await service.lock_plan(db, ctx, plan)
    return await service.hydrate_plan(db, ctx, locked)


@planner_router.post("/{plan_id}/unlock")
async def unlock(plan_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> MealPlanOut:
    plan = await service.get_plan_or_404(db, ctx, plan_id, for_update=True)
    unlocked = await service.unlock_plan(db, ctx, plan)
    return await service.hydrate_plan(db, ctx, unlocked)


@planner_router.put("/{plan_id}/days/{day_of_week}/breakfast")
async def update_day_breakfast(
    plan_id: uuid.UUID,
    day_of_week: int,
    data: DayBreakfastUpdateRequest,
    ctx: CurrentContext,
    db: DbSession,
) -> MealPlanSlotOut:
    plan = await service.get_plan_or_404(db, ctx, plan_id, for_update=True)
    await service.update_day_breakfast(db, ctx, plan, day_of_week, data)
    hydrated = await service.hydrate_plan(db, ctx, plan)
    slot = next((item for item in hydrated.slots if item.day_of_week == day_of_week), None)
    if slot is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal plan slot not found")
    return slot


@planner_router.put("/{plan_id}/days/{day_of_week}/lunch")
async def update_day_lunch(
    plan_id: uuid.UUID,
    day_of_week: int,
    data: DayLunchUpdateRequest,
    ctx: CurrentContext,
    db: DbSession,
) -> MealPlanSlotOut:
    plan = await service.get_plan_or_404(db, ctx, plan_id, for_update=True)
    await service.update_day_lunch(db, ctx, plan, day_of_week, data)
    hydrated = await service.hydrate_plan(db, ctx, plan)
    slot = next((item for item in hydrated.slots if item.day_of_week == day_of_week), None)
    if slot is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal plan slot not found")
    return slot
