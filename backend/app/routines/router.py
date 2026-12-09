import uuid

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import AuthContext, CurrentContext, DbSession
from app.households.models import HouseholdPerson, HouseholdStore
from app.routines.models import RoutineMealItem, RoutineMealTemplate
from app.routines.presets import ROUTINE_PRESETS
from app.routines.schemas import (
    RoutineItemIn,
    RoutineItemOut,
    RoutinePeriod,
    RoutinePresetOut,
    RoutineTemplateCreateRequest,
    RoutineTemplateOut,
    RoutineTemplateUpdateRequest,
)
from app.staples.schemas import canonicalize

routines_router = APIRouter(prefix="/routines", tags=["routines"])


async def _verify_person(db: AsyncSession, ctx: AuthContext, person_id: uuid.UUID | None) -> None:
    if person_id is None:
        return
    exists = await db.scalar(
        select(HouseholdPerson.id).where(
            HouseholdPerson.id == person_id,
            HouseholdPerson.household_id == ctx.household_id,
        )
    )
    if exists is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Person not found in household")


async def _verify_item_stores(
    db: AsyncSession, ctx: AuthContext, items: list[RoutineItemIn]
) -> None:
    store_ids = {item.default_store_id for item in items if item.default_store_id is not None}
    if not store_ids:
        return
    rows = await db.scalars(
        select(HouseholdStore.id).where(
            HouseholdStore.household_id == ctx.household_id,
            HouseholdStore.id.in_(store_ids),
        )
    )
    if set(rows.all()) != store_ids:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Store not found in household")


def _template_out(
    template: RoutineMealTemplate,
    people: dict[uuid.UUID, HouseholdPerson],
    stores: dict[uuid.UUID, HouseholdStore],
) -> RoutineTemplateOut:
    person = people.get(template.person_id) if template.person_id else None
    items = sorted(template.items, key=lambda item: (item.sort_order, item.display_name.lower()))
    return RoutineTemplateOut(
        id=template.id,
        period=template.period,
        title=template.title,
        person_id=template.person_id,
        person_name=person.name if person else None,
        person_role=person.role if person else None,
        active_days=[int(day) for day in template.active_days or []],
        is_active=template.is_active,
        notes=template.notes,
        external_calendar_meta=dict(template.external_calendar_meta or {}),
        sort_order=template.sort_order,
        items=[
            RoutineItemOut(
                id=item.id,
                canonical_name=item.canonical_name,
                display_name=item.display_name,
                quantity=float(item.quantity) if item.quantity is not None else None,
                unit=item.unit,
                category=item.category,
                default_store_id=item.default_store_id,
                store_name=(
                    stores[item.default_store_id].name
                    if item.default_store_id in stores and item.default_store_id is not None
                    else None
                ),
                store_slug=(
                    stores[item.default_store_id].chain_slug
                    if item.default_store_id in stores and item.default_store_id is not None
                    else None
                ),
                per_occurrence=item.per_occurrence,
                item_role=item.item_role,
                sort_order=item.sort_order,
            )
            for item in items
        ],
        created_at=template.created_at,
        updated_at=template.updated_at,
    )


async def _hydrate(
    db: AsyncSession, ctx: AuthContext, templates: list[RoutineMealTemplate]
) -> list[RoutineTemplateOut]:
    person_ids = {row.person_id for row in templates if row.person_id is not None}
    people = (
        {
            person.id: person
            for person in (
                await db.scalars(
                    select(HouseholdPerson).where(
                        HouseholdPerson.household_id == ctx.household_id,
                        HouseholdPerson.id.in_(person_ids),
                    )
                )
            ).all()
        }
        if person_ids
        else {}
    )
    stores = {
        store.id: store
        for store in (
            await db.scalars(
                select(HouseholdStore).where(HouseholdStore.household_id == ctx.household_id)
            )
        ).all()
    }
    return [_template_out(template, people, stores) for template in templates]


def _make_items(
    template: RoutineMealTemplate, ctx: AuthContext, items: list[RoutineItemIn]
) -> list[RoutineMealItem]:
    return [
        RoutineMealItem(
            household_id=ctx.household_id,
            template_id=template.id,
            canonical_name=canonicalize(item.display_name),
            display_name=item.display_name,
            quantity=item.quantity,
            unit=item.unit,
            category=item.category,
            default_store_id=item.default_store_id,
            per_occurrence=item.per_occurrence,
            item_role=item.item_role,
            sort_order=index,
        )
        for index, item in enumerate(items)
    ]


async def _get_template(
    db: AsyncSession, ctx: AuthContext, template_id: uuid.UUID, *, lock: bool = False
) -> RoutineMealTemplate:
    stmt = select(RoutineMealTemplate).where(
        RoutineMealTemplate.id == template_id,
        RoutineMealTemplate.household_id == ctx.household_id,
    )
    if lock:
        stmt = stmt.with_for_update()
    row = await db.scalar(stmt)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Routine template not found")
    return row


@routines_router.get("/presets")
async def list_presets(ctx: CurrentContext) -> list[RoutinePresetOut]:
    return ROUTINE_PRESETS


@routines_router.get("")
async def list_routines(
    ctx: CurrentContext,
    db: DbSession,
    period: RoutinePeriod | None = None,
    active_only: bool = False,
) -> list[RoutineTemplateOut]:
    stmt = select(RoutineMealTemplate).where(RoutineMealTemplate.household_id == ctx.household_id)
    if period is not None:
        stmt = stmt.where(RoutineMealTemplate.period == period)
    if active_only:
        stmt = stmt.where(RoutineMealTemplate.is_active.is_(True))
    stmt = stmt.order_by(
        RoutineMealTemplate.period,
        RoutineMealTemplate.sort_order,
        RoutineMealTemplate.title,
    )
    rows = list((await db.scalars(stmt)).all())
    return await _hydrate(db, ctx, rows)


@routines_router.post("", status_code=status.HTTP_201_CREATED)
async def create_routine(
    data: RoutineTemplateCreateRequest, ctx: CurrentContext, db: DbSession
) -> RoutineTemplateOut:
    await _verify_person(db, ctx, data.person_id)
    await _verify_item_stores(db, ctx, data.items)
    row = RoutineMealTemplate(
        household_id=ctx.household_id,
        period=data.period,
        title=data.title,
        person_id=data.person_id,
        active_days=data.active_days,
        is_active=data.is_active,
        notes=data.notes,
    )
    db.add(row)
    await db.flush()
    db.add_all(_make_items(row, ctx, data.items))
    await db.commit()
    row = await _get_template(db, ctx, row.id)
    return (await _hydrate(db, ctx, [row]))[0]


@routines_router.patch("/{template_id}")
async def update_routine(
    template_id: uuid.UUID,
    data: RoutineTemplateUpdateRequest,
    ctx: CurrentContext,
    db: DbSession,
) -> RoutineTemplateOut:
    row = await _get_template(db, ctx, template_id, lock=True)
    fields = data.model_fields_set
    if "person_id" in fields:
        await _verify_person(db, ctx, data.person_id)
    if data.items is not None:
        await _verify_item_stores(db, ctx, data.items)
    if data.period is not None:
        row.period = data.period
    if data.title is not None:
        row.title = data.title
    if "person_id" in fields:
        row.person_id = data.person_id
    if data.active_days is not None:
        row.active_days = data.active_days
    if data.is_active is not None:
        row.is_active = data.is_active
    if "notes" in fields:
        row.notes = data.notes
    if data.sort_order is not None:
        row.sort_order = data.sort_order
    if data.items is not None:
        await db.execute(
            delete(RoutineMealItem).where(
                RoutineMealItem.template_id == row.id,
                RoutineMealItem.household_id == ctx.household_id,
            )
        )
        await db.flush()
        db.add_all(_make_items(row, ctx, data.items))
    await db.commit()
    await db.refresh(row)
    await db.refresh(row, attribute_names=["items"])
    return (await _hydrate(db, ctx, [row]))[0]


@routines_router.delete("/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_routine(template_id: uuid.UUID, ctx: CurrentContext, db: DbSession) -> None:
    row = await _get_template(db, ctx, template_id)
    await db.delete(row)
    await db.commit()
