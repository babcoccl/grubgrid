import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import AuthContext
from app.deals.models import StoreDeal
from app.households.models import Household, HouseholdDaySchedule, HouseholdPerson, HouseholdStore
from app.meals.models import Meal, MealFeedback
from app.meals.pre_prep import sanitize_pre_prep_notes
from app.meals.safety import (
    assess_loaded_meal,
    load_household_allergies,
    load_household_people_profiles,
    load_meal_safety_texts,
)
from app.meals.schemas import MealTags, empty_tags
from app.meals.service import (
    count_children,
    derive_recipe_summary,
    load_meal_components,
    load_meal_ingredients,
)
from app.planner.models import MealPlan, MealPlanDayBreakfast, MealPlanDayLunch, MealPlanSlot
from app.planner.schemas import (
    DayBreakfastOut,
    DayBreakfastUpdateRequest,
    DayLunchUpdateRequest,
    DayPersonLunchOut,
    GenerationSummary,
    MealPlanOut,
    MealPlanSlotOut,
    MealPlanSummaryOut,
    PlanSlotMealOut,
    PrePrepReminderOut,
    SlotDealBadgeOut,
    SlotUpdateRequest,
)
from app.routines.models import RoutineMealTemplate
from app.shopping.schemas import SlotFeedbackSummaryOut


async def get_plan_or_404(
    db: AsyncSession, ctx: AuthContext, plan_id: uuid.UUID, *, for_update: bool = False
) -> MealPlan:
    stmt = select(MealPlan).where(
        MealPlan.id == plan_id,
        MealPlan.household_id == ctx.household_id,
    )
    if for_update:
        stmt = stmt.with_for_update()
    plan = await db.scalar(stmt)
    if plan is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal plan not found")
    return plan


DEFAULT_BREAKFAST_OPTIONS = {
    "cereal",
    "oatmeal",
    "eggs & toast",
    "yogurt & fruit",
    "pancakes / waffles",
    "smoothies",
    "bagels",
}
DEFAULT_LUNCH_OPTIONS = {
    "sandwiches",
    "leftovers",
    "wraps",
    "snack box",
    "soup & crackers",
    "salad",
    "mac & cheese",
}


def _remember_custom_option(
    household: Household | None,
    key: Literal["custom_breakfast_options", "custom_lunch_options"],
    value: str | None,
    defaults: set[str],
) -> None:
    if household is None or value is None:
        return
    settings_json = dict(household.settings_json or {})
    existing = settings_json.get(key, [])
    if not isinstance(existing, list):
        existing = []
    existing = [str(item) for item in existing]
    changed = False
    for segment in value.split(","):
        trimmed = " ".join(segment.split())
        if not trimmed or len(trimmed) > 60:
            continue
        lowered = trimmed.lower()
        if lowered in defaults or lowered in {item.lower() for item in existing}:
            continue
        existing.append(trimmed)
        changed = True
    if changed:
        settings_json[key] = existing[-12:]
        household.settings_json = settings_json


async def get_slot_or_404(
    db: AsyncSession, ctx: AuthContext, plan: MealPlan, slot_id: uuid.UUID
) -> MealPlanSlot:
    slot = await db.scalar(
        select(MealPlanSlot).where(
            MealPlanSlot.id == slot_id,
            MealPlanSlot.meal_plan_id == plan.id,
            MealPlanSlot.household_id == ctx.household_id,
        )
    )
    if slot is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal plan slot not found")
    return slot


def _uuid_strings(values: list[object]) -> list[uuid.UUID]:
    parsed: list[uuid.UUID] = []
    for value in values:
        try:
            parsed.append(value if isinstance(value, uuid.UUID) else uuid.UUID(str(value)))
        except (ValueError, TypeError):
            continue
    return parsed


def _routine_item_summary(template: RoutineMealTemplate, max_items: int = 4) -> str | None:
    names = [
        item.display_name
        for item in sorted(template.items, key=lambda i: (i.sort_order, i.display_name.lower()))
    ]
    if not names:
        return None
    shown = names[:max_items]
    text = ", ".join(shown)
    if len(names) > max_items:
        text += f" +{len(names) - max_items} more"
    return text[:240]


async def _load_day_footer_data(
    db: AsyncSession, ctx: AuthContext, plan: MealPlan
) -> dict[int, tuple[DayBreakfastOut | None, list[DayPersonLunchOut]]]:
    household = await db.scalar(select(Household).where(Household.id == ctx.household_id))
    show_on_week = household.show_breakfast_lunch_on_week if household is not None else True

    templates = list(
        (
            await db.scalars(
                select(RoutineMealTemplate).where(
                    RoutineMealTemplate.household_id == ctx.household_id,
                    RoutineMealTemplate.is_active.is_(True),
                )
            )
        ).all()
    )
    breakfast_templates = [t for t in templates if t.period == "breakfast"]
    lunch_templates = [t for t in templates if t.period == "school_lunch"]

    kids = list(
        (
            await db.scalars(
                select(HouseholdPerson).where(
                    HouseholdPerson.household_id == ctx.household_id,
                    HouseholdPerson.is_active.is_(True),
                    HouseholdPerson.role == "kid",
                )
            )
        ).all()
    )

    breakfast_rows = list(
        (
            await db.scalars(
                select(MealPlanDayBreakfast).where(
                    MealPlanDayBreakfast.household_id == ctx.household_id,
                    MealPlanDayBreakfast.meal_plan_id == plan.id,
                )
            )
        ).all()
    )
    breakfast_by_day = {row.day_of_week: row for row in breakfast_rows}

    lunch_rows = list(
        (
            await db.scalars(
                select(MealPlanDayLunch).where(
                    MealPlanDayLunch.household_id == ctx.household_id,
                    MealPlanDayLunch.meal_plan_id == plan.id,
                )
            )
        ).all()
    )
    lunch_by_day_person: dict[tuple[int, uuid.UUID | None], MealPlanDayLunch] = {
        (row.day_of_week, row.person_id): row for row in lunch_rows
    }

    breakfast_meal_ids = {row.meal_id for row in breakfast_rows if row.meal_id is not None}
    breakfast_meals = (
        {
            meal.id: meal
            for meal in (
                await db.scalars(
                    select(Meal).where(
                        Meal.household_id == ctx.household_id,
                        Meal.id.in_(breakfast_meal_ids),
                    )
                )
            ).all()
        }
        if breakfast_meal_ids
        else {}
    )

    result: dict[int, tuple[DayBreakfastOut | None, list[DayPersonLunchOut]]] = {}
    for day in range(7):
        breakfast_out: DayBreakfastOut | None = None
        override = breakfast_by_day.get(day)
        if override is not None:
            meal = breakfast_meals.get(override.meal_id) if override.meal_id else None
            breakfast_out = DayBreakfastOut(
                mode=override.mode,
                options_text=override.options_text,
                meal_id=override.meal_id if meal is not None else None,
                meal_title=meal.title if meal is not None else None,
                is_override=True,
            )
        else:
            covering = [
                t for t in breakfast_templates if day in [int(d) for d in t.active_days or []]
            ]
            if covering:
                parts: list[str] = []
                seen: set[str] = set()
                for template in covering:
                    for item in sorted(
                        template.items, key=lambda i: (i.sort_order, i.display_name.lower())
                    ):
                        key = item.display_name.lower()
                        if key not in seen:
                            seen.add(key)
                            parts.append(item.display_name)
                if not parts:
                    parts = [t.title for t in covering]
                breakfast_out = DayBreakfastOut(
                    mode="options",
                    options_text=" \u00b7 ".join(parts)[:240],
                    is_override=False,
                )

        lunches: list[DayPersonLunchOut] = []
        lunch_override_rows = [row for (d, _), row in lunch_by_day_person.items() if d == day]
        lunch_routine_covering = [
            t for t in lunch_templates if day in [int(d) for d in t.active_days or []]
        ]
        is_school_weekday = 1 <= day <= 5
        day_has_lunch = (
            bool(lunch_routine_covering)
            or bool(lunch_override_rows)
            or (is_school_weekday and bool(kids))
        )
        if day_has_lunch:

            def _lunch_for(
                person: HouseholdPerson | None,
                day: int = day,
                lunch_routine_covering: list[RoutineMealTemplate] = lunch_routine_covering,
                is_school_weekday: bool = is_school_weekday,
            ) -> DayPersonLunchOut:
                pid = person.id if person is not None else None
                row = lunch_by_day_person.get((day, pid))
                if row is None and pid is not None:
                    row = lunch_by_day_person.get((day, None))
                covering = [
                    t
                    for t in lunch_routine_covering
                    if t.person_id is None or (pid is not None and t.person_id == pid)
                ]
                if row is not None:
                    mode = row.mode
                    is_override = True
                elif covering or (is_school_weekday and person is not None and show_on_week):
                    mode = "pack"
                    is_override = False
                elif is_school_weekday and person is not None:
                    mode = "pack"
                    is_override = False
                else:
                    mode = "pack"
                    is_override = False
                summary = None
                if covering:
                    summary = _routine_item_summary(covering[0])
                return DayPersonLunchOut(
                    person_id=pid,
                    person_name=person.name if person is not None else "Lunch",
                    mode=mode,
                    summary=summary,
                    notes=row.notes if row is not None else None,
                    is_override=is_override,
                )

            if kids:
                lunches = [_lunch_for(kid) for kid in kids]
            elif lunch_routine_covering or lunch_override_rows:
                lunches = [_lunch_for(None)]
        result[day] = (breakfast_out, lunches)
    return result


def _total_minutes(meal: Meal) -> int | None:
    if meal.prep_minutes is None and meal.cook_minutes is None:
        return None
    return (meal.prep_minutes or 0) + (meal.cook_minutes or 0)


def _cooking_methods(meal: Meal) -> list[str]:
    tags = meal.tags if isinstance(meal.tags, dict) else {}
    methods = tags.get("cooking_methods", [])
    return [str(item) for item in methods] if isinstance(methods, list) else []


def _sanitized_meal_pre_prep(value: str | None, meal: Meal | None) -> str | None:
    if meal is None:
        return sanitize_pre_prep_notes(value)
    return sanitize_pre_prep_notes(
        value,
        total_minutes=_total_minutes(meal),
        cooking_methods=_cooking_methods(meal),
    )


async def hydrate_plan(db: AsyncSession, ctx: AuthContext, plan: MealPlan) -> MealPlanOut:
    slots = list(
        (
            await db.scalars(
                select(MealPlanSlot)
                .where(
                    MealPlanSlot.meal_plan_id == plan.id,
                    MealPlanSlot.household_id == ctx.household_id,
                )
                .order_by(MealPlanSlot.day_of_week.asc())
            )
        ).all()
    )
    meal_ids = {slot.meal_id for slot in slots if slot.meal_id is not None}
    meals = (
        list(
            (
                await db.scalars(
                    select(Meal).where(
                        Meal.household_id == ctx.household_id,
                        Meal.id.in_(meal_ids),
                    )
                )
            ).all()
        )
        if meal_ids
        else []
    )
    meals_by_id = {meal.id: meal for meal in meals}
    child_counts = await count_children(db, meals)
    components_by_meal = await load_meal_components(db, meals)
    ingredients_by_meal = await load_meal_ingredients(db, meals)
    ingredient_texts, component_texts = await load_meal_safety_texts(db, meals)
    household_allergies = await load_household_allergies(db, ctx.household_id)
    people = await load_household_people_profiles(db, ctx.household_id)
    schedule_rows = list(
        (
            await db.scalars(
                select(HouseholdDaySchedule).where(
                    HouseholdDaySchedule.household_id == ctx.household_id
                )
            )
        ).all()
    )
    schedules_by_day = {row.day_of_week: row for row in schedule_rows}

    deal_ids = {deal_id for slot in slots for deal_id in _uuid_strings(slot.matched_deal_ids or [])}
    deal_badges: dict[uuid.UUID, SlotDealBadgeOut] = {}
    if deal_ids:
        rows = (
            await db.execute(
                select(StoreDeal, HouseholdStore.name)
                .join(HouseholdStore, HouseholdStore.id == StoreDeal.store_id)
                .where(
                    StoreDeal.household_id == ctx.household_id,
                    HouseholdStore.household_id == ctx.household_id,
                    StoreDeal.id.in_(deal_ids),
                )
            )
        ).all()
        deal_badges = {
            deal.id: SlotDealBadgeOut(
                id=deal.id,
                store_name=store_name,
                item_name=deal.item_name,
                sale_price_text=deal.sale_price_text,
            )
            for deal, store_name in rows
        }

    slot_ids = [slot.id for slot in slots]
    feedback_rows = (
        list(
            (
                await db.scalars(
                    select(MealFeedback)
                    .where(
                        MealFeedback.household_id == ctx.household_id,
                        MealFeedback.meal_plan_slot_id.in_(slot_ids),
                    )
                    .order_by(MealFeedback.created_at.desc())
                )
            ).all()
        )
        if slot_ids
        else []
    )
    slots_by_id = {slot.id: slot for slot in slots}
    latest_by_slot: dict[uuid.UUID, MealFeedback] = {}
    for fb in feedback_rows:
        slot = slots_by_id.get(fb.meal_plan_slot_id) if fb.meal_plan_slot_id is not None else None
        if slot is not None and slot.meal_id == fb.meal_id and slot.id not in latest_by_slot:
            latest_by_slot[slot.id] = fb

    day_footer = await _load_day_footer_data(db, ctx, plan)

    slot_outs: list[MealPlanSlotOut] = []
    pre_prep_reminders: list[PrePrepReminderOut] = []
    for slot in slots:
        meal = meals_by_id.get(slot.meal_id) if slot.meal_id else None
        meal_out = None
        if meal is not None:
            meal_out = PlanSlotMealOut(
                id=meal.id,
                title=meal.title,
                recipe_summary=derive_recipe_summary(
                    meal,
                    components_by_meal.get(meal.id, []),
                    ingredients_by_meal.get(meal.id, []),
                ),
                source_type=meal.source_type,
                source_url=meal.source_url,
                status=meal.status,
                prep_minutes=meal.prep_minutes,
                cook_minutes=meal.cook_minutes,
                kid_variation_notes=meal.kid_variation_notes,
                pre_prep_notes=_sanitized_meal_pre_prep(meal.pre_prep_notes, meal),
                tags=MealTags.model_validate(meal.tags or empty_tags()),
                ingredient_count=child_counts.get(meal.id, (0, 0))[0],
                enrichment_status=meal.enrichment_status,
                enrichment_notice=(
                    str((meal.tags or {}).get("enrichment_notice"))
                    if isinstance(meal.tags, dict) and (meal.tags or {}).get("enrichment_notice")
                    else None
                ),
                avg_rating=meal.avg_rating,
                image_url=(
                    f"/api/v1/meals/{meal.id}/image?v={meal.image_source_id or '1'}"
                    if meal.image_storage_key
                    else None
                ),
                image_source=meal.image_source,
                image_attribution_url=(
                    meal.image_attribution_url if meal.image_storage_key else None
                ),
                image_attribution_label=(
                    meal.image_attribution_label if meal.image_storage_key else None
                ),
            )
        matched = [
            deal_badges[deal_id]
            for deal_id in _uuid_strings(slot.matched_deal_ids or [])
            if deal_id in deal_badges
        ]
        schedule = schedules_by_day.get(slot.day_of_week)
        slot_date = plan.week_start_date + timedelta(days=slot.day_of_week)
        custom_pre_prep = _sanitized_meal_pre_prep(slot.custom_pre_prep_notes, meal)
        meal_pre_prep = (
            _sanitized_meal_pre_prep(meal.pre_prep_notes, meal) if meal is not None else None
        )
        pre_prep_note = custom_pre_prep or meal_pre_prep or ""
        if slot.slot_type == "planned_meal" and meal is not None and pre_prep_note:
            pre_prep_reminders.append(
                PrePrepReminderOut(
                    slot_id=slot.id,
                    day_of_week=slot.day_of_week,
                    slot_date=slot_date,
                    meal_title=meal.title,
                    note=pre_prep_note,
                    schedule_label=schedule.schedule_label if schedule is not None else None,
                )
            )
        slot_outs.append(
            MealPlanSlotOut(
                id=slot.id,
                day_of_week=slot.day_of_week,
                slot_date=slot_date,
                meal_period=slot.meal_period,
                slot_type=slot.slot_type,
                meal_id=slot.meal_id,
                meal=meal_out,
                safety=(
                    assess_loaded_meal(
                        meal,
                        ingredient_texts.get(meal.id, []),
                        component_texts.get(meal.id, []),
                        household_allergies,
                        people,
                    )
                    if meal is not None
                    else None
                ),
                custom_kid_notes=slot.custom_kid_notes,
                custom_pre_prep_notes=_sanitized_meal_pre_prep(slot.custom_pre_prep_notes, meal),
                reasoning_badge=slot.reasoning_badge,
                matched_deals=matched,
                max_active_minutes=schedule.max_active_minutes if schedule is not None else None,
                schedule_label=schedule.schedule_label if schedule is not None else None,
                latest_feedback=(
                    SlotFeedbackSummaryOut(
                        id=latest_by_slot[slot.id].id,
                        rating=latest_by_slot[slot.id].rating,
                        notes=latest_by_slot[slot.id].notes,
                        created_at=latest_by_slot[slot.id].created_at,
                    )
                    if slot.id in latest_by_slot and latest_by_slot[slot.id].meal_id == slot.meal_id
                    else None
                ),
                breakfast=day_footer.get(slot.day_of_week, (None, []))[0],
                lunches=day_footer.get(slot.day_of_week, (None, []))[1],
            )
        )
    return MealPlanOut(
        id=plan.id,
        week_start_date=plan.week_start_date,
        status=plan.status,
        locked_at=plan.locked_at,
        generation_summary=GenerationSummary.model_validate(plan.generation_summary or {}),
        slots=slot_outs,
        pre_prep_reminders=pre_prep_reminders,
        created_at=plan.created_at,
        updated_at=plan.updated_at,
    )


async def list_plan_summaries(db: AsyncSession, ctx: AuthContext) -> list[MealPlanSummaryOut]:
    plans = list(
        (
            await db.scalars(
                select(MealPlan)
                .where(MealPlan.household_id == ctx.household_id)
                .order_by(MealPlan.week_start_date.desc())
                .limit(12)
            )
        ).all()
    )
    if not plans:
        return []
    counts = dict(
        (
            await db.execute(
                select(MealPlanSlot.meal_plan_id, func.count())
                .where(
                    MealPlanSlot.household_id == ctx.household_id,
                    MealPlanSlot.meal_plan_id.in_([plan.id for plan in plans]),
                    MealPlanSlot.slot_type == "planned_meal",
                )
                .group_by(MealPlanSlot.meal_plan_id)
            )
        ).all()
    )
    return [
        MealPlanSummaryOut(
            id=plan.id,
            week_start_date=plan.week_start_date,
            status=plan.status,
            locked_at=plan.locked_at,
            planned_dinner_count=int(counts.get(plan.id, 0)),
            created_at=plan.created_at,
        )
        for plan in plans
    ]


async def planned_meal_ids(
    db: AsyncSession,
    ctx: AuthContext,
    plan_id: uuid.UUID,
    *,
    exclude_slot_id: uuid.UUID | None = None,
) -> set[uuid.UUID]:
    conditions = [
        MealPlanSlot.household_id == ctx.household_id,
        MealPlanSlot.meal_plan_id == plan_id,
        MealPlanSlot.slot_type == "planned_meal",
        MealPlanSlot.meal_id.is_not(None),
    ]
    if exclude_slot_id is not None:
        conditions.append(MealPlanSlot.id != exclude_slot_id)
    return {
        meal_id
        for meal_id in (await db.scalars(select(MealPlanSlot.meal_id).where(*conditions))).all()
        if meal_id is not None
    }


async def record_meals_planned(
    db: AsyncSession, ctx: AuthContext, meal_ids: set[uuid.UUID]
) -> None:
    if not meal_ids:
        return
    await db.execute(
        update(Meal)
        .where(
            Meal.household_id == ctx.household_id,
            Meal.id.in_(meal_ids),
        )
        .values(last_planned_at=datetime.now(UTC), times_planned=Meal.times_planned + 1)
        .execution_options(synchronize_session=False)
    )


async def _valid_slot_deal_ids(
    db: AsyncSession,
    ctx: AuthContext,
    plan: MealPlan,
    slot: MealPlanSlot,
    raw_ids: list[uuid.UUID],
) -> list[str]:
    if slot.slot_type != "planned_meal" or slot.meal_id is None:
        return []
    unique_ids = list(dict.fromkeys(raw_ids))
    if not unique_ids:
        return []
    deals = await db.scalars(
        select(StoreDeal).where(
            StoreDeal.household_id == ctx.household_id,
            StoreDeal.id.in_(unique_ids),
        )
    )
    slot_date = plan.week_start_date + timedelta(days=slot.day_of_week)
    valid_ids = {
        deal.id
        for deal in deals
        if deal.week_start_date == plan.week_start_date
        and (deal.valid_through is None or deal.valid_through >= slot_date)
    }
    return [str(deal_id) for deal_id in unique_ids if deal_id in valid_ids]


async def update_slot(
    db: AsyncSession,
    ctx: AuthContext,
    plan: MealPlan,
    slot: MealPlanSlot,
    data: SlotUpdateRequest,
) -> MealPlanSlot:
    if plan.status == "completed":
        raise HTTPException(status.HTTP_409_CONFLICT, "Completed plans cannot be edited")
    fields = data.model_fields_set
    previous_meal_id = slot.meal_id
    if "meal_id" in fields:
        if data.meal_id is None:
            slot.meal_id = None
        else:
            meal = await db.scalar(
                select(Meal).where(
                    Meal.id == data.meal_id,
                    Meal.household_id == ctx.household_id,
                )
            )
            if meal is None:
                raise HTTPException(
                    status.HTTP_400_BAD_REQUEST,
                    "Meal must belong to this household.",
                )
            ingredient_texts, component_texts = await load_meal_safety_texts(db, [meal])
            household_allergies = await load_household_allergies(db, ctx.household_id)
            people = await load_household_people_profiles(db, ctx.household_id)
            assessment = assess_loaded_meal(
                meal,
                ingredient_texts.get(meal.id, []),
                component_texts.get(meal.id, []),
                household_allergies,
                people,
            )
            if assessment.status == "blocked_allergen":
                raise HTTPException(
                    status.HTTP_400_BAD_REQUEST,
                    "This meal conflicts with a household allergen and cannot be planned.",
                )
            if data.meal_id != slot.meal_id:
                slot.custom_kid_notes = None
                slot.custom_pre_prep_notes = None
                slot.reasoning_badge = None
                slot.matched_deal_ids = []
            slot.meal_id = data.meal_id
            slot.slot_type = "planned_meal"
    if "slot_type" in fields and data.slot_type is not None:
        slot.slot_type = data.slot_type
    if slot.slot_type != "planned_meal":
        slot.meal_id = None
        slot.matched_deal_ids = []
    for field in ("custom_kid_notes", "custom_pre_prep_notes", "reasoning_badge"):
        if field in fields:
            value = getattr(data, field)
            if field == "custom_pre_prep_notes":
                value = sanitize_pre_prep_notes(value)
            setattr(slot, field, value)
    if "matched_deal_ids" in fields:
        slot.matched_deal_ids = await _valid_slot_deal_ids(
            db, ctx, plan, slot, data.matched_deal_ids
        )
    if (
        slot.slot_type == "planned_meal"
        and slot.meal_id is not None
        and slot.meal_id != previous_meal_id
    ):
        other_meal_ids = await planned_meal_ids(db, ctx, plan.id, exclude_slot_id=slot.id)
        if slot.meal_id not in other_meal_ids:
            await record_meals_planned(db, ctx, {slot.meal_id})
    await db.commit()
    await db.refresh(slot)
    return slot


async def lock_plan(db: AsyncSession, ctx: AuthContext, plan: MealPlan) -> MealPlan:
    if plan.status == "locked":
        return plan
    if plan.status == "completed":
        raise HTTPException(status.HTTP_409_CONFLICT, "Completed plans cannot be locked")
    now = datetime.now(UTC)
    meal_ids = set(
        (
            await db.scalars(
                select(MealPlanSlot.meal_id).where(
                    MealPlanSlot.household_id == ctx.household_id,
                    MealPlanSlot.meal_plan_id == plan.id,
                    MealPlanSlot.slot_type == "planned_meal",
                    MealPlanSlot.meal_id.is_not(None),
                )
            )
        ).all()
    )
    if meal_ids:
        meals = list(
            (
                await db.scalars(
                    select(Meal).where(
                        Meal.household_id == ctx.household_id,
                        Meal.id.in_(meal_ids),
                    )
                )
            ).all()
        )
        for meal in meals:
            if meal.status == "candidate":
                meal.status = "active"
            if meal.last_planned_at is None or meal.last_planned_at < plan.created_at:
                meal.last_planned_at = now
                meal.times_planned += 1
    plan.status = "locked"
    plan.locked_at = now
    await db.commit()
    await db.refresh(plan)
    return plan


async def unlock_plan(db: AsyncSession, ctx: AuthContext, plan: MealPlan) -> MealPlan:
    if plan.status == "completed":
        raise HTTPException(status.HTTP_409_CONFLICT, "Completed plans cannot be unlocked")
    if plan.status == "locked":
        plan.status = "draft"
        await db.commit()
        await db.refresh(plan)
    return plan


async def update_day_breakfast(
    db: AsyncSession,
    ctx: AuthContext,
    plan: MealPlan,
    day_of_week: int,
    data: DayBreakfastUpdateRequest,
) -> None:
    if not 0 <= day_of_week <= 6:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "day_of_week must be between 0 and 6")
    existing = await db.scalar(
        select(MealPlanDayBreakfast).where(
            MealPlanDayBreakfast.household_id == ctx.household_id,
            MealPlanDayBreakfast.meal_plan_id == plan.id,
            MealPlanDayBreakfast.day_of_week == day_of_week,
        )
    )
    if data.reset_to_default:
        if existing is not None:
            await db.delete(existing)
            await db.commit()
        return
    meal_id: uuid.UUID | None = None
    if data.mode == "prepared_meal":
        if data.meal_id is None:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, "meal_id is required for prepared_meal mode"
            )
        meal_exists = await db.scalar(
            select(Meal.id).where(
                Meal.id == data.meal_id,
                Meal.household_id == ctx.household_id,
            )
        )
        if meal_exists is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Meal must belong to this household.")
        meal_id = data.meal_id
    options_text = data.options_text if data.mode == "options" else None
    if existing is None:
        existing = MealPlanDayBreakfast(
            household_id=ctx.household_id,
            meal_plan_id=plan.id,
            day_of_week=day_of_week,
            mode=data.mode,
            options_text=options_text,
            meal_id=meal_id,
        )
        db.add(existing)
    else:
        existing.mode = data.mode
        existing.options_text = options_text
        existing.meal_id = meal_id
    if data.mode == "options" and options_text:
        household = await db.scalar(select(Household).where(Household.id == ctx.household_id))
        _remember_custom_option(
            household, "custom_breakfast_options", options_text, DEFAULT_BREAKFAST_OPTIONS
        )
    await db.commit()


async def update_day_lunch(
    db: AsyncSession,
    ctx: AuthContext,
    plan: MealPlan,
    day_of_week: int,
    data: DayLunchUpdateRequest,
) -> None:
    if not 0 <= day_of_week <= 6:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "day_of_week must be between 0 and 6")
    if data.person_id is not None:
        person_exists = await db.scalar(
            select(HouseholdPerson.id).where(
                HouseholdPerson.id == data.person_id,
                HouseholdPerson.household_id == ctx.household_id,
            )
        )
        if person_exists is None:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, "Person must belong to this household."
            )
    conditions = [
        MealPlanDayLunch.household_id == ctx.household_id,
        MealPlanDayLunch.meal_plan_id == plan.id,
        MealPlanDayLunch.day_of_week == day_of_week,
    ]
    if data.person_id is None:
        conditions.append(MealPlanDayLunch.person_id.is_(None))
    else:
        conditions.append(MealPlanDayLunch.person_id == data.person_id)
    existing = await db.scalar(select(MealPlanDayLunch).where(*conditions))
    if existing is None:
        existing = MealPlanDayLunch(
            household_id=ctx.household_id,
            meal_plan_id=plan.id,
            day_of_week=day_of_week,
            person_id=data.person_id,
            mode=data.mode,
            notes=data.notes,
        )
        db.add(existing)
    else:
        existing.mode = data.mode
        if "notes" in data.model_fields_set:
            existing.notes = data.notes
    if data.notes:
        household = await db.scalar(select(Household).where(Household.id == ctx.household_id))
        _remember_custom_option(
            household, "custom_lunch_options", data.notes, DEFAULT_LUNCH_OPTIONS
        )
    await db.commit()
