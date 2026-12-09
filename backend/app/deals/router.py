import uuid
from datetime import date as date_type
from typing import Annotated

from fastapi import APIRouter, Query, Response, status

from app.core.deps import CurrentContext, DbSession, FlyerProviderDep, LLMProviderDep
from app.deals import service
from app.deals.schemas import (
    DealCreateRequest,
    DealImportResponse,
    DealRefreshRequest,
    DealRefreshResponse,
    DealTextImportRequest,
    DealUpdateRequest,
    StoreDealOut,
    WeeklyDealsResponse,
)
from app.shopping.schemas import ShoppingListItemOut
from app.staples.schemas import Category

deals_router = APIRouter(prefix="/deals", tags=["deals"])


def _to_out(row: tuple) -> StoreDealOut:
    deal, store_name, store_slug = row
    deal.store_name = store_name  # transient, consumed by model_validate below
    deal.store_slug = store_slug
    return StoreDealOut.model_validate(deal)


@deals_router.get("")
async def list_deals(
    ctx: CurrentContext,
    db: DbSession,
    week_start: date_type | None = None,
    store_id: uuid.UUID | None = None,
    category: Category | None = None,
    featured_only: bool = False,
    q: Annotated[str | None, Query(max_length=160)] = None,
) -> WeeklyDealsResponse:
    week, rows, last_refreshed = await service.list_deals(
        db,
        ctx,
        week_start=week_start,
        store_id=store_id,
        category=category,
        featured_only=featured_only,
        q=q,
    )
    return WeeklyDealsResponse(
        week_start_date=week,
        deals=[_to_out(row) for row in rows],
        last_refreshed_at=last_refreshed,
    )


@deals_router.post("/refresh")
async def refresh_deals(
    ctx: CurrentContext,
    db: DbSession,
    flyer_provider: FlyerProviderDep,
    data: DealRefreshRequest | None = None,
) -> DealRefreshResponse:
    data = data or DealRefreshRequest()
    week, refreshed, cached, stored, warnings = await service.refresh_deals(
        db, ctx, flyer_provider, data
    )
    return DealRefreshResponse(
        week_start_date=week,
        refreshed_count=refreshed,
        cached_count=cached,
        deals_stored=stored,
        warnings=warnings,
    )


@deals_router.post("", status_code=status.HTTP_201_CREATED)
async def create_deal(data: DealCreateRequest, ctx: CurrentContext, db: DbSession) -> StoreDealOut:
    row = await service.create_deal(db, ctx, data)
    return _to_out(row)


@deals_router.post("/import-text", status_code=status.HTTP_201_CREATED)
async def import_text(
    data: DealTextImportRequest,
    ctx: CurrentContext,
    db: DbSession,
    llm: LLMProviderDep,
) -> DealImportResponse:
    week, rows, skipped = await service.import_text_deals(
        db,
        ctx,
        llm,
        store_id=data.store_id,
        raw_text=data.raw_text,
        week_start_date=data.week_start_date,
    )
    return DealImportResponse(
        week_start_date=week,
        created=[_to_out(row) for row in rows],
        skipped_count=skipped,
    )


@deals_router.post("/{deal_id}/add-to-list")
async def add_deal_to_list(
    deal_id: uuid.UUID, ctx: CurrentContext, db: DbSession, response: Response
) -> ShoppingListItemOut:
    from app.shopping.router import _item_out

    row, created, shopping = await service.add_deal_to_list(db, ctx, deal_id)
    if created:
        response.status_code = status.HTTP_201_CREATED
    return await _item_out(db, ctx, shopping, row.id)


@deals_router.patch("/{deal_id}")
async def update_deal(
    deal_id: uuid.UUID, data: DealUpdateRequest, ctx: CurrentContext, db: DbSession
) -> StoreDealOut:
    row = await service.update_deal(db, ctx, deal_id, data)
    return _to_out(row)


@deals_router.delete("/{deal_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_deal(deal_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> None:
    await service.delete_deal(db, ctx, deal_id)
