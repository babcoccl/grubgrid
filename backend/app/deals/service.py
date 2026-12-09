import logging
import uuid
from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, status
from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.flyers.base import FlyerProvider
from app.adapters.llm.base import LLMProvider
from app.core.deps import AuthContext
from app.deals.models import StoreDeal
from app.deals.schemas import (
    DealCreateRequest,
    DealRefreshRequest,
    DealUpdateRequest,
    ExtractedDealsResult,
)
from app.households.models import Household, HouseholdStore
from app.shopping.models import ShoppingList, ShoppingListItem
from app.staples.schemas import canonicalize
from app.staples.service import verify_store_in_household

logger = logging.getLogger(__name__)

CACHE_MAX_AGE = timedelta(days=6)

# Display-label aliases so searches like "seafood" or "eggs" match canonical categories.
CATEGORY_ALIASES: dict[str, tuple[str, ...]] = {
    "produce": ("produce", "fruit", "fruits", "vegetable", "vegetables"),
    "meat": ("meat", "seafood", "fish", "deli", "meat & seafood"),
    "dairy": ("dairy", "eggs", "egg", "cheese", "milk", "dairy & eggs"),
    "bakery": ("bakery", "bread", "baked"),
    "frozen": ("frozen",),
    "pantry": ("pantry", "canned", "dry goods"),
    "household": ("household", "cleaning", "paper goods"),
    "other": ("other",),
}


def _flipp_deal_identity(item_name: str, raw_payload: dict[str, Any]) -> str:
    flyer_item_id = raw_payload.get("flyer_item_id")
    if flyer_item_id not in (None, ""):
        return f"flyer:{flyer_item_id}"
    return f"name:{canonicalize(item_name)}"


def current_week_start(timezone_name: str, reference_date: date | None = None) -> date:
    """Sunday starting the week containing reference_date (or today) in the given timezone."""
    try:
        tz = ZoneInfo(timezone_name)
    except (ZoneInfoNotFoundError, ValueError):
        tz = ZoneInfo("America/New_York")
    today = reference_date or datetime.now(tz).date()
    return today - timedelta(days=(today.weekday() + 1) % 7)


async def _household_timezone(db: AsyncSession, ctx: AuthContext) -> str:
    tz = await db.scalar(select(Household.timezone).where(Household.id == ctx.household_id))
    return tz or "America/New_York"


async def _out_rows(
    db: AsyncSession, ctx: AuthContext, deals: Sequence[StoreDeal]
) -> list[tuple[StoreDeal, str, str]]:
    if not deals:
        return []
    stores = (
        await db.execute(
            select(HouseholdStore.id, HouseholdStore.name, HouseholdStore.chain_slug).where(
                HouseholdStore.household_id == ctx.household_id,
                HouseholdStore.id.in_({deal.store_id for deal in deals}),
            )
        )
    ).all()
    names = {row.id: (row.name, row.chain_slug) for row in stores}
    return [(deal, *names.get(deal.store_id, ("Unknown", ""))) for deal in deals]


async def list_deals(
    db: AsyncSession,
    ctx: AuthContext,
    *,
    week_start: date | None,
    store_id: uuid.UUID | None,
    category: str | None,
    featured_only: bool,
    q: str | None,
) -> tuple[date, list[tuple[StoreDeal, str, str]], datetime | None]:
    tz = await _household_timezone(db, ctx)
    week = week_start or current_week_start(tz)
    stmt = select(StoreDeal).where(
        StoreDeal.household_id == ctx.household_id,
        StoreDeal.week_start_date == week,
    )
    if store_id is not None:
        stmt = stmt.where(StoreDeal.store_id == store_id)
    if category is not None:
        stmt = stmt.where(StoreDeal.category == category)
    if featured_only:
        stmt = stmt.where(StoreDeal.is_featured.is_(True))
    if q:
        escaped = q.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pattern = f"%{escaped}%"
        q_lower = q.strip().lower()
        matched_categories = {
            canonical
            for canonical, aliases in CATEGORY_ALIASES.items()
            if any(alias in q_lower or q_lower in alias for alias in aliases)
        }
        conditions = [
            StoreDeal.item_name.ilike(pattern, escape="\\"),
            StoreDeal.normalized_ingredient.ilike(pattern, escape="\\"),
            StoreDeal.category.ilike(pattern, escape="\\"),
            HouseholdStore.name.ilike(pattern, escape="\\"),
            HouseholdStore.chain_slug.ilike(pattern, escape="\\"),
        ]
        if matched_categories:
            conditions.append(StoreDeal.category.in_(sorted(matched_categories)))
        stmt = stmt.outerjoin(
            HouseholdStore,
            (HouseholdStore.id == StoreDeal.store_id)
            & (HouseholdStore.household_id == ctx.household_id),
        ).where(or_(*conditions))
    stmt = stmt.order_by(
        StoreDeal.is_featured.desc(),
        StoreDeal.store_id,
        StoreDeal.category,
        StoreDeal.item_name,
    )
    deals = (await db.scalars(stmt)).all()
    last_refreshed = await db.scalar(
        select(func.max(StoreDeal.updated_at)).where(
            StoreDeal.household_id == ctx.household_id,
            StoreDeal.week_start_date == week,
            StoreDeal.source_adapter == "flipp",
        )
    )
    return week, await _out_rows(db, ctx, deals), last_refreshed


async def refresh_deals(
    db: AsyncSession,
    ctx: AuthContext,
    flyer_provider: FlyerProvider,
    data: DealRefreshRequest,
) -> tuple[date, int, int, int, list[str]]:
    household = await db.scalar(select(Household).where(Household.id == ctx.household_id))
    if household is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    if not household.zip_code:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "Set your household ZIP code in Settings before refreshing flyers.",
        )
    tz = household.timezone or "America/New_York"
    week = data.week_start or current_week_start(tz)

    if data.store_ids is not None:
        for store_id in data.store_ids:
            await verify_store_in_household(db, ctx, store_id)
        stores = (
            await db.scalars(
                select(HouseholdStore).where(
                    HouseholdStore.household_id == ctx.household_id,
                    HouseholdStore.id.in_(data.store_ids),
                )
            )
        ).all()
    else:
        stores = (
            await db.scalars(
                select(HouseholdStore).where(
                    HouseholdStore.household_id == ctx.household_id,
                    HouseholdStore.supports_flyers.is_(True),
                )
            )
        ).all()
    if not stores:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "Add at least one flyer-enabled store in Settings."
        )

    cutoff = datetime.now(UTC) - CACHE_MAX_AGE
    cached_count = 0
    refreshed_count = 0
    deals_stored = 0
    warnings: list[str] = []

    to_refresh: list[HouseholdStore] = []
    for store in stores:
        if not data.force:
            recent = await db.scalar(
                select(func.max(StoreDeal.updated_at)).where(
                    StoreDeal.household_id == ctx.household_id,
                    StoreDeal.store_id == store.id,
                    StoreDeal.week_start_date == week,
                    StoreDeal.source_adapter == "flipp",
                )
            )
            if recent is not None:
                recent_utc = recent if recent.tzinfo else recent.replace(tzinfo=UTC)
                if recent_utc >= cutoff:
                    cached_count += 1
                    continue
        to_refresh.append(store)

    if to_refresh:
        raw_deals = await flyer_provider.fetch_weekly_deals(
            zip_code=household.zip_code, store_slugs=[store.chain_slug for store in to_refresh]
        )
        warnings.extend(getattr(flyer_provider, "last_warnings", []) or [])

    for store in to_refresh:
        store_raws = [deal for deal in raw_deals if deal.store_slug == store.chain_slug]
        fetch_failed = any(store.chain_slug in warning for warning in warnings)
        if not store_raws:
            if fetch_failed:
                # Keep prior rows rather than wiping deals on a transient error.
                continue
            warnings.append(f"No flyer deals returned for {store.name}.")
        # Starred flipp items that survive the refresh keep their star.
        starred = set(
            (
                await db.scalars(
                    select(StoreDeal.normalized_ingredient).where(
                        StoreDeal.household_id == ctx.household_id,
                        StoreDeal.store_id == store.id,
                        StoreDeal.week_start_date == week,
                        StoreDeal.is_featured.is_(True),
                    )
                )
            ).all()
        )
        existing_rows = list(
            (
                await db.scalars(
                    select(StoreDeal).where(
                        StoreDeal.household_id == ctx.household_id,
                        StoreDeal.store_id == store.id,
                        StoreDeal.week_start_date == week,
                        StoreDeal.source_adapter == "flipp",
                    )
                )
            ).all()
        )
        existing_by_identity: dict[str, StoreDeal] = {}
        for existing_row in existing_rows:
            existing_by_identity.setdefault(
                _flipp_deal_identity(existing_row.item_name, existing_row.raw_payload or {}),
                existing_row,
            )

        retained_ids: set[uuid.UUID] = set()
        seen_incoming: set[str] = set()
        for raw in store_raws:
            normalized = (raw.normalized_ingredient or canonicalize(raw.item_name))[:160]
            identity = _flipp_deal_identity(raw.item_name, raw.raw_payload)
            if identity in seen_incoming:
                continue
            seen_incoming.add(identity)
            row = existing_by_identity.get(identity)
            if row is not None and row.id not in retained_ids:
                row.valid_through = raw.valid_through
                row.item_name = raw.item_name[:240]
                row.normalized_ingredient = normalized
                row.sale_price_text = (raw.sale_price_text or "On Sale")[:64]
                row.category = (raw.category or "other")[:32]
                row.image_url = raw.image_url
                row.is_featured = normalized in starred
                row.raw_payload = raw.raw_payload
                retained_ids.add(row.id)
            else:
                db.add(
                    StoreDeal(
                        household_id=ctx.household_id,
                        store_id=store.id,
                        week_start_date=week,
                        valid_through=raw.valid_through,
                        item_name=raw.item_name[:240],
                        normalized_ingredient=normalized,
                        sale_price_text=(raw.sale_price_text or "On Sale")[:64],
                        category=(raw.category or "other")[:32],
                        image_url=raw.image_url,
                        source_adapter="flipp",
                        is_featured=normalized in starred,
                        raw_payload=raw.raw_payload,
                    )
                )
            deals_stored += 1
        for existing_row in existing_rows:
            if existing_row.id not in retained_ids:
                await db.delete(existing_row)
        refreshed_count += 1

    await db.commit()
    return week, refreshed_count, cached_count, deals_stored, warnings


def _resolve_week(week_start_date: date | None, tz: str) -> date:
    return week_start_date or current_week_start(tz)


async def create_deal(
    db: AsyncSession, ctx: AuthContext, data: DealCreateRequest
) -> tuple[StoreDeal, str, str]:
    await verify_store_in_household(db, ctx, data.store_id)
    tz = await _household_timezone(db, ctx)
    deal = StoreDeal(
        household_id=ctx.household_id,
        store_id=data.store_id,
        week_start_date=_resolve_week(data.week_start_date, tz),
        valid_through=data.valid_through,
        item_name=data.item_name.strip(),
        normalized_ingredient=(data.normalized_ingredient or canonicalize(data.item_name))[:160],
        sale_price_text=data.sale_price_text,
        category=data.category,
        image_url=data.image_url,
        source_adapter="manual",
        is_featured=data.is_featured,
    )
    db.add(deal)
    await db.commit()
    await db.refresh(deal)
    return deal, *await _store_names(db, ctx, data.store_id)


async def _store_names(db: AsyncSession, ctx: AuthContext, store_id: uuid.UUID) -> tuple[str, str]:
    row = (
        await db.execute(
            select(HouseholdStore.name, HouseholdStore.chain_slug).where(
                HouseholdStore.id == store_id,
                HouseholdStore.household_id == ctx.household_id,
            )
        )
    ).first()
    return (row.name, row.chain_slug) if row else ("Unknown", "")


IMPORT_SYSTEM_PROMPT = (
    "You extract grocery store weekly sale items from pasted flyer or circular text. "
    "Return structured JSON matching the requested schema. Normalize each item to a "
    "clean grocery-matchable ingredient name, keep the sale price text short "
    '(e.g. "$3.99/lb", "2/$5.00", "On Sale"), and assign one of the canonical '
    "categories: produce, meat, dairy, pantry, frozen, bakery, household, other. "
    "Extract at most 60 items; skip non-grocery clutter."
)


async def import_text_deals(
    db: AsyncSession,
    ctx: AuthContext,
    llm: LLMProvider,
    *,
    store_id: uuid.UUID,
    raw_text: str,
    week_start_date: date | None,
) -> tuple[date, list[tuple[StoreDeal, str, str]], int]:
    await verify_store_in_household(db, ctx, store_id)
    tz = await _household_timezone(db, ctx)
    week = _resolve_week(week_start_date, tz)
    store_name, store_slug = await _store_names(db, ctx, store_id)

    try:
        result = await llm.complete_json(
            system_prompt=IMPORT_SYSTEM_PROMPT,
            user_prompt=(
                f"Store: {store_name}. Weekly ad cycle starting {week.isoformat()}.\n\n"
                f"Flyer text:\n{raw_text}"
            ),
            response_model=ExtractedDealsResult,
        )
    except Exception:
        logger.exception("LLM deal extraction failed")
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "Could not extract deals from flyer text; try pasting shorter deal lines "
            "or adding items manually.",
        ) from None

    existing = set(
        (
            await db.scalars(
                select(StoreDeal.item_name).where(
                    StoreDeal.household_id == ctx.household_id,
                    StoreDeal.store_id == store_id,
                    StoreDeal.week_start_date == week,
                )
            )
        ).all()
    )
    existing_canonicals = {canonicalize(name) for name in existing}

    created: list[StoreDeal] = []
    skipped = 0
    seen: set[str] = set()
    for item in result.deals:
        key = canonicalize(item.item_name)
        if not key or key in existing_canonicals or key in seen:
            skipped += 1
            continue
        seen.add(key)
        deal = StoreDeal(
            household_id=ctx.household_id,
            store_id=store_id,
            week_start_date=week,
            valid_through=item.valid_through,
            item_name=item.item_name.strip()[:240],
            normalized_ingredient=(item.normalized_ingredient or canonicalize(item.item_name))[
                :160
            ],
            sale_price_text=item.sale_price_text[:64],
            category=item.category,
            source_adapter="manual_llm",
        )
        db.add(deal)
        created.append(deal)
    await db.commit()
    for deal in created:
        await db.refresh(deal)
    return week, [(deal, store_name, store_slug) for deal in created], skipped


async def update_deal(
    db: AsyncSession, ctx: AuthContext, deal_id: uuid.UUID, data: DealUpdateRequest
) -> tuple[StoreDeal, str, str]:
    deal = await db.scalar(
        select(StoreDeal).where(
            StoreDeal.id == deal_id,
            StoreDeal.household_id == ctx.household_id,
        )
    )
    if deal is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Deal not found")
    if data.is_featured is not None:
        deal.is_featured = data.is_featured
    if data.item_name is not None:
        deal.item_name = data.item_name.strip()
    if data.normalized_ingredient is not None:
        deal.normalized_ingredient = data.normalized_ingredient[:160]
    if data.sale_price_text is not None:
        deal.sale_price_text = data.sale_price_text[:64]
    if data.category is not None:
        deal.category = data.category
    if data.clear_valid_through:
        deal.valid_through = None
    elif "valid_through" in data.model_fields_set:
        deal.valid_through = data.valid_through
    await db.commit()
    await db.refresh(deal)
    return deal, *await _store_names(db, ctx, deal.store_id)


async def delete_deal(db: AsyncSession, ctx: AuthContext, deal_id: uuid.UUID) -> None:
    deleted = await db.scalar(
        delete(StoreDeal)
        .where(
            StoreDeal.id == deal_id,
            StoreDeal.household_id == ctx.household_id,
        )
        .returning(StoreDeal.id)
    )
    if deleted is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Deal not found")
    await db.commit()


async def add_deal_to_list(
    db: AsyncSession, ctx: AuthContext, deal_id: uuid.UUID
) -> tuple[ShoppingListItem, bool, ShoppingList]:
    """Add a deal to the current week's shopping list.

    Returns (item_row, created, shopping_list).
    """
    from app.shopping.current_list import get_or_create_current_list, upsert_list_item

    deal = await db.scalar(
        select(StoreDeal).where(
            StoreDeal.id == deal_id,
            StoreDeal.household_id == ctx.household_id,
        )
    )
    if deal is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Deal not found")
    store = await db.scalar(
        select(HouseholdStore).where(
            HouseholdStore.id == deal.store_id,
            HouseholdStore.household_id == ctx.household_id,
        )
    )
    store_name = store.name if store else ""
    canonical = (deal.normalized_ingredient or canonicalize(deal.item_name))[:160]
    badge = f"{store_name} {deal.sale_price_text}".strip()[:160]
    shopping = await get_or_create_current_list(db, ctx)
    row, created = await upsert_list_item(
        db,
        ctx,
        shopping,
        canonical_name=canonical,
        display_name=deal.item_name,
        category=deal.category,
        store_id=deal.store_id,
        deal_badge=badge,
        source_type="manual",
    )
    await db.commit()
    return row, created, shopping
