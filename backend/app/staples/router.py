import uuid
from typing import Annotated

from fastapi import APIRouter, Query, status

from app.core.deps import CurrentContext, DbSession
from app.staples import service
from app.staples.presets import STARTER_PACK
from app.staples.schemas import (
    StapleBulkCreateRequest,
    StapleBulkCreateResponse,
    StapleCreateRequest,
    StapleGroup,
    StapleOut,
    StaplePresetOut,
    StapleUpdateRequest,
    StockMode,
)

staples_router = APIRouter(prefix="/staples", tags=["staples"])


@staples_router.get("/starter-pack")
async def starter_pack(
    ctx: CurrentContext,
    stock_mode: StockMode | None = None,
) -> list[StaplePresetOut]:
    if stock_mode is None:
        return STARTER_PACK
    return [preset for preset in STARTER_PACK if preset.stock_mode == stock_mode]


@staples_router.get("")
async def list_staples(
    ctx: CurrentContext,
    db: DbSession,
    group: StapleGroup | None = None,
    store_id: uuid.UUID | None = None,
    active_only: bool = False,
    stock_mode: StockMode | None = None,
    q: Annotated[str | None, Query(max_length=160)] = None,
) -> list[StapleOut]:
    staples = await service.list_staples(
        db, ctx, group=group, store_id=store_id, active_only=active_only, stock_mode=stock_mode, q=q
    )
    return [StapleOut.model_validate(staple) for staple in staples]


@staples_router.post("", status_code=status.HTTP_201_CREATED)
async def create_staple(data: StapleCreateRequest, ctx: CurrentContext, db: DbSession) -> StapleOut:
    staple = await service.create_staple(db, ctx, data)
    return StapleOut.model_validate(staple)


@staples_router.post("/bulk", status_code=status.HTTP_201_CREATED)
async def bulk_create_staples(
    data: StapleBulkCreateRequest, ctx: CurrentContext, db: DbSession
) -> StapleBulkCreateResponse:
    created, skipped = await service.bulk_create_staples(db, ctx, data)
    return StapleBulkCreateResponse(
        created=[StapleOut.model_validate(staple) for staple in created],
        skipped_count=skipped,
    )


@staples_router.post("/{staple_id}/add-to-list")
async def add_staple_to_list(staple_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> StapleOut:
    staple, _row = await service.add_staple_to_list(db, ctx, staple_id)
    return StapleOut.model_validate(staple)


@staples_router.patch("/{staple_id}")
async def update_staple(
    staple_id: uuid.UUID, data: StapleUpdateRequest, ctx: CurrentContext, db: DbSession
) -> StapleOut:
    staple = await service.update_staple(db, ctx, staple_id, data)
    return StapleOut.model_validate(staple)


@staples_router.delete("/{staple_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_staple(staple_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> None:
    await service.delete_staple(db, ctx, staple_id)
