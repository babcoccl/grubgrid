import uuid
from collections.abc import Sequence

from fastapi import HTTPException, status
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import AuthContext
from app.households.models import HouseholdStore
from app.staples.models import PantryStaple
from app.staples.schemas import (
    StapleBulkCreateRequest,
    StapleCreateRequest,
    StapleUpdateRequest,
    canonicalize,
)


async def sync_staple_product_link(
    db: AsyncSession, ctx: AuthContext, staple: PantryStaple
) -> None:
    """Keep household_product_links in sync with a staple's saved product URL."""
    from app.shopping.product_links import upsert_household_product_link

    url = (staple.preferred_product_url or "").strip()
    if not url.startswith("https://"):
        return
    await upsert_household_product_link(
        db,
        ctx,
        canonical=staple.canonical_name,
        store_id=staple.default_store_id,
        product_url=url,
    )


async def verify_store_in_household(
    db: AsyncSession, ctx: AuthContext, store_id: uuid.UUID
) -> None:
    exists = await db.scalar(
        select(HouseholdStore.id).where(
            HouseholdStore.id == store_id,
            HouseholdStore.household_id == ctx.household_id,
        )
    )
    if exists is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Store not found in household")


async def list_staples(
    db: AsyncSession,
    ctx: AuthContext,
    *,
    group: str | None = None,
    store_id: uuid.UUID | None = None,
    active_only: bool = False,
    stock_mode: str | None = None,
    q: str | None = None,
) -> Sequence[PantryStaple]:
    stmt = select(PantryStaple).where(PantryStaple.household_id == ctx.household_id)
    if stock_mode is not None:
        stmt = stmt.where(PantryStaple.stock_mode == stock_mode)
    if group is not None:
        stmt = stmt.where(PantryStaple.staple_group == group)
    if store_id is not None:
        stmt = stmt.where(PantryStaple.default_store_id == store_id)
    if active_only:
        stmt = stmt.where(PantryStaple.is_active.is_(True))
    if q:
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(
                PantryStaple.display_name.ilike(pattern),
                PantryStaple.canonical_name.ilike(pattern),
            )
        )
    stmt = stmt.order_by(
        PantryStaple.staple_group, PantryStaple.category, PantryStaple.display_name
    )
    return (await db.scalars(stmt)).all()


def _apply_create(store: PantryStaple, data: StapleCreateRequest) -> None:
    store.display_name = data.display_name.strip()
    store.canonical_name = canonicalize(data.display_name)
    store.default_quantity = data.default_quantity
    store.default_unit = data.default_unit
    store.category = data.category
    store.staple_group = data.staple_group
    store.cadence = data.cadence
    store.stock_mode = data.stock_mode
    store.default_store_id = data.default_store_id
    store.is_active = data.is_active
    store.preferred_product_url = data.preferred_product_url
    store.notes = data.notes


async def create_staple(
    db: AsyncSession, ctx: AuthContext, data: StapleCreateRequest
) -> PantryStaple:
    if data.default_store_id is not None:
        await verify_store_in_household(db, ctx, data.default_store_id)
    canonical = canonicalize(data.display_name)
    existing = await db.scalar(
        select(PantryStaple.id).where(
            PantryStaple.household_id == ctx.household_id,
            PantryStaple.canonical_name == canonical,
        )
    )
    if existing is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Staple with this name already exists")
    staple = PantryStaple(household_id=ctx.household_id)
    _apply_create(staple, data)
    db.add(staple)
    await db.flush()
    await sync_staple_product_link(db, ctx, staple)
    await db.commit()
    await db.refresh(staple)
    return staple


async def bulk_create_staples(
    db: AsyncSession, ctx: AuthContext, data: StapleBulkCreateRequest
) -> tuple[list[PantryStaple], int]:
    store_ids = {item.default_store_id for item in data.items if item.default_store_id is not None}
    for store_id in store_ids:
        await verify_store_in_household(db, ctx, store_id)
    existing_canonicals = set(
        (
            await db.scalars(
                select(PantryStaple.canonical_name).where(
                    PantryStaple.household_id == ctx.household_id
                )
            )
        ).all()
    )
    created: list[PantryStaple] = []
    skipped = 0
    seen: set[str] = set()
    for item in data.items:
        canonical = canonicalize(item.display_name)
        if canonical in existing_canonicals or canonical in seen:
            skipped += 1
            continue
        seen.add(canonical)
        staple = PantryStaple(household_id=ctx.household_id)
        _apply_create(staple, item)
        db.add(staple)
        created.append(staple)
    await db.flush()
    for staple in created:
        await sync_staple_product_link(db, ctx, staple)
    await db.commit()
    for staple in created:
        await db.refresh(staple)
    return created, skipped


async def update_staple(
    db: AsyncSession, ctx: AuthContext, staple_id: uuid.UUID, data: StapleUpdateRequest
) -> PantryStaple:
    staple = await db.scalar(
        select(PantryStaple).where(
            PantryStaple.id == staple_id,
            PantryStaple.household_id == ctx.household_id,
        )
    )
    if staple is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Staple not found")
    previous_store_id = staple.default_store_id
    previous_product_url = staple.preferred_product_url
    if data.display_name is not None:
        canonical = canonicalize(data.display_name)
        conflict = await db.scalar(
            select(PantryStaple.id).where(
                PantryStaple.household_id == ctx.household_id,
                PantryStaple.canonical_name == canonical,
                PantryStaple.id != staple.id,
            )
        )
        if conflict is not None:
            raise HTTPException(status.HTTP_409_CONFLICT, "Staple with this name already exists")
        staple.display_name = data.display_name.strip()
        staple.canonical_name = canonical
    fields = data.model_fields_set
    if "default_quantity" in fields:
        staple.default_quantity = data.default_quantity
    if "default_unit" in fields:
        staple.default_unit = data.default_unit
    if data.category is not None:
        staple.category = data.category
    if data.staple_group is not None:
        staple.staple_group = data.staple_group
    if data.cadence is not None:
        staple.cadence = data.cadence
    if data.stock_mode is not None:
        staple.stock_mode = data.stock_mode
    if data.clear_default_store:
        staple.default_store_id = None
    elif "default_store_id" in fields:
        if data.default_store_id is not None:
            await verify_store_in_household(db, ctx, data.default_store_id)
        staple.default_store_id = data.default_store_id
    if data.is_active is not None:
        staple.is_active = data.is_active
    if data.clear_preferred_product_url:
        staple.preferred_product_url = None
    elif "preferred_product_url" in fields:
        staple.preferred_product_url = data.preferred_product_url
    if "notes" in fields:
        staple.notes = data.notes
    if (
        staple.default_store_id != previous_store_id
        and staple.preferred_product_url == previous_product_url
    ):
        staple.preferred_product_url = None
    await db.flush()
    await sync_staple_product_link(db, ctx, staple)
    await db.commit()
    await db.refresh(staple)
    return staple


async def delete_staple(db: AsyncSession, ctx: AuthContext, staple_id: uuid.UUID) -> None:
    deleted = await db.scalar(
        delete(PantryStaple)
        .where(
            PantryStaple.id == staple_id,
            PantryStaple.household_id == ctx.household_id,
        )
        .returning(PantryStaple.id)
    )
    if deleted is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Staple not found")
    await db.commit()


async def add_staple_to_list(
    db: AsyncSession, ctx: AuthContext, staple_id: uuid.UUID
) -> tuple[PantryStaple, object | None]:
    """Mark a staple active and add it to the current week's shopping list if one exists.

    Returns (staple, item_row_or_none).
    """
    from app.deals.service import current_week_start
    from app.shopping.current_list import (
        get_or_create_current_list,
        household_timezone,
        upsert_list_item,
    )
    from app.shopping.models import ShoppingList

    staple = await db.scalar(
        select(PantryStaple).where(
            PantryStaple.id == staple_id,
            PantryStaple.household_id == ctx.household_id,
        )
    )
    if staple is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Staple not found")
    staple.is_active = True
    tz = await household_timezone(db, ctx)
    week = current_week_start(tz)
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
    if shopping is None:
        shopping = await get_or_create_current_list(db, ctx)
    row, _created = await upsert_list_item(
        db,
        ctx,
        shopping,
        canonical_name=staple.canonical_name,
        display_name=staple.display_name,
        category=staple.category,
        store_id=staple.default_store_id,
        deal_badge=None,
        # An explicit add-to-list for an always-on-hand pantry item is a one-off
        # restock request: manual rows survive list regeneration, while "staple"
        # rows are rebuilt only for buy-regularly staples and would be lost.
        source_type="manual" if staple.stock_mode == "always_on_hand" else "staple",
        quantity=float(staple.default_quantity) if staple.default_quantity is not None else None,
        unit=staple.default_unit,
    )
    await db.commit()
    await db.refresh(staple)
    return staple, row
