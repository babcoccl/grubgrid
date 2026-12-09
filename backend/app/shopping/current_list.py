import uuid

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import AuthContext
from app.deals.service import current_week_start
from app.households.models import Household
from app.shopping.models import ShoppingList, ShoppingListItem


async def household_timezone(db: AsyncSession, ctx: AuthContext) -> str:
    tz = await db.scalar(select(Household.timezone).where(Household.id == ctx.household_id))
    return tz or "America/New_York"


async def lock_shopping_list_week(db: AsyncSession, ctx: AuthContext, week: object) -> None:
    """Serialize first-time creation of a week's list across concurrent sessions.

    Transaction-scoped advisory lock: a row lock cannot protect a row that does
    not exist yet. A `uq_shopping_lists_household_week_standalone` partial unique
    index is planned for the next migration (Phase 4 / 0016) as belt-and-suspenders
    DB enforcement.
    """
    lock_key = f"shopping-list:{ctx.household_id}:{week}"
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"), {"lock_key": lock_key}
    )


async def get_or_create_current_list(db: AsyncSession, ctx: AuthContext) -> ShoppingList:
    """Find the current week's shopping list (plan-linked preferred), or create one."""
    tz = await household_timezone(db, ctx)
    week = current_week_start(tz)
    await lock_shopping_list_week(db, ctx, week)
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
        .with_for_update()
    )
    if shopping is None:
        shopping = ShoppingList(
            household_id=ctx.household_id,
            meal_plan_id=None,
            title="Weekly Shopping List",
            week_start_date=week,
            status="draft",
        )
        db.add(shopping)
        await db.flush()
    return shopping


async def upsert_list_item(
    db: AsyncSession,
    ctx: AuthContext,
    shopping: ShoppingList,
    *,
    canonical_name: str,
    display_name: str,
    category: str,
    store_id: uuid.UUID | None,
    deal_badge: str | None,
    source_type: str,
    quantity: float | None = None,
    unit: str | None = None,
) -> tuple[ShoppingListItem, bool]:
    """Add or revive an item on the list. Returns (item, created).

    Idempotent: a non-purchased item with the same canonical name and store is
    updated in place instead of duplicated.
    """
    from app.shopping.aggregator import grocery_merge_key
    from app.shopping.router import load_product_links_map, resolve_household_product_link

    stmt = select(ShoppingListItem).where(
        ShoppingListItem.shopping_list_id == shopping.id,
        ShoppingListItem.household_id == ctx.household_id,
        ShoppingListItem.status != "purchased",
    )
    if store_id is not None:
        stmt = stmt.where(ShoppingListItem.store_id == store_id)
    # When the incoming item is unassigned, match any same-canonical row regardless
    # of store — the list generator aggregates by canonical name alone, so a
    # store-assigned row already covers this grocery.
    candidates = list((await db.scalars(stmt)).all())
    merge_key = grocery_merge_key(canonical_name)
    row = next((r for r in candidates if r.canonical_name == canonical_name), None)
    if row is None:
        row = next(
            (r for r in candidates if grocery_merge_key(r.canonical_name) == merge_key),
            None,
        )
    if row is not None:
        row.status = "needed"
        if deal_badge is not None:
            row.deal_badge = deal_badge
        await db.flush()
        return row, False

    links_by_key = await load_product_links_map(db, ctx)
    link_url, link_label = resolve_household_product_link(links_by_key, canonical_name, store_id)
    from app.shopping.aggregator import format_number, normalize_unit

    normalized_unit = normalize_unit(unit)
    quantity_display = (
        f"{format_number(quantity)}{f' {normalized_unit}' if normalized_unit else ''}"
        if quantity is not None
        else None
    )
    row = ShoppingListItem(
        household_id=ctx.household_id,
        shopping_list_id=shopping.id,
        store_id=store_id,
        canonical_name=canonical_name,
        display_name=display_name,
        quantity=quantity,
        unit=normalized_unit,
        quantity_display=quantity_display,
        category=category,
        source_type=source_type,
        source_meal_ids=[],
        deal_badge=deal_badge,
        status="needed",
        preferred_product_url=link_url,
        preferred_product_label=link_label if link_url else None,
    )
    db.add(row)
    await db.flush()
    return row, True
