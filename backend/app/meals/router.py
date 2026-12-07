import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Query, status
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.adapters.llm.base import LLMProvider
from app.adapters.recipes.base import RecipeFetcher
from app.core.deps import (
    CurrentContext,
    DbSession,
    LLMProviderDep,
    RecipeFetcherDep,
    SessionFactoryDep,
)
from app.meals import service
from app.meals.enrichment import enrich_meal_task
from app.meals.schemas import (
    MealBulkCreateRequest,
    MealBulkCreateResponse,
    MealCreateRequest,
    MealDetailOut,
    MealSummaryOut,
    MealUpdateRequest,
)

meals_router = APIRouter(prefix="/meals", tags=["meals"])


def schedule_enrichment(
    background_tasks: BackgroundTasks,
    meal_id: uuid.UUID,
    household_id: uuid.UUID,
    session_factory: async_sessionmaker[AsyncSession],
    llm: LLMProvider,
    recipe_fetcher: RecipeFetcher,
) -> None:
    background_tasks.add_task(
        enrich_meal_task, meal_id, household_id, session_factory, llm, recipe_fetcher
    )


@meals_router.get("")
async def list_meals(
    ctx: CurrentContext,
    db: DbSession,
    q: Annotated[str | None, Query(max_length=200)] = None,
    status_filter: Annotated[
        Literal["active", "candidate", "archived", "blocked", "all"], Query(alias="status")
    ] = "active",
    source_type: Literal["text_casual", "recipe_url", "ai_discovered", "meal_helper"] | None = None,
    has_kid_fork: bool | None = None,
    tag: Annotated[str | None, Query(max_length=80)] = None,
) -> list[MealSummaryOut]:
    return await service.list_meals(
        db,
        ctx,
        q=q,
        meal_status=status_filter,
        source_type=source_type,
        has_kid_fork=has_kid_fork,
        tag=tag,
    )


@meals_router.get("/{meal_id}")
async def get_meal(meal_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> MealDetailOut:
    return await service.detail_out(db, await service.get_meal(db, ctx, meal_id))


@meals_router.post("", status_code=status.HTTP_201_CREATED)
async def create_meal(
    data: MealCreateRequest,
    background_tasks: BackgroundTasks,
    ctx: CurrentContext,
    db: DbSession,
    session_factory: SessionFactoryDep,
    llm: LLMProviderDep,
    recipe_fetcher: RecipeFetcherDep,
) -> MealDetailOut:
    meal = await service.create_meal(db, ctx, data)
    if service.should_enrich(data):
        schedule_enrichment(
            background_tasks, meal.id, ctx.household_id, session_factory, llm, recipe_fetcher
        )
    return await service.detail_out(db, meal)


@meals_router.post("/bulk", status_code=status.HTTP_201_CREATED)
async def bulk_create_meals(
    data: MealBulkCreateRequest,
    background_tasks: BackgroundTasks,
    ctx: CurrentContext,
    db: DbSession,
    session_factory: SessionFactoryDep,
    llm: LLMProviderDep,
    recipe_fetcher: RecipeFetcherDep,
) -> MealBulkCreateResponse:
    created = await service.bulk_create_meals(db, ctx, data)
    summaries: list[MealSummaryOut] = []
    for meal, request in created:
        if service.should_enrich(request):
            schedule_enrichment(
                background_tasks, meal.id, ctx.household_id, session_factory, llm, recipe_fetcher
            )
        summaries.append(service.summary_out(meal))
    return MealBulkCreateResponse(created=summaries)


@meals_router.patch("/{meal_id}")
async def update_meal(
    meal_id: uuid.UUID, data: MealUpdateRequest, ctx: CurrentContext, db: DbSession
) -> MealDetailOut:
    meal = await service.update_meal(db, ctx, meal_id, data)
    return await service.detail_out(db, meal)


@meals_router.post("/{meal_id}/enrich", status_code=status.HTTP_202_ACCEPTED)
async def enrich_meal(
    meal_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    ctx: CurrentContext,
    db: DbSession,
    session_factory: SessionFactoryDep,
    llm: LLMProviderDep,
    recipe_fetcher: RecipeFetcherDep,
) -> MealDetailOut:
    meal = await service.mark_pending_enrichment(db, ctx, meal_id)
    schedule_enrichment(
        background_tasks, meal.id, ctx.household_id, session_factory, llm, recipe_fetcher
    )
    return await service.detail_out(db, meal)


@meals_router.delete("/{meal_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_meal(meal_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> None:
    await service.delete_meal(db, ctx, meal_id)
