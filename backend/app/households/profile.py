import json
import logging
import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.llm.base import LLMProvider
from app.core.config import get_settings
from app.households.models import (
    Household,
    HouseholdDaySchedule,
    HouseholdPerson,
    HouseholdStore,
)
from app.households.schemas import HealthFocus
from app.households.service import _default_day_type
from app.meals.models import Meal
from app.staples.models import PantryStaple

logger = logging.getLogger(__name__)

DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]


class ProfilePersonFact(BaseModel):
    name: str
    role: str
    allergies: list[str]
    block_household_plan: bool
    likes: list[str]
    dislikes: list[str]


class ProfileDinnerNightFact(BaseModel):
    day_of_week: int
    day_name: str
    max_active_minutes: int | None
    schedule_label: str | None


class HouseholdProfileFacts(BaseModel):
    household_name: str
    adults_count: int
    kids_count: int
    people: list[ProfilePersonFact]
    hard_allergies: list[str]
    household_dislikes: list[str]
    dietary_notes: str | None
    appliances: list[str]
    dinner_nights: list[ProfileDinnerNightFact]
    preferred_cuisines: list[str]
    preferred_recipe_sites: list[str]
    health_focus: HealthFocus = "balanced"
    nutrition_goals: list[str] = Field(default_factory=list)
    complete_meals_with_sides: bool = True
    pantry_on_hand: list[str] = Field(default_factory=list, max_length=60)
    stores: list[str]
    favorite_meal_titles: list[str] = Field(default_factory=list, max_length=20)


class HouseholdProfileBrief(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cooking_persona: str = Field(max_length=320)
    weeknight_strategy: str = Field(max_length=280)
    flavor_directions: list[str] = Field(default_factory=list, max_length=8)
    kid_friendly_strategy: str | None = Field(default=None, max_length=240)
    protein_rotation_hints: list[str] = Field(default_factory=list, max_length=6)
    search_query_themes: list[str] = Field(default_factory=list, max_length=6)


class HouseholdProfile(BaseModel):
    schema_version: Literal[1] = 1
    deterministic: HouseholdProfileFacts
    llm_brief: HouseholdProfileBrief
    brief_source: Literal["llm", "fallback"] = "llm"
    updated_at: datetime | None = None


def _strings(values: list[Any] | None) -> list[str]:
    out: list[str] = []
    for value in values or []:
        text = " ".join(str(value).strip().split())
        if text and text not in out:
            out.append(text)
    return out


def _cuisine_label(slug: str) -> str:
    return slug.replace("_", " ")


async def compile_deterministic_facts(
    db: AsyncSession, household_id: uuid.UUID
) -> HouseholdProfileFacts:
    household = await db.scalar(select(Household).where(Household.id == household_id))
    if household is None:
        raise LookupError("Household not found")

    people = list(
        (
            await db.scalars(
                select(HouseholdPerson)
                .where(
                    HouseholdPerson.household_id == household_id,
                    HouseholdPerson.is_active.is_(True),
                )
                .order_by(HouseholdPerson.sort_order, HouseholdPerson.role, HouseholdPerson.name)
            )
        ).all()
    )
    schedules = list(
        (
            await db.scalars(
                select(HouseholdDaySchedule)
                .where(HouseholdDaySchedule.household_id == household_id)
                .order_by(HouseholdDaySchedule.day_of_week)
            )
        ).all()
    )
    stores = list(
        (
            await db.scalars(
                select(HouseholdStore)
                .where(HouseholdStore.household_id == household_id)
                .order_by(HouseholdStore.sort_order, HouseholdStore.name)
            )
        ).all()
    )
    pantry_rows = list(
        (
            await db.scalars(
                select(PantryStaple.display_name)
                .where(
                    PantryStaple.household_id == household_id,
                    PantryStaple.is_active.is_(True),
                    PantryStaple.stock_mode == "always_on_hand",
                )
                .order_by(PantryStaple.display_name)
                .limit(60)
            )
        ).all()
    )
    favorite_titles = list(
        (
            await db.scalars(
                select(Meal.title)
                .where(
                    Meal.household_id == household_id,
                    Meal.status == "active",
                )
                .order_by(Meal.avg_rating.desc().nullslast(), Meal.times_planned.desc(), Meal.title)
                .limit(20)
            )
        ).all()
    )

    hard_allergies = _strings(list(household.allergies or []))
    for person in people:
        if person.block_household_plan:
            for allergy in _strings(list(person.allergies or [])):
                if allergy not in hard_allergies:
                    hard_allergies.append(allergy)

    schedules_by_day = {row.day_of_week: row for row in schedules}
    dinner_nights: list[ProfileDinnerNightFact] = []
    for day in range(7):
        row = schedules_by_day.get(day)
        slot_type = row.default_slot_type if row is not None else _default_day_type(day)
        if slot_type != "planned_meal":
            continue
        dinner_nights.append(
            ProfileDinnerNightFact(
                day_of_week=day,
                day_name=DAY_NAMES[day],
                max_active_minutes=row.max_active_minutes if row is not None else None,
                schedule_label=row.schedule_label if row is not None else None,
            )
        )

    return HouseholdProfileFacts(
        household_name=household.name,
        adults_count=sum(1 for person in people if person.role == "adult"),
        kids_count=sum(1 for person in people if person.role == "kid"),
        people=[
            ProfilePersonFact(
                name=person.name,
                role=person.role,
                allergies=_strings(list(person.allergies or [])),
                block_household_plan=person.block_household_plan,
                likes=_strings(list(person.likes or [])),
                dislikes=_strings(list(person.dislikes or [])),
            )
            for person in people
        ],
        hard_allergies=hard_allergies,
        household_dislikes=_strings(list(household.dislikes or [])),
        dietary_notes=household.dietary_notes,
        appliances=_strings(list(household.appliances or [])),
        dinner_nights=dinner_nights,
        preferred_cuisines=household.preferred_cuisines,
        preferred_recipe_sites=household.preferred_recipe_sites,
        health_focus=household.health_focus,
        nutrition_goals=household.nutrition_goals,
        complete_meals_with_sides=household.complete_meals_with_sides,
        pantry_on_hand=[str(name) for name in pantry_rows],
        stores=[store.name for store in stores],
        favorite_meal_titles=[str(title) for title in favorite_titles],
    )


def fallback_profile_brief(facts: HouseholdProfileFacts) -> HouseholdProfileBrief:
    cuisine_text = ", ".join(_cuisine_label(item) for item in facts.preferred_cuisines[:3])
    appliance_text = ", ".join(item.replace("_", " ") for item in facts.appliances[:3])
    family = []
    if facts.adults_count:
        family.append(f"{facts.adults_count} adult{'s' if facts.adults_count != 1 else ''}")
    if facts.kids_count:
        family.append(f"{facts.kids_count} kid{'s' if facts.kids_count != 1 else ''}")
    family_text = " and ".join(family) or "the household"
    persona = (
        f"A practical family kitchen cooking for {family_text}"
        + (f" with a preference for {cuisine_text}" if cuisine_text else "")
        + "."
    )
    health_text = {
        "healthy": "healthy whole-food",
        "flexible": "flexible comfort",
    }.get(facts.health_focus, "balanced everyday")
    strategy = f"Favor repeatable {health_text} weeknight dinners"
    if appliance_text:
        strategy += f" that fit the {appliance_text}"
    strategy += ", short active-time windows, and shared ingredients."
    flavors = facts.preferred_cuisines[:5] or ["comfort"]
    proteins = ["chicken", "ground beef", "beans", "pork", "fish"]
    themes: list[str] = []
    if facts.health_focus == "healthy":
        themes.append("healthy whole food main dish dinner")
    if "high_protein" in facts.nutrition_goals:
        themes.append("high protein family main dish dinner")
    if "veggie_forward" in facts.nutrition_goals or "whole_foods" in facts.nutrition_goals:
        themes.append("vegetable forward whole food dinner")
    for cuisine in facts.preferred_cuisines[:3]:
        themes.append(f"easy {_cuisine_label(cuisine)} family dinner")
    if facts.appliances:
        appliance = facts.appliances[0].replace("_", " ")
        cuisine = (
            f" {_cuisine_label(facts.preferred_cuisines[0])}" if facts.preferred_cuisines else ""
        )
        themes.append(f"{appliance}{cuisine} family dinner")
    if facts.kids_count:
        themes.append("quick kid friendly weeknight dinner")
    for filler in (
        "easy family weeknight dinner",
        "simple budget friendly family dinner",
        "low cleanup family dinner",
    ):
        if len(themes) >= 3:
            break
        themes.append(filler)
    themes = list(dict.fromkeys(themes))
    return HouseholdProfileBrief(
        cooking_persona=persona[:320],
        weeknight_strategy=strategy[:280],
        flavor_directions=flavors[:8],
        kid_friendly_strategy=(
            "Keep sauces, spice, and mixed textures flexible with plain portions when needed."
            if facts.kids_count
            else None
        ),
        protein_rotation_hints=proteins[:6],
        search_query_themes=themes[:6],
    )


def _profile_prompt(facts: HouseholdProfileFacts) -> str:
    payload = facts.model_dump(mode="json")
    return (
        "Create a concise culinary planning brief for this household. Use only the supplied "
        "facts. Do not repeat allergy safety rules; deterministic systems enforce them. "
        "Search themes must be 3-6 short recipe-discovery queries combining cuisines, "
        "appliances, family preferences, and weeknight practicality.\n"
        + json.dumps(payload, separators=(",", ":"))
    )


async def generate_household_profile(
    db: AsyncSession, household_id: uuid.UUID, llm: LLMProvider
) -> HouseholdProfile:
    facts = await compile_deterministic_facts(db, household_id)
    source: Literal["llm", "fallback"] = "llm"
    try:
        brief = await llm.complete_json(
            system_prompt=(
                "You write concise, practical household cooking profiles. Return only valid JSON "
                "matching the requested schema."
            ),
            user_prompt=_profile_prompt(facts),
            response_model=HouseholdProfileBrief,
            model=get_settings().llm_fast_model,
            max_tokens=700,
            repair=False,
        )
    except Exception as exc:  # noqa: S112 - generation must degrade instead of failing onboarding
        logger.info("Household profile LLM synthesis failed; using fallback: %s", exc)
        brief = fallback_profile_brief(facts)
        source = "fallback"

    now = datetime.now(UTC)
    profile = HouseholdProfile(
        deterministic=facts,
        llm_brief=brief,
        brief_source=source,
        updated_at=now,
    )
    household = await db.scalar(
        select(Household).where(Household.id == household_id).with_for_update()
    )
    if household is None:
        raise LookupError("Household not found")
    household.profile_json = profile.model_dump(mode="json")
    household.profile_updated_at = now
    await db.commit()
    return profile


async def load_fresh_household_profile(
    db: AsyncSession, household_id: uuid.UUID
) -> HouseholdProfile:
    facts = await compile_deterministic_facts(db, household_id)
    household = await db.scalar(select(Household).where(Household.id == household_id))
    if household is None:
        raise LookupError("Household not found")
    stored_brief: HouseholdProfileBrief | None = None
    source: Literal["llm", "fallback"] = "fallback"
    if household.profile_json:
        try:
            stored = HouseholdProfile.model_validate(household.profile_json)
            stored_brief = stored.llm_brief
            source = stored.brief_source
        except Exception as exc:  # noqa: S112 - malformed stored brief falls back safely
            logger.info("Ignoring invalid stored household profile: %s", exc)
    return HouseholdProfile(
        deterministic=facts,
        llm_brief=stored_brief or fallback_profile_brief(facts),
        brief_source=source if stored_brief is not None else "fallback",
        updated_at=household.profile_updated_at,
    )
