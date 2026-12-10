import asyncio
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.adapters.llm.base import LLMProvider
from app.adapters.llm.coordinator import register_enrichment
from app.adapters.recipes.base import RecipeFetcher
from app.adapters.search.base import SearchProvider
from app.core.config import get_settings
from app.core.deps import (
    CurrentContext,
    DbSession,
    ImageProviderDep,
    LLMProviderDep,
    RecipeFetcherDep,
    SearchProviderDep,
    SessionFactoryDep,
    StorageProviderDep,
)
from app.households.models import Household, HouseholdPerson, User
from app.meals import service
from app.meals.clipper import format_clipped_recipe
from app.meals.enrichment import enrich_meal_task
from app.meals.images import (
    MAX_UPLOAD_BYTES,
    cache_provider_image,
    cache_uploaded_image,
    delete_meal_image,
)
from app.meals.models import Meal, MealFeedback
from app.meals.references import find_reference_recipes
from app.meals.safety import apply_safety_metadata
from app.meals.schemas import (
    MealBulkCreateRequest,
    MealBulkCreateResponse,
    MealClipRequest,
    MealCreateRequest,
    MealDetailOut,
    MealEnrichRequest,
    MealSummaryOut,
    MealUpdateRequest,
    RetryFailedMealsResponse,
    empty_tags,
)
from app.planner.models import MealPlanSlot
from app.shopping.schemas import (
    MealFeedbackCreateRequest,
    MealFeedbackCreateResponse,
    MealFeedbackOut,
    PersonReactionInOut,
)

meals_router = APIRouter(prefix="/meals", tags=["meals"])

_enrichment_tasks: set[asyncio.Task[None]] = set()


async def _await_enrichment_task(task: asyncio.Task[None]) -> None:
    if not task.done():
        await asyncio.wait({task})


def schedule_enrichment(
    background_tasks: BackgroundTasks,
    meal_id: uuid.UUID,
    household_id: uuid.UUID,
    session_factory: async_sessionmaker[AsyncSession],
    llm: LLMProvider,
    recipe_fetcher: RecipeFetcher,
    skip_url_fetch: bool = False,
    search_provider: SearchProvider | None = None,
) -> None:
    if not register_enrichment(household_id, meal_id):
        return
    # Starlette awaits BackgroundTasks one at a time, so the enrichment coroutine is
    # spawned eagerly here: multiple meals scheduled in one response enrich in parallel
    # (bounded by the coordinator semaphore) while the background task only awaits
    # completion, keeping response lifecycle semantics deterministic.
    task = asyncio.create_task(
        enrich_meal_task(
            meal_id,
            household_id,
            session_factory,
            llm,
            recipe_fetcher,
            skip_url_fetch,
            search_provider,
        )
    )
    _enrichment_tasks.add(task)
    task.add_done_callback(_enrichment_tasks.discard)
    background_tasks.add_task(_await_enrichment_task, task)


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


@meals_router.post("/clip", status_code=status.HTTP_201_CREATED)
async def clip_meal(
    data: MealClipRequest,
    background_tasks: BackgroundTasks,
    ctx: CurrentContext,
    db: DbSession,
    session_factory: SessionFactoryDep,
    llm: LLMProviderDep,
    recipe_fetcher: RecipeFetcherDep,
    search_provider: SearchProviderDep,
) -> MealDetailOut:
    title, raw_input, prep_minutes, cook_minutes = format_clipped_recipe(data)
    meal = Meal(
        household_id=ctx.household_id,
        title=title,
        source_type="recipe_url",
        source_url=data.source_url,
        raw_input=raw_input,
        prep_minutes=prep_minutes,
        cook_minutes=cook_minutes,
        tags=empty_tags(),
        allergen_flags=[],
        enrichment_status="pending" if data.auto_enrich else "ready",
        enrichment_skip_url_fetch=True,
    )
    apply_safety_metadata(meal, [], [])
    db.add(meal)
    await db.commit()
    await db.refresh(meal)
    if data.auto_enrich:
        schedule_enrichment(
            background_tasks,
            meal.id,
            ctx.household_id,
            session_factory,
            llm,
            recipe_fetcher,
            skip_url_fetch=True,
            search_provider=search_provider,
        )
    return await service.detail_out(db, meal)


@meals_router.post("", status_code=status.HTTP_201_CREATED)
async def create_meal(
    data: MealCreateRequest,
    background_tasks: BackgroundTasks,
    ctx: CurrentContext,
    db: DbSession,
    session_factory: SessionFactoryDep,
    llm: LLMProviderDep,
    recipe_fetcher: RecipeFetcherDep,
    search_provider: SearchProviderDep,
) -> MealDetailOut:
    meal = await service.create_meal(db, ctx, data)
    if service.should_enrich(data):
        schedule_enrichment(
            background_tasks,
            meal.id,
            ctx.household_id,
            session_factory,
            llm,
            recipe_fetcher,
            search_provider=search_provider,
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
    search_provider: SearchProviderDep,
) -> MealBulkCreateResponse:
    created = await service.bulk_create_meals(db, ctx, data)
    for meal, request in created:
        if service.should_enrich(request):
            schedule_enrichment(
                background_tasks,
                meal.id,
                ctx.household_id,
                session_factory,
                llm,
                recipe_fetcher,
                search_provider=search_provider,
            )
    summaries = await service.summaries_out(db, ctx, [meal for meal, _ in created])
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
    search_provider: SearchProviderDep,
    data: MealEnrichRequest | None = None,
) -> MealDetailOut:
    pasted_text = data.pasted_text if data else None
    title_only = bool(data and data.title_only)
    meal = await service.mark_pending_enrichment(
        db, ctx, meal_id, pasted_text=pasted_text, title_only=title_only
    )
    schedule_enrichment(
        background_tasks,
        meal.id,
        ctx.household_id,
        session_factory,
        llm,
        recipe_fetcher,
        meal.enrichment_skip_url_fetch,
        search_provider=search_provider,
    )
    return await service.detail_out(db, meal)


@meals_router.post("/{meal_id}/retry-enrichment", status_code=status.HTTP_202_ACCEPTED)
async def retry_meal_enrichment(
    meal_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    ctx: CurrentContext,
    db: DbSession,
    session_factory: SessionFactoryDep,
    llm: LLMProviderDep,
    recipe_fetcher: RecipeFetcherDep,
    search_provider: SearchProviderDep,
) -> MealDetailOut:
    meal = await service.mark_pending_enrichment(db, ctx, meal_id)
    schedule_enrichment(
        background_tasks,
        meal.id,
        ctx.household_id,
        session_factory,
        llm,
        recipe_fetcher,
        meal.enrichment_skip_url_fetch,
        search_provider=search_provider,
    )
    return await service.detail_out(db, meal)


@meals_router.post("/{meal_id}/find-references")
async def find_meal_references(
    meal_id: uuid.UUID,
    ctx: CurrentContext,
    db: DbSession,
    search_provider: SearchProviderDep,
) -> MealDetailOut:
    meal = await service.get_meal(db, ctx, meal_id)
    household = await db.scalar(select(Household).where(Household.id == ctx.household_id))
    meal.reference_recipes = await find_reference_recipes(
        search_provider,
        title=meal.title,
        exclude_url=meal.source_url,
        preferred_sites=household.preferred_recipe_sites if household is not None else [],
        limit=3,
    )
    await db.commit()
    await db.refresh(meal)
    return await service.detail_out(db, meal)


@meals_router.post("/retry-failed", status_code=status.HTTP_202_ACCEPTED)
async def retry_failed_meals(
    background_tasks: BackgroundTasks,
    ctx: CurrentContext,
    db: DbSession,
    session_factory: SessionFactoryDep,
    llm: LLMProviderDep,
    recipe_fetcher: RecipeFetcherDep,
    search_provider: SearchProviderDep,
) -> RetryFailedMealsResponse:
    meals = list(
        (
            await db.scalars(
                select(Meal).where(
                    Meal.household_id == ctx.household_id,
                    Meal.enrichment_status == "failed",
                )
            )
        ).all()
    )
    queued = [meal for meal in meals if meal.raw_input or meal.source_url or meal.title.strip()]
    for meal in queued:
        meal.enrichment_status = "pending"
        meal.enrichment_error = None
    # Commit before scheduling: enrichment tasks start eagerly and would otherwise read
    # the still-uncommitted "failed" status and exit, stranding the meal in pending.
    await db.commit()
    for meal in queued:
        schedule_enrichment(
            background_tasks,
            meal.id,
            ctx.household_id,
            session_factory,
            llm,
            recipe_fetcher,
            meal.enrichment_skip_url_fetch,
            search_provider=search_provider,
        )
    meal_ids = [meal.id for meal in queued]
    return RetryFailedMealsResponse(queued_count=len(queued), meal_ids=meal_ids)


@meals_router.delete("/{meal_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_meal(
    meal_id: uuid.UUID, ctx: CurrentContext, db: DbSession, storage: StorageProviderDep
) -> None:
    await service.delete_meal(db, ctx, meal_id, storage)


@meals_router.get("/{meal_id}/image")
async def get_meal_image(
    meal_id: uuid.UUID, ctx: CurrentContext, db: DbSession, storage: StorageProviderDep
) -> Response:
    meal = await service.get_meal(db, ctx, meal_id)
    if not meal.image_storage_key:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal has no cached image")
    try:
        data = await storage.get_bytes(meal.image_storage_key)
    except KeyError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal image not found") from None
    return Response(
        content=data,
        media_type=meal.image_content_type or "image/jpeg",
        headers={"Cache-Control": "private, max-age=86400"},
    )


@meals_router.post("/{meal_id}/refresh-image")
async def refresh_meal_image(
    meal_id: uuid.UUID,
    ctx: CurrentContext,
    db: DbSession,
    image_provider: ImageProviderDep,
    storage: StorageProviderDep,
) -> MealDetailOut:
    if not get_settings().pixabay_configured:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "Image provider is not configured (PIXABAY_API_KEY unset)",
        )
    meal = await service.get_meal(db, ctx, meal_id)
    exclude = {meal.image_source_id} if meal.image_source_id else set()
    try:
        cached = await cache_provider_image(
            image_provider, storage, meal, exclude_source_ids=exclude
        )
    except ValueError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)[:200]) from None
    if not cached:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No matching food photo found")
    await db.commit()
    await db.refresh(meal)
    return await service.detail_out(db, meal)


@meals_router.post("/{meal_id}/upload-image")
async def upload_meal_image(
    meal_id: uuid.UUID,
    ctx: CurrentContext,
    db: DbSession,
    storage: StorageProviderDep,
    file: UploadFile,
) -> MealDetailOut:
    meal = await service.get_meal(db, ctx, meal_id)
    content_type = (file.content_type or "").split(";")[0].strip()
    if content_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "Only JPEG, PNG, or WebP images are allowed"
        )
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Image exceeds 3 MB")
    try:
        await cache_uploaded_image(storage, meal, data)
    except Exception as exc:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "Uploaded file is not a valid image"
        ) from exc
    await db.commit()
    await db.refresh(meal)
    return await service.detail_out(db, meal)


@meals_router.delete("/{meal_id}/image", status_code=status.HTTP_204_NO_CONTENT)
async def delete_meal_image_endpoint(
    meal_id: uuid.UUID, ctx: CurrentContext, db: DbSession, storage: StorageProviderDep
) -> None:
    meal = await service.get_meal(db, ctx, meal_id)
    await delete_meal_image(storage, meal)
    await db.commit()


RATING_SCORES = {"loved": 5.0, "ok": 3.0, "skip_for_now": 2.0, "never_again": 1.0}


async def _feedback_out(db: DbSession, row: MealFeedback) -> MealFeedbackOut:
    name = None
    if row.user_id is not None:
        name = await db.scalar(select(User.display_name).where(User.id == row.user_id))
    return MealFeedbackOut(
        id=row.id,
        meal_id=row.meal_id,
        meal_plan_slot_id=row.meal_plan_slot_id,
        user_id=row.user_id,
        user_display_name=name,
        rating=row.rating,
        notes=row.notes,
        person_reactions=[
            PersonReactionInOut.model_validate(item) for item in row.person_reactions or []
        ],
        created_at=row.created_at,
    )


async def _validate_person_reactions(
    db: DbSession, ctx: CurrentContext, reactions: list[PersonReactionInOut]
) -> list[dict[str, str]]:
    """Validate person_ids belong to this household and hydrate names at save time."""
    hydrated: list[dict[str, str]] = []
    for reaction in reactions:
        person_name = await db.scalar(
            select(HouseholdPerson.name).where(
                HouseholdPerson.id == reaction.person_id,
                HouseholdPerson.household_id == ctx.household_id,
            )
        )
        if person_name is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "person_id not found in household")
        hydrated.append(
            {
                "person_id": str(reaction.person_id),
                "person_name": person_name,
                "reaction": reaction.reaction,
            }
        )
    return hydrated


@meals_router.post("/{meal_id}/feedback", status_code=status.HTTP_201_CREATED)
async def create_feedback(
    meal_id: uuid.UUID, data: MealFeedbackCreateRequest, ctx: CurrentContext, db: DbSession
) -> MealFeedbackCreateResponse:
    meal = await db.scalar(
        select(Meal)
        .where(Meal.id == meal_id, Meal.household_id == ctx.household_id)
        .with_for_update()
    )
    if meal is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal not found")
    if data.meal_plan_slot_id is not None:
        slot_exists = await db.scalar(
            select(MealPlanSlot.id).where(
                MealPlanSlot.id == data.meal_plan_slot_id,
                MealPlanSlot.household_id == ctx.household_id,
            )
        )
        if slot_exists is None:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, "Meal plan slot not found in household"
            )
    hydrated_reactions = await _validate_person_reactions(db, ctx, data.person_reactions)
    row = MealFeedback(
        household_id=ctx.household_id,
        meal_id=meal.id,
        meal_plan_slot_id=data.meal_plan_slot_id,
        user_id=ctx.user_id,
        rating=data.rating,
        notes=data.notes,
        person_reactions=hydrated_reactions,
    )
    db.add(row)
    await db.flush()
    ratings = list(
        (
            await db.scalars(
                select(MealFeedback.rating).where(
                    MealFeedback.household_id == ctx.household_id, MealFeedback.meal_id == meal.id
                )
            )
        ).all()
    )
    meal.avg_rating = round(sum(RATING_SCORES[r] for r in ratings) / len(ratings), 2)
    if data.rating == "never_again":
        meal.status = "blocked"
    elif data.rating in {"loved", "ok"} and meal.status in {"blocked", "candidate"}:
        meal.status = "active"
    await db.commit()
    await db.refresh(row)
    return MealFeedbackCreateResponse(
        feedback=await _feedback_out(db, row),
        meal_avg_rating=meal.avg_rating,
        meal_status=meal.status,
    )


@meals_router.get("/{meal_id}/feedback")
async def list_feedback(
    meal_id: uuid.UUID, ctx: CurrentContext, db: DbSession
) -> list[MealFeedbackOut]:
    meal_exists = await db.scalar(
        select(Meal.id).where(Meal.id == meal_id, Meal.household_id == ctx.household_id)
    )
    if meal_exists is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal not found")
    rows = list(
        (
            await db.scalars(
                select(MealFeedback)
                .where(
                    MealFeedback.household_id == ctx.household_id, MealFeedback.meal_id == meal_id
                )
                .order_by(MealFeedback.created_at.desc())
            )
        ).all()
    )
    return [await _feedback_out(db, row) for row in rows]
