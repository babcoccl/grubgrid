import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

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
from app.meals.router import schedule_enrichment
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
    _, pending_enrichment = await reroll_slot(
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
