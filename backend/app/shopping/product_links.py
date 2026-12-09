import uuid

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import AuthContext, CurrentContext, DbSession
from app.households.models import HouseholdStore
from app.shopping.models import HouseholdProductLink, ShoppingListItem
from app.shopping.schemas import ProductLinkOut, ProductLinkUpsertRequest
from app.staples.models import PantryStaple
from app.staples.schemas import canonicalize
from app.staples.service import verify_store_in_household

product_links_router = APIRouter(prefix="/product-links", tags=["product-links"])


async def _links_out(
    rows: list[HouseholdProductLink], db: AsyncSession, ctx: AuthContext
) -> list[ProductLinkOut]:
    stores = {
        store.id: store
        for store in (
            await db.scalars(
                select(HouseholdStore).where(HouseholdStore.household_id == ctx.household_id)
            )
        ).all()
    }
    out: list[ProductLinkOut] = []
    for row in rows:
        store = stores.get(row.store_id) if row.store_id is not None else None
        out.append(
            ProductLinkOut(
                id=row.id,
                canonical_name=row.canonical_name,
                store_id=row.store_id,
                store_name=store.name if store else None,
                store_slug=store.chain_slug if store else None,
                product_url=row.product_url,
                product_label=row.product_label,
                notes=row.notes,
                created_at=row.created_at,
                updated_at=row.updated_at,
            )
        )
    return out


async def rewrite_product_link_dependents(
    db: AsyncSession,
    ctx: AuthContext,
    *,
    canonical: str,
    store_id: uuid.UUID | None,
    old_url: str,
    new_url: str | None,
    new_label: str | None = None,
) -> None:
    from app.shopping.aggregator import grocery_merge_key

    merge_key = grocery_merge_key(canonical)

    def _matches(name: str) -> bool:
        return name == canonical or grocery_merge_key(name) == merge_key

    # Canonical match is fuzzy (exact or merge-key) in Python: dependent rows
    # saved under a recipe-variant name (e.g. "fresh baby potato") must not
    # keep a stale URL when the household link is edited or deleted.
    item_stmt = select(ShoppingListItem).where(
        ShoppingListItem.household_id == ctx.household_id,
    )
    staple_stmt = select(PantryStaple).where(
        PantryStaple.household_id == ctx.household_id,
    )
    if store_id is not None:
        item_stmt = item_stmt.where(ShoppingListItem.store_id == store_id)
        staple_stmt = staple_stmt.where(
            or_(PantryStaple.default_store_id == store_id, PantryStaple.default_store_id.is_(None))
        )
    store_specific_ids = set(
        (
            await db.scalars(
                select(HouseholdProductLink.store_id).where(
                    HouseholdProductLink.household_id == ctx.household_id,
                    HouseholdProductLink.canonical_name == canonical,
                    HouseholdProductLink.store_id.is_not(None),
                )
            )
        ).all()
    )
    for item in (await db.scalars(item_stmt)).all():
        if not _matches(item.canonical_name):
            continue
        if store_id is None and item.store_id in store_specific_ids:
            continue
        if item.preferred_product_url == old_url:
            item.preferred_product_url = new_url
            item.preferred_product_label = new_label if new_url else None
    for staple in (await db.scalars(staple_stmt)).all():
        if not _matches(staple.canonical_name):
            continue
        if staple.preferred_product_url == old_url:
            staple.preferred_product_url = new_url


async def clear_product_link_dependents(
    db: AsyncSession,
    ctx: AuthContext,
    *,
    canonical: str,
    store_id: uuid.UUID | None,
    product_url: str,
) -> None:
    fallback_url = None
    fallback_label = None
    if store_id is not None:
        fallback = await db.scalar(
            select(HouseholdProductLink).where(
                HouseholdProductLink.household_id == ctx.household_id,
                HouseholdProductLink.canonical_name == canonical,
                HouseholdProductLink.store_id.is_(None),
            )
        )
        if fallback is not None:
            fallback_url = fallback.product_url
            fallback_label = fallback.product_label
    await rewrite_product_link_dependents(
        db,
        ctx,
        canonical=canonical,
        store_id=store_id,
        old_url=product_url,
        new_url=fallback_url,
        new_label=fallback_label,
    )


def _link_out(row: HouseholdProductLink, store: HouseholdStore | None) -> ProductLinkOut:
    return ProductLinkOut(
        id=row.id,
        canonical_name=row.canonical_name,
        store_id=row.store_id,
        store_name=store.name if store else None,
        store_slug=store.chain_slug if store else None,
        product_url=row.product_url,
        product_label=row.product_label,
        notes=row.notes,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


@product_links_router.get("")
async def list_product_links(
    ctx: CurrentContext,
    db: DbSession,
    store_id: uuid.UUID | None = None,
    search: str | None = None,
) -> list[ProductLinkOut]:
    stmt = select(HouseholdProductLink).where(HouseholdProductLink.household_id == ctx.household_id)
    if store_id is not None:
        stmt = stmt.where(HouseholdProductLink.store_id == store_id)
    if search and search.strip():
        pattern = f"%{search.strip().lower()}%"
        stmt = stmt.where(
            or_(
                HouseholdProductLink.canonical_name.ilike(pattern),
                HouseholdProductLink.product_label.ilike(pattern),
            )
        )
    stmt = stmt.order_by(
        HouseholdProductLink.canonical_name.asc(),
        HouseholdProductLink.store_id.asc().nulls_last(),
    )
    rows = list((await db.scalars(stmt)).all())
    return await _links_out(rows, db, ctx)


async def upsert_household_product_link(
    db: AsyncSession,
    ctx: AuthContext,
    *,
    canonical: str,
    store_id: uuid.UUID | None,
    product_url: str,
    product_label: str | None = None,
    notes: str | None = None,
) -> HouseholdProductLink:
    stmt = select(HouseholdProductLink).where(
        HouseholdProductLink.household_id == ctx.household_id,
        HouseholdProductLink.canonical_name == canonical,
    )
    if store_id is None:
        stmt = stmt.where(HouseholdProductLink.store_id.is_(None))
    else:
        stmt = stmt.where(HouseholdProductLink.store_id == store_id)
    row = await db.scalar(stmt)
    previous_url = row.product_url if row is not None else None
    if row is None:
        row = HouseholdProductLink(
            household_id=ctx.household_id,
            canonical_name=canonical,
            store_id=store_id,
            product_url=product_url,
            product_label=product_label.strip() if product_label else None,
            notes=notes.strip() if notes else None,
        )
        db.add(row)
    else:
        row.product_url = product_url
        if product_label is not None:
            row.product_label = product_label.strip() or None
        if notes is not None:
            row.notes = notes.strip() or None
    if previous_url is not None and previous_url != product_url:
        await rewrite_product_link_dependents(
            db,
            ctx,
            canonical=canonical,
            store_id=store_id,
            old_url=previous_url,
            new_url=product_url,
            new_label=row.product_label,
        )
    await db.flush()
    return row


@product_links_router.put("")
async def upsert_product_link(
    data: ProductLinkUpsertRequest, ctx: CurrentContext, db: DbSession
) -> ProductLinkOut:
    if data.store_id is not None:
        await verify_store_in_household(db, ctx, data.store_id)
    canonical = canonicalize(data.item_name)
    if not canonical:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Item name cannot be empty")
    row = await upsert_household_product_link(
        db,
        ctx,
        canonical=canonical,
        store_id=data.store_id,
        product_url=data.product_url,
        product_label=data.product_label,
        notes=data.notes,
    )
    if data.sync_staples:
        stmt = select(PantryStaple).where(
            PantryStaple.household_id == ctx.household_id,
            PantryStaple.canonical_name == canonical,
        )
        if data.store_id is not None:
            stmt = stmt.where(
                or_(
                    PantryStaple.default_store_id == data.store_id,
                    PantryStaple.default_store_id.is_(None),
                )
            )
        staples = list((await db.scalars(stmt)).all())
        for staple in staples:
            staple.preferred_product_url = data.product_url
    await db.commit()
    await db.refresh(row)
    store = None
    if row.store_id is not None:
        store = await db.scalar(
            select(HouseholdStore).where(
                HouseholdStore.id == row.store_id,
                HouseholdStore.household_id == ctx.household_id,
            )
        )
    return _link_out(row, store)


@product_links_router.delete("/{link_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_product_link(link_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> None:
    row = await db.scalar(
        select(HouseholdProductLink).where(
            HouseholdProductLink.id == link_id,
            HouseholdProductLink.household_id == ctx.household_id,
        )
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Product link not found")
    await clear_product_link_dependents(
        db,
        ctx,
        canonical=row.canonical_name,
        store_id=row.store_id,
        product_url=row.product_url,
    )
    await db.delete(row)
    await db.commit()
