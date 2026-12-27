import asyncio
import json
import logging
import random
import re
import time
import uuid
from collections import Counter
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, timedelta
from enum import IntEnum
from typing import Any
from urllib.parse import urlparse, urlunparse

import httpx
from fastapi import HTTPException, status
from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.llm.base import LLMProvider
from app.adapters.llm.coordinator import interactive_llm_priority
from app.adapters.recipes.base import RecipeFetcher, RecipeFetchError, ScrapedRecipe
from app.adapters.search.base import SearchProvider, SearchResult
from app.core.deps import AuthContext
from app.deals.models import StoreDeal
from app.deals.service import current_week_start
from app.households.models import Household, HouseholdDaySchedule
from app.households.profile import HouseholdProfile, load_fresh_household_profile
from app.households.schemas import HealthFocus
from app.meals.enrichment import PRE_PREP_PROMPT_RULE
from app.meals.models import MEAL_SOURCE_URL_MAX_LENGTH, Meal
from app.meals.pre_prep import sanitize_pre_prep_notes
from app.meals.safety import (
    apply_safety_metadata,
    load_household_people_profiles,
    load_meal_safety_texts,
)
from app.meals.schemas import normalize_cooking_method
from app.meals.service import valid_recipe_summary_text
from app.planner.models import MealPlan, MealPlanSlot, RecipeDomainCooldown
from app.planner.schemas import (
    MealPlanGenerateRequest,
    SlimPlannedSlotDraft,
    SlimPlannedWeekDraft,
    SlimProposedNewMeal,
    SlimSingleSlotProposal,
    SlotRerollRequest,
)
from app.planner.service import planned_meal_ids, record_meals_planned
from app.planner.similarity import flavor_profile_signature
from app.safety.allergens import AllergenAssessment, PersonAllergenProfile, assess_meal_safety
from app.staples.schemas import canonicalize

logger = logging.getLogger(__name__)

REPEAT_COOLDOWN_DAYS = 14
WEEKLY_LINEUP_MAX_TOKENS = 1400
SINGLE_SLOT_MAX_TOKENS = 800
DISCOVERY_CACHE_TTL_SECONDS = 900
DISCOVERY_CACHE_MAX_ENTRIES_PER_HOUSEHOLD = 8
DINNER_DEAL_CATEGORIES = {"meat", "produce", "dairy", "pantry", "frozen", "bakery", "other"}
DEFAULT_DAY_PRIORITY = [1, 2, 3, 4, 5, 0, 6]


@dataclass
class DayScheduleConfig:
    default_slot_type: str = "planned_meal"
    max_active_minutes: int | None = None
    preferred_appliances: list[str] = field(default_factory=list)
    allow_pre_prep: bool = True
    schedule_label: str | None = None


@dataclass
class PlannerContext:
    household: Household
    week_start_date: date
    deals: list[StoreDeal]
    eligible_favorites: list[Meal]
    ingredient_names: dict[uuid.UUID, list[str]]
    component_names: dict[uuid.UUID, list[str]]
    allergies: list[str]
    dislikes: list[str]
    people: list[PersonAllergenProfile] = field(default_factory=list)
    day_schedules: dict[int, DayScheduleConfig] = field(default_factory=dict)
    appliances: list[str] = field(default_factory=list)
    profile: HouseholdProfile | None = None
    avoid_entries: Sequence["AvoidEntry"] = ()
    regenerating: bool = False

    @property
    def eligible_by_id(self) -> dict[uuid.UUID, Meal]:
        return {meal.id: meal for meal in self.eligible_favorites}

    @property
    def deal_ids(self) -> set[uuid.UUID]:
        return {deal.id for deal in self.deals}


@dataclass
class DiscoveryContext:
    results: list[SearchResult]
    scraped: dict[str, ScrapedRecipe]
    allowed_urls: set[str]
    cache_hit: bool = False


@dataclass
class ResolvedChoice:
    meal_id: uuid.UUID | None
    new_meal: SlimProposedNewMeal | None
    custom_kid_notes: str | None
    custom_pre_prep_notes: str | None
    reasoning_badge: str | None
    matched_deal_ids: list[str]
    slot_type: str = "planned_meal"


@dataclass(frozen=True)
class MealSimilaritySignature:
    protein: str | None
    archetype: str | None
    core_tokens: frozenset[str]
    comparison_tokens: frozenset[str] = field(default_factory=frozenset)
    flavors: frozenset[str] = frozenset()
    lead_word: str | None = None


_PROTEIN_PATTERNS = (
    ("chicken", re.compile(r"\bchicken\b", re.IGNORECASE)),
    ("beef", re.compile(r"\b(?:beef|steak|brisket)\b", re.IGNORECASE)),
    ("pork", re.compile(r"\b(?:pork|carnitas|sausage|ham|bacon|kielbasa)\b", re.IGNORECASE)),
    ("turkey", re.compile(r"\bturkey\b", re.IGNORECASE)),
    (
        "fish",
        re.compile(r"\b(?:salmon|cod|tilapia|fish|tuna|halibut|mahi|trout)\b", re.IGNORECASE),
    ),
    ("shrimp", re.compile(r"\b(?:shrimp|prawns?|scallops?)\b", re.IGNORECASE)),
    ("lamb", re.compile(r"\blamb\b", re.IGNORECASE)),
    (
        "vegetarian",
        re.compile(
            r"\b(?:tofu|lentils?|chickpeas?|black beans?|tempeh|vegetarian)\b",
            re.IGNORECASE,
        ),
    ),
    ("beef", re.compile(r"\b(?:meatballs?|stroganoff)\b", re.IGNORECASE)),
)

_ARCHETYPE_PATTERNS = (
    (
        "pasta_noodles",
        re.compile(
            r"\b(?:pasta|spaghetti|penne|rigatoni|fettuccine|linguine|alfredo|bolognese|"
            r"lasagna|ziti|mac(?:aroni)? (?:and|&) cheese|tortellini|ravioli|gnocchi|"
            r"noodles?|lo mein|ramen|pad thai|udon|orzo|stroganoff)\b",
            re.IGNORECASE,
        ),
    ),
    ("sheet_pan", re.compile(r"\bsheet[- ]pan\b", re.IGNORECASE)),
    (
        "tacos",
        re.compile(
            r"\b(?:tacos?|carnitas|fajitas?|enchiladas?|quesadillas?|burritos?|tostadas?)\b",
            re.IGNORECASE,
        ),
    ),
    ("stir_fry", re.compile(r"\b(?:stir[- ](?:fry|fried)|fried rice|teriyaki)\b", re.IGNORECASE)),
    ("curry", re.compile(r"\b(?:curry|tikka masala|korma|butter chicken)\b", re.IGNORECASE)),
    (
        "soup_stew",
        re.compile(r"\b(?:soup|stew|chili|chowder|pozole|gumbo|bisque)\b", re.IGNORECASE),
    ),
    (
        "burgers_sandwiches",
        re.compile(
            r"\b(?:burgers?|sliders?|sandwich(?:es)?|panini|melts?|gyros?|wraps?)\b",
            re.IGNORECASE,
        ),
    ),
    ("pizza_flatbread", re.compile(r"\b(?:pizza|flatbread|calzone)\b", re.IGNORECASE)),
    ("casserole_bake", re.compile(r"\b(?:casserole|pot pie|shepherd'?s pie)\b", re.IGNORECASE)),
    ("skillet", re.compile(r"\bskillet\b", re.IGNORECASE)),
    ("bowls", re.compile(r"\bbowls?\b", re.IGNORECASE)),
)

_SIMILARITY_STOP_TOKENS = {
    "sheet",
    "pan",
    "slow",
    "cooker",
    "instant",
    "pot",
    "air",
    "fryer",
    "one",
    "skillet",
    "baked",
    "roasted",
    "crispy",
    "grilled",
    "seared",
    "braised",
    "oven",
    "easy",
    "quick",
    "classic",
    "simple",
    "homemade",
    "best",
    "spicy",
    "creamy",
    "garlic",
    "honey",
    "glazed",
    "loaded",
    "healthy",
    "family",
    "weeknight",
    "style",
    "with",
    "and",
    "the",
    "for",
}

_COMPARISON_STOP_TOKENS = (_SIMILARITY_STOP_TOKENS - {"garlic", "honey", "glazed"}) | {"favorite"}

_REPEAT_ARCHETYPE_CAP = {
    "pasta_noodles",
    "sheet_pan",
    "skillet",
    "soup_stew",
    "bowls",
    "tacos",
    "curry",
    "stir_fry",
    "pizza_flatbread",
    "burgers_sandwiches",
}

_WEEKDAY_NOTE_PATTERNS = (
    (1, re.compile(r"(?<![a-z-])(?:monday|mon)(?![a-z-])", re.IGNORECASE)),
    (2, re.compile(r"(?<![a-z-])(?:tuesday|tues|tue)(?![a-z-])", re.IGNORECASE)),
    (3, re.compile(r"(?<![a-z-])(?:wednesday|weds|wed)(?![a-z-])", re.IGNORECASE)),
    (4, re.compile(r"(?<![a-z-])(?:thursday|thurs|thur|thu)(?![a-z-])", re.IGNORECASE)),
    (5, re.compile(r"(?<![a-z-])(?:friday|fri)(?![a-z-])", re.IGNORECASE)),
    (6, re.compile(r"(?<![a-z-])(?:saturday|sat)(?![a-z-])", re.IGNORECASE)),
    (0, re.compile(r"(?<![a-z-])(?:sunday|sun)(?![a-z-])", re.IGNORECASE)),
)
_WEEKEND_NOTE_PATTERN = re.compile(r"(?<![a-z-])weekend(?![a-z-])", re.IGNORECASE)


def _pinned_days_from_notes(notes: str | None) -> set[int]:
    if not notes:
        return set()
    pinned = {day for day, pattern in _WEEKDAY_NOTE_PATTERNS if pattern.search(notes)}
    if _WEEKEND_NOTE_PATTERN.search(notes):
        pinned.update({5, 6})
    return pinned


def _meal_similarity_signature(
    title: str, tags: dict[str, Any] | None = None, description: str | None = None
) -> MealSimilaritySignature:
    protein: str | None = None
    tag_proteins = tags.get("proteins") if isinstance(tags, dict) else None
    if isinstance(tag_proteins, list):
        for value in tag_proteins:
            text = str(value)
            protein = next(
                (name for name, pattern in _PROTEIN_PATTERNS if pattern.search(text)),
                None,
            )
            if protein is not None:
                break
    if protein is None:
        protein = next((name for name, pattern in _PROTEIN_PATTERNS if pattern.search(title)), None)
    summary = tags.get("summary") if isinstance(tags, dict) else None
    brief = description or str(summary or "")
    text = f"{title} {brief}"
    lead = re.search(r"[a-z]+", title.lower())
    archetype = next(
        (name for name, pattern in _ARCHETYPE_PATTERNS if pattern.search(text)),
        None,
    )
    title_tokens = [token for token in re.findall(r"[a-z]+", title.lower()) if len(token) >= 3]
    core_tokens = frozenset(token for token in title_tokens if token not in _SIMILARITY_STOP_TOKENS)
    comparison_tokens = frozenset(
        token
        for token in title_tokens
        if token not in _COMPARISON_STOP_TOKENS
        and not any(pattern.search(token) for _name, pattern in _PROTEIN_PATTERNS)
    )
    return MealSimilaritySignature(
        protein=protein,
        archetype=archetype,
        core_tokens=core_tokens,
        comparison_tokens=comparison_tokens,
        flavors=flavor_profile_signature(title, brief),
        lead_word=lead.group() if lead else None,
    )


def _is_too_similar_in_week(
    candidate: MealSimilaritySignature,
    chosen: Sequence[MealSimilaritySignature],
    *,
    recent_flavors: frozenset[str] | None = None,
) -> bool:
    if recent_flavors and candidate.flavors & recent_flavors:
        return True
    for existing in chosen:
        if candidate.flavors & existing.flavors:
            return True
        if candidate.lead_word and candidate.lead_word == existing.lead_word:
            return True
        if (
            candidate.protein is not None
            and candidate.archetype is not None
            and candidate.protein == existing.protein
            and candidate.archetype == existing.archetype
        ):
            return True
        if (
            candidate.archetype in _REPEAT_ARCHETYPE_CAP
            and candidate.archetype == existing.archetype
        ):
            return True
        overlap = candidate.core_tokens & existing.core_tokens
        union = candidate.core_tokens | existing.core_tokens
        if len(overlap) >= 2 and union and len(overlap) / len(union) >= 0.5:
            return True
        candidate_tokens = candidate.comparison_tokens or candidate.core_tokens
        existing_tokens = existing.comparison_tokens or existing.core_tokens
        comparison_overlap = candidate_tokens & existing_tokens
        comparison_union = candidate_tokens | existing_tokens
        if (
            candidate.protein is not None
            and candidate.protein == existing.protein
            and len(comparison_overlap) >= 2
            and comparison_union
            and len(comparison_overlap) / len(comparison_union) >= 0.5
        ):
            return True
    return False


def _terms(values: list[Any]) -> list[str]:
    return sorted(
        {" ".join(str(value).strip().lower().split()) for value in values if str(value).strip()}
    )


def _compact_text(value: str) -> str:
    return re.sub(r"\s+", " ", value.lower()).strip()


def _text_variants(value: str) -> set[str]:
    compact = _compact_text(value)
    if not compact:
        return set()
    singular_words: list[str] = []
    changed = False
    for word in compact.split():
        singular = word
        if len(word) > 4 and word.endswith("ies"):
            singular = f"{word[:-3]}y"
        elif len(word) > 3 and word.endswith("s") and not word.endswith(("ss", "us", "is")):
            singular = word[:-1]
        changed = changed or singular != word
        singular_words.append(singular)
    variants = {compact}
    if changed:
        variants.add(" ".join(singular_words))
    return variants


def _term_pattern(term_variant: str) -> str:
    words = re.escape(term_variant).replace(r"\ ", r"[-\s]+")
    return rf"{words}(?:es|s)?"


def _without_negated_mentions(term_variant: str, text_variant: str) -> str:
    term_pattern = _term_pattern(term_variant)
    negated = rf"(?:\b{term_pattern}[-\s]+free\b|\bfree\s+(?:of|from)\s+{term_pattern}\b)"
    return re.sub(negated, " ", text_variant)


def _term_in_text(term: str, text: str) -> bool:
    term_variants = _text_variants(term)
    text_variants = _text_variants(text)
    if not term_variants or not text_variants:
        return False
    for term_variant in term_variants:
        term_pattern = _term_pattern(term_variant)
        for text_variant in text_variants:
            unnegated_text = _without_negated_mentions(term_variant, text_variant)
            if " " in term_variant:
                if term_variant in unnegated_text:
                    return True
            elif re.search(rf"\b{term_pattern}\b", unnegated_text):
                return True
    return False


def _as_utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _favorite_weight(
    meal: Meal, rng: random.Random, current_meal_ids: set[uuid.UUID] | None
) -> float:
    weight = 1.0 + (meal.avg_rating or 3.5) * 0.4
    cutoff = datetime.now(UTC) - timedelta(days=REPEAT_COOLDOWN_DAYS)
    if meal.last_planned_at is None or _as_utc(meal.last_planned_at) < cutoff:
        weight *= 1.5
    if current_meal_ids and meal.id in current_meal_ids:
        weight *= 0.35
    return max(0.01, weight * rng.uniform(0.6, 1.4))


def _weighted_index(weights: list[float], rng: random.Random) -> int:
    pick = rng.uniform(0, sum(weights))
    running = 0.0
    selected = len(weights) - 1
    for candidate_index, weight in enumerate(weights):
        running += weight
        if pick <= running:
            selected = candidate_index
            break
    return selected


def _weighted_order(
    meals: list[Meal],
    rng: random.Random,
    weight_for: Callable[[Meal], float],
) -> list[Meal]:
    remaining = list(meals)
    ordered: list[Meal] = []
    while remaining:
        weights = [max(0.01, weight_for(meal)) for meal in remaining]
        ordered.append(remaining.pop(_weighted_index(weights, rng)))
    return ordered


def _order_favorites_for_prompt(
    meals: list[Meal],
    *,
    rng: random.Random | None = None,
    current_meal_ids: set[uuid.UUID] | None = None,
) -> list[Meal]:
    """Weighted-random favorite ordering: quality matters, but order varies."""
    active_rng = rng or random.SystemRandom()
    return _weighted_order(
        meals,
        active_rng,
        lambda meal: _favorite_weight(meal, active_rng, current_meal_ids),
    )


def _taste_profile(meals: list[Meal], *, enable_kid_forks: bool = True) -> str:
    proteins: Counter[str] = Counter()
    cuisines: Counter[str] = Counter()
    times: list[int] = []
    kid_forks = 0
    for meal in meals:
        tags = meal.tags or {}
        proteins.update(str(item) for item in tags.get("proteins", []) if item)
        cuisines.update(str(item) for item in tags.get("cuisines", []) if item)
        total = (meal.prep_minutes or 0) + (meal.cook_minutes or 0)
        if total:
            times.append(total)
        if meal.kid_variation_notes:
            kid_forks += 1
    protein_text = ", ".join(name for name, _ in proteins.most_common(5)) or "not enough data"
    cuisine_text = ", ".join(name for name, _ in cuisines.most_common(5)) or "not enough data"
    average_time = round(sum(times) / len(times)) if times else 0
    profile = (
        f"Top proteins: {protein_text}. Top cuisines: {cuisine_text}. "
        f"Average total cook time: {average_time} minutes."
    )
    if enable_kid_forks:
        fork_text = "frequently" if kid_forks >= max(2, len(meals) // 3) else "sometimes"
        profile += f" Household {fork_text} uses kid forks."
    return profile


async def load_planner_context(
    db: AsyncSession,
    ctx: AuthContext,
    *,
    week_start_date: date,
    use_deals: bool,
    rng: random.Random | None = None,
    current_meal_ids: set[uuid.UUID] | None = None,
    previous_deal_ids: set[str] | None = None,
) -> PlannerContext:
    active_rng = rng or random.SystemRandom()
    household = await db.scalar(select(Household).where(Household.id == ctx.household_id))
    if household is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    if household.allergies_confirmed_at is None:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "Confirm household allergies in Settings or Onboarding before generating a meal plan.",
        )

    deals: list[StoreDeal] = []
    if use_deals:
        deals = list(
            (
                await db.scalars(
                    select(StoreDeal)
                    .where(
                        StoreDeal.household_id == ctx.household_id,
                        StoreDeal.week_start_date == week_start_date,
                        StoreDeal.category.in_(sorted(DINNER_DEAL_CATEGORIES)),
                        or_(
                            StoreDeal.valid_through.is_(None),
                            StoreDeal.valid_through >= week_start_date,
                        ),
                    )
                    .order_by(StoreDeal.is_featured.desc(), StoreDeal.category.asc())
                )
            ).all()
        )

    meals = list(
        (
            await db.scalars(
                select(Meal).where(
                    Meal.household_id == ctx.household_id,
                    Meal.status == "active",
                )
            )
        ).all()
    )
    ingredient_names, component_names = await load_meal_safety_texts(db, meals)
    allergies = _terms(household.allergies or [])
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
    day_schedules = {
        row.day_of_week: DayScheduleConfig(
            default_slot_type=row.default_slot_type,
            max_active_minutes=row.max_active_minutes,
            preferred_appliances=[str(item) for item in row.preferred_appliances or []],
            allow_pre_prep=row.allow_pre_prep,
            schedule_label=row.schedule_label,
        )
        for row in schedule_rows
    }
    safe_meals = [
        meal
        for meal in meals
        if assess_meal_safety(
            title=meal.title,
            ingredients=ingredient_names.get(meal.id, []),
            components=component_names.get(meal.id, []),
            llm_allergen_flags=[str(item) for item in meal.allergen_flags or []],
            household_allergies=allergies,
            people=people,
        ).status
        != "blocked_allergen"
    ]
    cutoff = datetime.now(UTC) - timedelta(days=REPEAT_COOLDOWN_DAYS)
    fresh = [
        meal
        for meal in safe_meals
        if meal.last_planned_at is None or _as_utc(meal.last_planned_at) < cutoff
    ]
    recent = [meal for meal in safe_meals if meal not in fresh]
    eligible = _order_favorites_for_prompt(fresh, rng=active_rng, current_meal_ids=current_meal_ids)
    if len(eligible) < 20:
        eligible.extend(
            _order_favorites_for_prompt(recent, rng=active_rng, current_meal_ids=current_meal_ids)[
                : 20 - len(eligible)
            ]
        )
    else:
        eligible = eligible[:20]
    sampled_deals = _sample_weekly_deals(deals, rng=active_rng, avoid_deal_ids=previous_deal_ids)
    profile = await load_fresh_household_profile(db, ctx.household_id)
    return PlannerContext(
        household=household,
        week_start_date=week_start_date,
        deals=sampled_deals,
        eligible_favorites=eligible,
        ingredient_names=ingredient_names,
        component_names=component_names,
        allergies=allergies,
        dislikes=_terms(household.dislikes or []),
        people=list(people),
        day_schedules=day_schedules,
        appliances=[str(item) for item in household.appliances or []],
        profile=profile,
    )


def resolve_week_start(household: Household, requested: date | None) -> date:
    timezone = household.timezone or "America/New_York"
    return current_week_start(timezone, requested) if requested else current_week_start(timezone)


def _virtual_day_schedule(day: int) -> DayScheduleConfig:
    return DayScheduleConfig(default_slot_type="planned_meal" if 1 <= day <= 5 else "skip")


def _schedule_for_day(context: PlannerContext, day: int) -> DayScheduleConfig:
    return context.day_schedules.get(day, _virtual_day_schedule(day))


def allocate_slot_types(
    data: MealPlanGenerateRequest,
    default_dinners: int,
    day_schedules: dict[int, DayScheduleConfig] | None = None,
) -> dict[int, str]:
    requested_count = data.dinners_count or max(1, min(7, default_dinners))
    slots = {day: "skip" for day in range(7)}
    if data.days is None and not data.slot_overrides and day_schedules:
        for day in range(7):
            slots[day] = day_schedules.get(day, _virtual_day_schedule(day)).default_slot_type
        return slots
    ordered_days = DEFAULT_DAY_PRIORITY if data.days is None else data.days
    for day in ordered_days[:requested_count]:
        slots[day] = "planned_meal"
    for day, slot_type in data.slot_overrides.items():
        slots[day] = slot_type
    return slots


SPECIALIZED_APPLIANCES = {
    "air_fryer",
    "instant_pot",
    "slow_cooker",
    "grill",
    "smoker",
    "rice_cooker",
}


def meal_requires_unowned_appliance(
    meal_tags: dict[str, Any], owned_appliances: list[str]
) -> list[str]:
    methods = meal_tags.get("cooking_methods", []) if isinstance(meal_tags, dict) else []
    owned = {normalize_cooking_method(item) for item in owned_appliances}
    missing: list[str] = []
    for item in methods if isinstance(methods, list) else []:
        method = normalize_cooking_method(str(item))
        if method in SPECIALIZED_APPLIANCES and method not in owned and method not in missing:
            missing.append(method)
    return missing


def meal_active_minutes(
    meal_tags: dict[str, Any], prep_minutes: int | None, cook_minutes: int | None
) -> int | None:
    methods = meal_tags.get("cooking_methods", []) if isinstance(meal_tags, dict) else []
    normalized = {normalize_cooking_method(str(item)) for item in methods if isinstance(item, str)}
    prep = prep_minutes or 0
    total = prep if "slow_cooker" in normalized else prep + (cook_minutes or 0)
    return total if total > 0 else None


def desired_new_count(
    planned_count: int,
    ratio: float,
    favorites_count: int,
    rng: random.Random | None = None,
) -> int:
    if ratio <= 0:
        desired = 0
    elif ratio >= 0.99:
        desired = planned_count
    else:
        raw = planned_count * ratio
        floor = int(raw)
        fraction = raw - floor
        active_rng = rng or random.SystemRandom()
        desired = floor + (1 if fraction > 0 and active_rng.random() < fraction else 0)
    if favorites_count < planned_count - desired:
        desired = planned_count - favorites_count
    return max(0, min(planned_count, desired))


def _deal_weight(deal: StoreDeal) -> float:
    weight = 1.0
    if deal.is_featured:
        weight *= 2.0
    if deal.category in {"meat", "produce"}:
        weight *= 1.6
    return weight


def _sample_weekly_deals(
    deals: list[StoreDeal],
    *,
    rng: random.Random | None = None,
    avoid_deal_ids: set[str] | None = None,
    limit: int = 15,
) -> list[StoreDeal]:
    """Keep featured deals visible while rotating the broader weekly deal slice."""
    active_rng = rng or random.SystemRandom()
    featured = [deal for deal in deals if deal.is_featured][:limit]
    remaining_slots = max(0, limit - len(featured))
    others = [deal for deal in deals if not deal.is_featured]
    avoid = avoid_deal_ids or set()
    fresh = [deal for deal in others if str(deal.id) not in avoid]
    pool = fresh if len(fresh) >= min(3, len(others)) else others

    sampled: list[StoreDeal] = []
    weighted_pool = list(pool)
    while weighted_pool and len(sampled) < remaining_slots:
        weights = [_deal_weight(deal) * active_rng.uniform(0.7, 1.3) for deal in weighted_pool]
        sampled.append(weighted_pool.pop(_weighted_index(weights, active_rng)))

    shuffled: list[StoreDeal] = []
    weighted_pool = featured + sampled
    while weighted_pool:
        weights = [_deal_weight(deal) * active_rng.uniform(0.7, 1.3) for deal in weighted_pool]
        shuffled.append(weighted_pool.pop(_weighted_index(weights, active_rng)))
    return shuffled


def _sample_deal_ingredients(
    deals: list[StoreDeal],
    excluded_terms: list[str] | None = None,
    *,
    rng: random.Random | None = None,
    count: int | None = None,
) -> list[str]:
    """Randomly sample 2–3 distinct dinner-worthy ingredients across prioritized deals."""
    active_rng = rng or random.SystemRandom()
    excluded_terms = excluded_terms or []
    candidates: list[tuple[str, float]] = []
    seen: set[str] = set()
    prioritized = sorted(
        deals,
        key=lambda deal: (
            not deal.is_featured,
            0 if deal.category in {"meat", "produce"} else 1,
        ),
    )
    for deal in prioritized:
        ingredient = deal.normalized_ingredient or canonicalize(deal.item_name)
        if not ingredient or ingredient in seen:
            continue
        if any(_term_in_text(term, ingredient) for term in excluded_terms):
            continue
        seen.add(ingredient)
        candidates.append((ingredient, _deal_weight(deal)))
    if not candidates:
        return []
    target = min(len(candidates), count if count is not None else active_rng.choice((2, 3)))
    selected: list[str] = []
    pool = list(candidates)
    while pool and len(selected) < target:
        weights = [weight * active_rng.uniform(0.7, 1.3) for _, weight in pool]
        ingredient, _weight = pool.pop(_weighted_index(weights, active_rng))
        selected.append(ingredient)
    return selected


def _preferred_discovery_appliance(
    context: PlannerContext, planned_days: list[int] | None
) -> str | None:
    owned = {normalize_cooking_method(item) for item in context.appliances}
    days = planned_days if planned_days is not None else sorted(context.day_schedules)
    for day in days:
        schedule = _schedule_for_day(context, day)
        for appliance in schedule.preferred_appliances:
            normalized = normalize_cooking_method(appliance)
            if normalized in owned:
                return normalized.replace("_", " ")
    return None


def _normalized_search_text(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.lower()))


def _search_words(text: str) -> set[str]:
    return set(_normalized_search_text(text).split())


def _contains_search_phrase(text: str, phrase: str) -> bool:
    normalized_text = _normalized_search_text(text)
    normalized_phrase = _normalized_search_text(phrase)
    return bool(normalized_phrase) and f" {normalized_phrase} " in f" {normalized_text} "


def _private_search_tokens(context: PlannerContext) -> set[str]:
    if context.profile is None:
        return set()
    facts = context.profile.deterministic
    tokens: set[str] = set()
    for person in facts.people:
        tokens.update(word for word in _search_words(person.name) if len(word) >= 2)
    sensitive_text = [
        *facts.hard_allergies,
        *facts.household_dislikes,
        facts.dietary_notes or "",
    ]
    for text in sensitive_text:
        tokens.update(word for word in _search_words(text) if len(word) >= 3)
    generic_household_words = {"the", "family", "household", "home", "kitchen"}
    tokens.update(
        word
        for word in _search_words(facts.household_name)
        if len(word) >= 2 and word not in generic_household_words
    )
    return tokens


def _private_search_phrases(context: PlannerContext) -> list[str]:
    if context.profile is None:
        return []
    facts = context.profile.deterministic
    household_name_words = _normalized_search_text(facts.household_name).split()
    household_phrases = [facts.household_name] if len(household_name_words) > 1 else []
    return [
        *household_phrases,
        facts.dietary_notes or "",
        *facts.hard_allergies,
        *facts.household_dislikes,
        *(person.name for person in facts.people),
    ]


def _safe_search_themes(context: PlannerContext, themes: list[str]) -> list[str]:
    private_tokens = _private_search_tokens(context)
    private_phrases = _private_search_phrases(context)
    return [
        theme
        for theme in themes
        if not (_search_words(theme) & private_tokens)
        and not any(_contains_search_phrase(theme, phrase) for phrase in private_phrases)
    ]


def _themed_search_query(theme: str, cuisine: str | None, cuisine_options: list[str]) -> str:
    themed = theme if "recipe" in theme else f"{theme} recipe"
    if any(_contains_search_phrase(themed, option) for option in cuisine_options):
        return themed
    if cuisine:
        return f"{cuisine} {themed}"
    return themed


def _health_search_cues(
    context: PlannerContext, health_focus: HealthFocus | None = None
) -> tuple[str | None, bool]:
    effective = health_focus or context.household.health_focus
    goals = set(context.household.nutrition_goals)
    cue = None
    if effective == "healthy":
        cue = "healthy"
    elif {"whole_foods", "veggie_forward"} & goals:
        cue = "balanced"
    return cue, "high_protein" in goals


def _apply_health_search_cues(
    queries: list[str],
    context: PlannerContext,
    health_focus: HealthFocus | None = None,
) -> list[str]:
    cue, high_protein = _health_search_cues(context, health_focus)
    if cue is None and not high_protein:
        return queries
    out: list[str] = []
    for index, query in enumerate(queries):
        updated = query.replace("dinner recipe", "main dish recipe")
        if updated == query and updated.endswith(" dinner"):
            updated = f"{updated[:-7]} main dish recipe"
        if cue and cue not in updated:
            updated = updated.replace("weeknight", f"{cue} weeknight", 1)
            if cue not in updated:
                updated = updated.replace("family ", f"{cue} family ", 1)
        if high_protein and index == 0 and "high protein" not in updated:
            if "main dish" in updated:
                updated = updated.replace("main dish", "high protein main dish", 1)
            elif " dinner" in updated:
                updated = updated.replace(" dinner", " high protein dinner", 1)
            else:
                updated = f"{updated} high protein"
        out.append(" ".join(updated.split()))
    return out


def _appliance_dinner_query(appliance: str, cuisine_part: str, ingredient_or_protein: str) -> str:
    if appliance == "air fryer":
        return f"family air fryer{cuisine_part} {ingredient_or_protein} main dish recipe"
    return f"easy family {appliance}{cuisine_part} dinner {ingredient_or_protein} recipe"


def _scope_search_queries(context: PlannerContext, queries: list[str], rng: random.Random) -> None:
    sites = list(
        dict.fromkeys((context.household.settings_json or {}).get("preferred_recipe_sites", []))
    )
    if not sites:
        return
    offset = (context.week_start_date.toordinal() // 7 * 4) % len(sites)
    selected = (sites[offset:] + sites[:offset])[:4]
    rng.shuffle(selected)
    width = 2 if len(selected) >= 3 else 1
    for index in range(min(2, len(queries))):
        group = selected[index * width : (index + 1) * width]
        if group:
            scoped = " OR ".join(f"site:{domain}" for domain in group)
            queries[index] = f"({scoped}) {queries[index]}"


def _weekly_search_theme(context: PlannerContext, rng: random.Random) -> str | None:
    if not context.profile:
        return None
    themes = _safe_search_themes(context, context.profile.llm_brief.search_query_themes)
    if not themes:
        return None
    # Disjoint rotations keep back-to-back weeks distinct even when the
    # household's recent meals change which themes are still fresh.
    week = context.week_start_date.toordinal() // 7
    if not context.regenerating:
        themes = list(dict.fromkeys(themes))[week % 2 :: 2]
        if not themes:
            return None
    avoid = _avoidance(context.avoid_entries, context)
    recent_tokens = [_meal_similarity_signature(title).core_tokens for title in avoid.titles]
    fresh = []
    for theme in themes:
        signature = _meal_similarity_signature(theme)
        if signature.flavors & (avoid.hard_flavors | avoid.soft_flavors):
            continue
        if any(len(signature.core_tokens & tokens) >= 2 for tokens in recent_tokens):
            continue
        fresh.append(theme)
    if context.regenerating:
        return rng.choice(fresh or themes)
    # Use the normal cuisine/protein query if the scheduled group is stale.
    # Borrowing from the other group could repeat the next week's theme.
    return fresh[(week // 2) % len(fresh)] if fresh else None


def _rich_search_queries(
    context: PlannerContext,
    desired_new: int,
    planned_days: list[int] | None,
    rng: random.Random,
    health_focus: HealthFocus | None = None,
) -> list[str]:
    ingredients = _sample_deal_ingredients(
        context.deals, context.allergies + context.dislikes, rng=rng, count=4
    )
    cuisine_options = list(
        dict.fromkeys(context.profile.deterministic.preferred_cuisines if context.profile else [])
    )
    cuisines = [item.replace("_", " ") for item in cuisine_options if item.strip()]
    if cuisines:
        rng.shuffle(cuisines)
    proteins: list[str] = []
    for meal in context.eligible_favorites:
        tags = meal.tags if isinstance(meal.tags, dict) else {}
        for item in tags.get("proteins", []) if isinstance(tags.get("proteins"), list) else []:
            protein = str(item).strip().replace("_", " ")
            if protein and protein not in proteins:
                proteins.append(protein)
    if not proteins:
        proteins = ["chicken", "beef", "pork", "salmon"]
    else:
        rng.shuffle(proteins)
    theme = _weekly_search_theme(context, rng)
    appliance = _preferred_discovery_appliance(context, planned_days) if desired_new > 0 else None
    cuisine_cycle: list[str | None] = list(cuisines) if cuisines else [None]
    queries: list[str] = []
    seen: set[str] = set()

    def add(query: str) -> None:
        compact = " ".join(query.split())
        key = compact.lower()
        if compact and key not in seen:
            seen.add(key)
            queries.append(compact)

    for index in range(4):
        cuisine = cuisine_cycle[index % len(cuisine_cycle)]
        cuisine_part = f" {cuisine}" if cuisine else ""
        ingredient = ingredients[index % len(ingredients)] if ingredients else None
        protein = proteins[index % len(proteins)]
        if index == 1 and theme:
            add(_themed_search_query(theme, cuisine, cuisine_options))
        elif index == 0 and appliance:
            add(_appliance_dinner_query(appliance, cuisine_part, ingredient or protein))
        elif index == 2:
            add(f"easy family{cuisine_part} weeknight {protein} dinner recipe")
        else:
            add(f"easy family{cuisine_part} weeknight dinner {ingredient or protein} recipe")
    fallback_index = 0
    while len(queries) < 4 and fallback_index < 8:
        cuisine = cuisine_cycle[fallback_index % len(cuisine_cycle)]
        cuisine_part = f" {cuisine}" if cuisine else ""
        protein = proteins[fallback_index % len(proteins)]
        add(f"easy family{cuisine_part} weeknight {protein} dinner recipe")
        fallback_index += 1
    queries = queries[:4]
    _scope_search_queries(context, queries, rng)
    return _apply_health_search_cues(queries, context, health_focus)


def _search_queries(
    context: PlannerContext,
    desired_new: int,
    planned_days: list[int] | None = None,
    rng: random.Random | None = None,
    health_focus: HealthFocus | None = None,
) -> list[str]:
    active_rng = rng or random.SystemRandom()
    if desired_new >= 3:
        return _rich_search_queries(context, desired_new, planned_days, active_rng, health_focus)
    ingredients = _sample_deal_ingredients(
        context.deals, context.allergies + context.dislikes, rng=rng
    )
    preferred_sites = (context.household.settings_json or {}).get("preferred_recipe_sites", [])
    appliance = _preferred_discovery_appliance(context, planned_days) if desired_new > 0 else None
    cuisines = context.profile.deterministic.preferred_cuisines if context.profile else []
    cuisine: str | None = None
    search_theme = _weekly_search_theme(context, active_rng)
    if cuisines:
        cuisine = (rng.choice(cuisines) if rng is not None else cuisines[0]).replace("_", " ")
    cuisine_part = f" {cuisine}" if cuisine else ""
    if preferred_sites and desired_new > 0:
        ingredient = ingredients[0] if ingredients else "chicken"
        first = (
            _appliance_dinner_query(appliance, cuisine_part, ingredient)
            if appliance
            else f"easy family{cuisine_part} weeknight dinner {ingredient}"
        )
        second = (
            _themed_search_query(search_theme, cuisine, cuisines)
            if search_theme
            else f"easy family{cuisine_part} weeknight dinner {ingredient} recipe"
        )
        queries = [first, second]
        _scope_search_queries(context, queries, active_rng)
        return _apply_health_search_cues(queries, context, health_focus)
    queries = [
        f"easy family{cuisine_part} weeknight dinner {ingredient} recipe"
        for ingredient in ingredients[:2]
    ]
    if search_theme and desired_new > 0:
        themed = _themed_search_query(search_theme, cuisine, cuisines)
        if themed not in queries:
            queries.insert(0, themed)
    tags = context.eligible_favorites[0].tags if context.eligible_favorites else {}
    proteins = tags.get("proteins", []) if isinstance(tags, dict) else []
    protein = str(proteins[0]) if proteins else "chicken"
    if not queries and desired_new:
        queries.append(f"easy family{cuisine_part} weeknight {protein} dinner recipe")
        queries.append("quick kid friendly weeknight dinner recipe")
    if appliance:
        ingredient = ingredients[0] if ingredients else protein
        queries.insert(0, _appliance_dinner_query(appliance, cuisine_part, ingredient))
    if search_theme and len(queries) < 2 and desired_new > 0:
        fallback = f"easy family{cuisine_part} weeknight {protein} dinner recipe"
        if fallback not in queries:
            queries.append(fallback)
    return _apply_health_search_cues(queries[:2], context, health_focus)


WAF_BLOCK_STATUS_CODES = {401, 403, 406, 429, 451}
DOMAIN_BLOCK_COOLDOWN = timedelta(days=7)
DOMAIN_TRANSIENT_COOLDOWN = timedelta(hours=6)
MAX_DISCOVERY_FETCH_ATTEMPTS = 5
STAGE2_SEARCH_TIMEOUT_SECONDS = 5.0
STAGE2_TOTAL_TIMEOUT_SECONDS = 8.0
DISCOVERY_FETCH_TIMEOUT_SECONDS = 5.0


def normalize_domain(url: str) -> str | None:
    try:
        hostname = urlparse(url).hostname
    except ValueError:
        return None
    if not hostname:
        return None
    normalized = hostname.lower().rstrip(".")
    if normalized.startswith("www."):
        normalized = normalized[4:]
    return normalized or None


def _is_clean_scrape(scraped: ScrapedRecipe) -> bool:
    return bool(scraped.title and scraped.title.strip()) and (
        len(scraped.raw_ingredients) >= 4
        or bool(scraped.fallback_text and len(scraped.fallback_text.strip()) >= 200)
    )


def _is_underfilled_scrape(scraped: ScrapedRecipe) -> bool:
    return (
        bool(scraped.title and scraped.title.strip())
        and 0 < len(scraped.raw_ingredients) < 4
        and not bool(scraped.fallback_text and len(scraped.fallback_text.strip()) >= 200)
    )


_NON_DINNER_CATEGORY_RE = re.compile(
    r"\b(?:appetizers?|snacks?|side\s+dish(?:es)?|desserts?|drinks?|beverages?|cocktails?|"
    r"breakfast|brunch|condiments?|dips?|sauces?|baking|candy|bread)\b",
    re.IGNORECASE,
)
_DINNER_CATEGORY_CUES_RE = re.compile(
    r"\b(?:main|dinner|entree|entrée|supper)\b",
    re.IGNORECASE,
)
_HARD_NON_DINNER_TERMS = (
    r"appetizers?|snacks?|finger foods?|party dips?|cheese balls?|crostini|bruschetta|"
    r"mozzarella sticks?|jalape[nñ]o poppers?|corn ?dogs?|pizza rolls?|pretzel bites?|"
    r"deviled eggs?|party mix|trail mix|spinach artichoke dip|cheese dip|dip recipe"
)
_HARD_NON_DINNER_RE = re.compile(rf"\b(?:{_HARD_NON_DINNER_TERMS})\b", re.IGNORECASE)
_NON_DINNER_RE = re.compile(
    rf"\b(?:{_HARD_NON_DINNER_TERMS}|sourdough bread|banana bread|bread recipe|cake|cupcakes?|"
    r"cookies?|brownies?|cheesecake|pie crust|frosting|icing|muffins?|pancakes?|waffles?|"
    r"smoothie|milkshake|cocktail|margarita|lemonade|granola|"
    r"seasoning mix|spice rub|salad dressing|marinade|gravy recipe|dips?|guacamole|hummus|"
    r"salsa recipe|bites)\b",
    re.IGNORECASE,
)
_SAVORY_DINNER_CUES_RE = re.compile(
    r"\b(?:meatloaf|chicken pot pie|shepherd'?s pie|savory|flatbread pizza|"
    r"(?:fried\s+)?chicken\s+(?:and|with)\s+waffles|waffles\s+with\s+(?:fried\s+)?chicken|"
    r"french[-\s]+dip(?![-\s]+(?:sauce|dressing|seasoning|mix))(?:[-\s]+sandwich(?:es)?)?)\b|"
    r"\b(?:steak|salmon|chicken) bites\b.*?\b(?:potatoes?|rice|bowl|veggie|dinner|skillet)\b",
    re.IGNORECASE,
)
_SAVORY_ENTREE_BASE_RE = re.compile(
    r"(?:muffins?|pancakes?|waffles?)",
    re.IGNORECASE,
)
_ENTREE_PROTEIN_PATTERN = (
    r"chicken|salmon|steak|pork|beef|shrimp|tofu|fish|turkey|bacon|sausage|eggs?|crab"
)
_SAVORY_ENTREE_PROTEIN_RE = re.compile(
    rf"\b(?:{_ENTREE_PROTEIN_PATTERN}|lentils?|beans?)\b",
    re.IGNORECASE,
)
_CONDIMENT_FLAVORING_RE = re.compile(
    r"(?:seasoning mix|spice rub|salad dressing|marinade|gravy recipe|dips?|guacamole|hummus)",
    re.IGNORECASE,
)
_ENTREE_PROTEIN_RE = re.compile(
    rf"\b(?:{_ENTREE_PROTEIN_PATTERN})\b",
    re.IGNORECASE,
)
_COATED_ENTREE_RE = re.compile(
    rf"\b(?:marinade|salad dressing|spice rub|seasoning mix|gravy|guacamole|hummus)[-\s]+"
    rf"(?:crusted|topped|coated|glazed)\s+(?:{_ENTREE_PROTEIN_PATTERN})\b"
    r"(?!\s+(?:dips?|marinade|guacamole|hummus|seasoning mix|spice rub|salad dressing)\b)",
    re.IGNORECASE,
)
_ENTREE_WITH_FLAVORING_RE = re.compile(
    rf"\b(?:{_ENTREE_PROTEIN_PATTERN})\b.*\bwith\b.*"
    r"\b(?:marinade|salad dressing|spice rub|seasoning mix|gravy|dips?|guacamole|hummus)\b",
    re.IGNORECASE,
)
_ENTREE_IN_FLAVORING_RE = re.compile(
    rf"\b(?:{_ENTREE_PROTEIN_PATTERN})\b.*\bin\b.*"
    r"\b(?:marinade|salad dressing|spice rub|seasoning mix|gravy|dips?|guacamole|hummus)\b",
    re.IGNORECASE,
)


def _has_uncovered_flavoring_head(head_text: str) -> bool:
    head_end = len(head_text.rstrip())
    strong_cue_spans = [
        match.span()
        for match in _SAVORY_DINNER_CUES_RE.finditer(head_text)
        if match.group(0).lower() != "savory"
    ]
    strong_cue_spans.extend(match.span() for match in _COATED_ENTREE_RE.finditer(head_text))
    return any(
        match.end() == head_end
        and _CONDIMENT_FLAVORING_RE.fullmatch(match.group(0))
        and not any(
            start <= match.start() and match.end() <= end for start, end in strong_cue_spans
        )
        for match in _NON_DINNER_RE.finditer(head_text)
    )


def _is_non_dinner_candidate(title: str, url: str, scraped: ScrapedRecipe | None = None) -> bool:
    if scraped is not None and scraped.category:
        category = scraped.category
        if _NON_DINNER_CATEGORY_RE.search(category) and not _DINNER_CATEGORY_CUES_RE.search(
            category
        ):
            return True
    text = " ".join(
        value
        for value in (
            title,
            url,
            scraped.title if scraped is not None else "",
        )
        if value
    )
    if _HARD_NON_DINNER_RE.search(text):
        return True
    cue_matches = list(_SAVORY_DINNER_CUES_RE.finditer(text))
    matches = list(_NON_DINNER_RE.finditer(text))
    strong_cue_spans = [match.span() for match in cue_matches if match.group(0).lower() != "savory"]
    uncovered_matches = [
        match
        for match in matches
        if not any(start <= match.start() and match.end() <= end for start, end in strong_cue_spans)
    ]
    if strong_cue_spans and not uncovered_matches:
        return False
    if (
        uncovered_matches
        and any(match.group(0).lower() == "savory" for match in cue_matches)
        and _SAVORY_ENTREE_PROTEIN_RE.search(text)
        and all(_SAVORY_ENTREE_BASE_RE.fullmatch(match.group(0)) for match in uncovered_matches)
    ):
        return False
    flavoring_text = " ".join(
        value
        for value in (
            title,
            scraped.title if scraped is not None else "",
        )
        if value
    )
    flavoring_in_title = any(
        _CONDIMENT_FLAVORING_RE.fullmatch(match.group(0))
        for match in _NON_DINNER_RE.finditer(flavoring_text)
    )
    with_head_text = re.split(r"\bwith\b", flavoring_text, maxsplit=1, flags=re.IGNORECASE)[0]
    in_head_text = re.split(r"\bin\b", flavoring_text, maxsplit=1, flags=re.IGNORECASE)[0]
    entree_with_flavoring = (
        (
            _ENTREE_WITH_FLAVORING_RE.search(flavoring_text)
            and not _has_uncovered_flavoring_head(with_head_text)
        )
        or (
            _ENTREE_IN_FLAVORING_RE.search(flavoring_text)
            and not _has_uncovered_flavoring_head(in_head_text)
        )
        or _COATED_ENTREE_RE.search(flavoring_text)
        or (_ENTREE_PROTEIN_RE.search(flavoring_text) and not flavoring_in_title)
    )
    if (
        uncovered_matches
        and entree_with_flavoring
        and all(_CONDIMENT_FLAVORING_RE.fullmatch(match.group(0)) for match in uncovered_matches)
    ):
        return False
    return bool(matches)


async def _record_domain_cooldown(
    db: AsyncSession,
    domain: str,
    *,
    status_code: int | None,
    blocked_until: datetime,
) -> None:
    try:
        async with db.begin_nested():
            now = datetime.now(UTC)
            row = await db.get(RecipeDomainCooldown, domain)
            if row is None:
                row = RecipeDomainCooldown(
                    domain=domain,
                    last_status_code=status_code,
                    failure_count=1,
                    blocked_until=blocked_until,
                    updated_at=now,
                )
                db.add(row)
            else:
                row.last_status_code = status_code
                row.failure_count = (row.failure_count or 0) + 1
                row.blocked_until = blocked_until
                row.updated_at = now
            await db.flush()
    except Exception as exc:
        logger.warning("Failed to persist domain cooldown for %s: %s", domain, exc)


@dataclass(frozen=True)
class PlannedMeal:
    meal_id: uuid.UUID | None
    title: str
    source_url: str | None
    flavors: frozenset[str]
    soft: bool = False


AvoidEntry = PlannedMeal | tuple[uuid.UUID | None, str, str | None]


def _planned_meal(entry: AvoidEntry) -> PlannedMeal:
    if isinstance(entry, PlannedMeal):
        return entry
    return PlannedMeal(*entry, flavors=flavor_profile_signature(entry[1]))


@dataclass
class _Avoidance:
    ids: set[uuid.UUID] = field(default_factory=set)
    titles: set[str] = field(default_factory=set)
    urls: set[str] = field(default_factory=set)
    hard_flavors: frozenset[str] = frozenset()
    soft_flavors: frozenset[str] = frozenset()

    def matches_result(self, row: SearchResult, recipe: ScrapedRecipe | None = None) -> bool:
        if recipe and (
            _canonical_url_key(recipe.url) in self.urls
            or canonicalize(recipe.title or "") in self.titles
            or flavor_profile_signature(recipe.title or "", row.snippet) & self.hard_flavors
        ):
            return True
        return bool(
            _canonical_url_key(row.url) in self.urls
            or canonicalize(row.title) in self.titles
            or flavor_profile_signature(row.title, row.snippet) & self.hard_flavors
        )


def _avoidance(entries: Sequence[AvoidEntry], context: PlannerContext) -> _Avoidance:
    avoid = _Avoidance()
    for entry in entries:
        meal = _planned_meal(entry)
        if meal.meal_id:
            avoid.ids.add(meal.meal_id)
        avoid.titles.add(canonicalize(meal.title))
        if meal.source_url:
            avoid.urls.add(_canonical_url_key(meal.source_url))
        if meal.soft:
            avoid.soft_flavors |= meal.flavors
        else:
            avoid.hard_flavors |= meal.flavors
    for favorite in context.eligible_favorites:
        if favorite.id in avoid.ids or canonicalize(favorite.title) in avoid.titles:
            if favorite.source_url:
                avoid.urls.add(_canonical_url_key(favorite.source_url))
    return avoid


_DISCOVERY_CACHE: dict[uuid.UUID, dict[str, tuple[float, DiscoveryContext]]] = {}
_REGENERATION_RING: dict[uuid.UUID, list[tuple[float, PlannedMeal]]] = {}
REGENERATION_RING_TTL_SECONDS = 1800
REGENERATION_RING_MAX_ENTRIES = 15


def clear_discovery_cache() -> None:
    _DISCOVERY_CACHE.clear()


def clear_regeneration_history() -> None:
    _REGENERATION_RING.clear()


def _live_regeneration_ring_entries(
    household_id: uuid.UUID,
) -> list[tuple[float, PlannedMeal]]:
    now = time.monotonic()
    entries = [
        entry
        for entry in _REGENERATION_RING.get(household_id, [])
        if now - entry[0] <= REGENERATION_RING_TTL_SECONDS
    ]
    _REGENERATION_RING[household_id] = entries
    return entries[-REGENERATION_RING_MAX_ENTRIES:]


def _regeneration_ring_entries(household_id: uuid.UUID) -> list[AvoidEntry]:
    return [meal for _, meal in _live_regeneration_ring_entries(household_id)]


def _record_regeneration_entries(household_id: uuid.UUID, entries: list[AvoidEntry]) -> None:
    now = time.monotonic()
    existing = _live_regeneration_ring_entries(household_id)
    existing.extend((now, _planned_meal(entry)) for entry in entries)
    deduped: list[tuple[float, PlannedMeal]] = []
    seen: set[tuple[uuid.UUID | None, str]] = set()
    for created, meal in reversed(existing):
        key = (meal.meal_id, canonicalize(meal.title))
        if key in seen:
            continue
        seen.add(key)
        deduped.append((created, meal))
    deduped.reverse()
    _REGENERATION_RING[household_id] = deduped[-REGENERATION_RING_MAX_ENTRIES:]


def _discovery_cache_key(
    context: PlannerContext,
    queries: list[str],
    desired_new: int,
    deal_focused: bool,
    planned_days: list[int] | None,
) -> str:
    days = ",".join(str(day) for day in planned_days or [])
    people_signature = ",".join(
        f"{person.person_id}:{'|'.join(sorted(person.allergies))}:{person.block_household_plan}"
        for person in context.people
    )
    safety_signature = "|".join([*context.allergies, *context.dislikes, people_signature])
    return "\n".join([str(desired_new), str(deal_focused), days, safety_signature, *queries])


def _cached_discovery(context: PlannerContext, key: str) -> DiscoveryContext | None:
    household_id = getattr(context.household, "id", None)
    if household_id is None:
        return None
    entry = _DISCOVERY_CACHE.get(household_id, {}).get(key)
    if entry is None:
        return None
    created_at, discovery = entry
    if time.monotonic() - created_at > DISCOVERY_CACHE_TTL_SECONDS:
        _DISCOVERY_CACHE.get(household_id, {}).pop(key, None)
        return None
    return discovery


def _store_discovery_cache(context: PlannerContext, key: str, discovery: DiscoveryContext) -> None:
    household_id = getattr(context.household, "id", None)
    if household_id is None:
        return
    entries = _DISCOVERY_CACHE.setdefault(household_id, {})
    while len(entries) >= DISCOVERY_CACHE_MAX_ENTRIES_PER_HOUSEHOLD:
        entries.pop(next(iter(entries)))
    entries[key] = (time.monotonic(), discovery)


def _assess_discovered_meal_safety(
    context: PlannerContext,
    *,
    title: str,
    brief_description: str,
    scraped: ScrapedRecipe | None = None,
    allergen_flags: list[str] | None = None,
) -> AllergenAssessment:
    ingredients = [brief_description] if brief_description.strip() else []
    if scraped is not None:
        ingredients.extend(scraped.raw_ingredients)
    return assess_meal_safety(
        title=title,
        ingredients=ingredients,
        components=[],
        llm_allergen_flags=allergen_flags or [],
        household_allergies=context.allergies,
        people=context.people,
    )


async def _cancel_incomplete_tasks(tasks: list[asyncio.Task[None]]) -> None:
    incomplete = [task for task in tasks if not task.done()]
    for task in incomplete:
        task.cancel()
    if incomplete:
        await asyncio.gather(*incomplete, return_exceptions=True)


async def discover_recipes(
    context: PlannerContext,
    search_provider: SearchProvider,
    recipe_fetcher: RecipeFetcher,
    *,
    desired_new: int,
    deal_focused: bool = False,
    db: AsyncSession | None = None,
    planned_days: list[int] | None = None,
    bypass_cache: bool = False,
    rng: random.Random | None = None,
    health_focus: HealthFocus | None = None,
) -> DiscoveryContext:
    if desired_new <= 0:
        return DiscoveryContext(results=[], scraped={}, allowed_urls=set())
    active_rng = rng or random.SystemRandom()
    queries = _search_queries(
        context, desired_new, planned_days, rng=active_rng, health_focus=health_focus
    )
    preferred_sites = (context.household.settings_json or {}).get("preferred_recipe_sites", [])
    if deal_focused and context.deals and not preferred_sites:
        ingredients = _sample_deal_ingredients(
            context.deals, context.allergies + context.dislikes, rng=active_rng
        )
        if ingredients:
            queries.insert(0, f"easy family dinner {ingredients[0]} recipe sale")
    rich_discovery = desired_new >= 3
    active_queries = queries[: 4 if rich_discovery else 2]
    cache_key = _discovery_cache_key(
        context, active_queries, desired_new, deal_focused, planned_days
    )
    avoid = _avoidance(context.avoid_entries, context)
    if context.avoid_entries:
        cache_key += json.dumps(
            [
                sorted(avoid.titles),
                sorted(avoid.urls),
                sorted(avoid.hard_flavors),
                sorted(avoid.soft_flavors),
            ]
        )
    cached = None if bypass_cache else _cached_discovery(context, cache_key)
    if cached is not None:
        return DiscoveryContext(
            results=cached.results,
            scraped=cached.scraped,
            allowed_urls=cached.allowed_urls,
            cache_hit=True,
        )

    search_outcomes: list[tuple[str, list[SearchResult] | BaseException]] = []

    async def run_search(query: str) -> None:
        try:
            rows = await search_provider.search(query, max_results=6)
        except Exception as exc:
            search_outcomes.append((query, exc))
        else:
            search_outcomes.append((query, rows))

    stage2_started = asyncio.get_running_loop().time()
    search_tasks = [asyncio.create_task(run_search(query)) for query in active_queries]
    try:
        async with asyncio.timeout(STAGE2_SEARCH_TIMEOUT_SECONDS):
            await asyncio.gather(*search_tasks, return_exceptions=True)
    except TimeoutError:
        logger.info("Stage 2 search reached the 5s timeout; using completed results")
    finally:
        await _cancel_incomplete_tasks(search_tasks)

    rows_by_query = {
        query: rows for query, rows in search_outcomes if not isinstance(rows, BaseException)
    }
    for query, outcome in search_outcomes:
        if isinstance(outcome, BaseException):
            logger.info("Discovery search failed for %r: %s", query, outcome)

    result_pairs: list[tuple[str, SearchResult]] = []
    if rich_discovery:
        max_rows = max((len(rows_by_query.get(query, [])) for query in active_queries), default=0)
        for row_index in range(max_rows):
            for query in active_queries:
                search_rows = rows_by_query.get(query, [])
                if row_index < len(search_rows):
                    result_pairs.append((query, search_rows[row_index]))
    else:
        for query in active_queries:
            result_pairs.extend((query, result) for result in rows_by_query.get(query, []))

    results: list[SearchResult] = []
    seen: set[str] = set()
    for _query, result in result_pairs:
        if result.url in seen:
            continue
        if _is_non_dinner_candidate(result.title, result.url):
            logger.info("Skipping non-dinner discovery result: %s", result.title)
            continue
        assessment = _assess_discovered_meal_safety(
            context,
            title=result.title,
            brief_description=result.snippet or "",
        )
        if assessment.status == "blocked_allergen":
            logger.info("Skipping allergen-conflicting discovery result: %s", result.title)
            continue
        seen.add(result.url)
        results.append(result)
    if rich_discovery:
        active_rng.shuffle(results)
    if avoid.soft_flavors:
        results.sort(
            key=lambda row: bool(
                flavor_profile_signature(row.title, row.snippet or "") & avoid.soft_flavors
            )
        )

    # Use any spare fetch capacity to safety-check last-resort dinners.
    if context.avoid_entries:
        results.sort(key=avoid.matches_result)
    blocked_domains: set[str] = set()
    if db is not None:
        now = datetime.now(UTC)
        candidate_domains = {
            domain for url in seen if (domain := normalize_domain(url)) is not None
        }
        if candidate_domains:
            rows = (
                await db.scalars(
                    select(RecipeDomainCooldown).where(
                        RecipeDomainCooldown.domain.in_(sorted(candidate_domains)),
                        RecipeDomainCooldown.blocked_until > now,
                    )
                )
            ).all()
            blocked_domains = {row.domain for row in rows}

    def _is_cooled(result: SearchResult) -> bool:
        domain = normalize_domain(result.url)
        return domain is not None and domain in blocked_domains

    open_candidates = [result for result in results if not _is_cooled(result)]
    fetch_batch: list[SearchResult] = []
    batch_domains: set[str] = set()
    for result in open_candidates:
        domain = normalize_domain(result.url) or result.url
        if domain in batch_domains:
            continue
        batch_domains.add(domain)
        fetch_batch.append(result)
        if len(fetch_batch) >= (8 if rich_discovery else MAX_DISCOVERY_FETCH_ATTEMPTS):
            break

    fetch_outcomes: list[tuple[SearchResult, ScrapedRecipe | None, BaseException | None]] = []

    async def fetch_candidate(result: SearchResult) -> None:
        try:
            recipe = await asyncio.wait_for(
                recipe_fetcher.fetch(result.url), timeout=DISCOVERY_FETCH_TIMEOUT_SECONDS
            )
        except Exception as exc:
            fetch_outcomes.append((result, None, exc))
        else:
            fetch_outcomes.append((result, recipe, None))

    if fetch_batch:
        stage2_elapsed = asyncio.get_running_loop().time() - stage2_started
        remaining_stage2_budget = max(0.0, STAGE2_TOTAL_TIMEOUT_SECONDS - stage2_elapsed)
        if remaining_stage2_budget > 0:
            fetch_tasks = [asyncio.create_task(fetch_candidate(result)) for result in fetch_batch]
            try:
                async with asyncio.timeout(remaining_stage2_budget):
                    await asyncio.gather(*fetch_tasks, return_exceptions=True)
            except TimeoutError:
                logger.info(
                    "Stage 2 discovery reached the 8s total ceiling; using completed results"
                )
            finally:
                await _cancel_incomplete_tasks(fetch_tasks)
        else:
            logger.info("Stage 2 discovery exhausted the 8s total ceiling before recipe fetches")

    outcomes_by_url = {result.url: (recipe, exc) for result, recipe, exc in fetch_outcomes}
    scraped: dict[str, ScrapedRecipe] = {}
    unsafe_urls: set[str] = set()
    for result in fetch_batch:
        fetch_outcome = outcomes_by_url.get(result.url)
        if fetch_outcome is None:
            continue
        fetched_recipe, fetch_error = fetch_outcome
        if fetch_error is not None or fetched_recipe is None:
            logger.warning("Recipe fetch failed for %s: %s", result.url, fetch_error)
            if db is not None and fetch_error is not None:
                failure_url = (
                    fetch_error.final_url
                    if isinstance(fetch_error, RecipeFetchError) and fetch_error.final_url
                    else result.url
                )
                domain = normalize_domain(failure_url)
                if domain is not None:
                    now = datetime.now(UTC)
                    if (
                        isinstance(fetch_error, RecipeFetchError)
                        and fetch_error.status_code in WAF_BLOCK_STATUS_CODES
                    ):
                        await _record_domain_cooldown(
                            db,
                            domain,
                            status_code=fetch_error.status_code,
                            blocked_until=now + DOMAIN_BLOCK_COOLDOWN,
                        )
                    elif (
                        isinstance(fetch_error, RecipeFetchError)
                        and fetch_error.is_transient
                        or isinstance(fetch_error, httpx.HTTPError)
                    ):
                        await _record_domain_cooldown(
                            db,
                            domain,
                            status_code=getattr(fetch_error, "status_code", None),
                            blocked_until=now + DOMAIN_TRANSIENT_COOLDOWN,
                        )
            continue
        if _is_non_dinner_candidate(result.title, result.url, fetched_recipe):
            logger.info("Skipping non-dinner scraped recipe: %s", result.title)
            unsafe_urls.add(result.url)
            continue
        if _is_underfilled_scrape(fetched_recipe):
            logger.info("Skipping underfilled scraped recipe: %s", result.title)
            unsafe_urls.add(result.url)
            continue
        assessment = _assess_discovered_meal_safety(
            context,
            title=fetched_recipe.title or result.title,
            brief_description=result.snippet or "",
            scraped=fetched_recipe,
        )
        if assessment.status == "blocked_allergen":
            logger.info("Skipping allergen-conflicting scraped recipe: %s", result.title)
            unsafe_urls.add(result.url)
            continue
        scraped[result.url] = fetched_recipe
        if _is_clean_scrape(fetched_recipe):
            if db is not None:
                domain = normalize_domain(result.url)
                if domain is not None:
                    try:
                        async with db.begin_nested():
                            await db.execute(
                                delete(RecipeDomainCooldown).where(
                                    RecipeDomainCooldown.domain == domain
                                )
                            )
                    except Exception as clear_exc:
                        logger.warning(
                            "Failed to clear domain cooldown for %s: %s", domain, clear_exc
                        )

    prompt_results = open_candidates if open_candidates else list(results)
    order = {result.url: index for index, result in enumerate(results)}

    def _sort_key(result: SearchResult) -> tuple[int, int]:
        recipe = scraped.get(result.url)
        if recipe is not None and _is_clean_scrape(recipe):
            return (0, order[result.url])
        if recipe is not None:
            return (1, order[result.url])
        return (2, order[result.url])

    prompt_results = [result for result in prompt_results if result.url not in unsafe_urls]
    prompt_results.sort(key=_sort_key)
    if context.avoid_entries:
        prompt_results.sort(key=lambda row: avoid.matches_result(row, scraped.get(row.url)))
    prompt_results = prompt_results[:8]
    discovery = DiscoveryContext(
        results=prompt_results,
        scraped=scraped,
        allowed_urls={result.url for result in prompt_results if result.url in scraped},
    )
    _store_discovery_cache(context, cache_key, discovery)
    return discovery


def _meal_prompt_lines(
    context: PlannerContext,
    excluded_ids: set[uuid.UUID] | None = None,
    *,
    enable_kid_forks: bool | None = None,
) -> str:
    lines = []
    excluded_ids = excluded_ids or set()
    if enable_kid_forks is None:
        enable_kid_forks = context.household.enable_kid_forks
    for meal in context.eligible_favorites:
        if meal.id in excluded_ids:
            continue
        tags = meal.tags or {}
        proteins = ",".join(str(item) for item in tags.get("proteins", []))
        methods = ",".join(str(item) for item in tags.get("cooking_methods", []))
        total_minutes = (meal.prep_minutes or 0) + (meal.cook_minutes or 0)
        parts = [f"- id={meal.id} title={meal.title!r}"]
        if proteins:
            parts.append(f"protein={proteins}")
        if methods:
            parts.append(f"methods={methods}")
        if total_minutes:
            parts.append(f"total_minutes={total_minutes}")
        if meal.pre_prep_notes:
            parts.append("has_pre_prep=yes")
        if meal.prep_minutes is not None:
            parts.append(f"prep={meal.prep_minutes}")
        if meal.cook_minutes is not None:
            parts.append(f"cook={meal.cook_minutes}")
        if meal.avg_rating is not None:
            parts.append(f"rating={meal.avg_rating}")
        if enable_kid_forks and meal.kid_variation_notes:
            parts.append(f"kid_fork={meal.kid_variation_notes}")
        lines.append(" ".join(parts))
    return "\n".join(lines) or "- none available"


def _favorite_taste_reference_lines(context: PlannerContext) -> str:
    lines: list[str] = []
    for meal in context.eligible_favorites[:12]:
        tags = meal.tags or {}
        proteins = ",".join(str(item) for item in tags.get("proteins", []))
        methods = ",".join(str(item) for item in tags.get("cooking_methods", []))
        parts = [f"- title={meal.title!r}"]
        if proteins:
            parts.append(f"protein={proteins}")
        if methods:
            parts.append(f"methods={methods}")
        lines.append(" ".join(parts))
    return "\n".join(lines) or "- none available"


def _deal_prompt_lines(context: PlannerContext) -> str:
    lines: list[str] = []
    for deal in context.deals:
        parts = [
            f"- id={deal.id} {deal.item_name} ({deal.normalized_ingredient})",
            deal.sale_price_text,
            f"category={deal.category}",
        ]
        if deal.is_featured:
            parts.append("featured")
        if deal.valid_through is not None:
            parts.append(f"valid_through={deal.valid_through.isoformat()}")
        lines.append(" ".join(part for part in parts if part))
    return "\n".join(lines) or "- none"


def _clip_prompt_text(value: str | None, limit: int) -> str:
    compact = " ".join((value or "").split())
    return compact[:limit]


def _discovery_prompt_lines(discovery: DiscoveryContext, avoid: _Avoidance | None = None) -> str:
    lines: list[str] = []
    for result in discovery.results[:8]:
        scraped = discovery.scraped.get(result.url)
        if avoid and avoid.matches_result(result, scraped):
            continue
        details = ""
        if scraped is not None:
            ingredients = "; ".join(scraped.raw_ingredients[:5])[:160]
            detail_parts = []
            if scraped.title:
                detail_parts.append(f"scraped_title={_clip_prompt_text(scraped.title, 100)}")
            if ingredients:
                detail_parts.append(f"ingredients={ingredients}")
            if scraped.prep_minutes is not None:
                detail_parts.append(f"prep={scraped.prep_minutes}")
            if scraped.cook_minutes is not None:
                detail_parts.append(f"cook={scraped.cook_minutes}")
            details = " " + " ".join(detail_parts) if detail_parts else ""
        snippet = _clip_prompt_text(result.snippet, 140)
        lines.append(f"- title={result.title!r} url={result.url} snippet={snippet!r}{details}")
    return "\n".join(lines) or "- none"


def _people_prompt_lines(context: PlannerContext) -> str:
    lines: list[str] = []
    for person in context.people:
        allergies = ", ".join(person.allergies) or "none"
        suffix = " (hard-block)" if person.block_household_plan else " (non-blocking alert only)"
        allergy_text = f"allergies: {allergies}{suffix}" if person.allergies else "allergies: none"
        likes = ", ".join(person.likes) or "none"
        dislikes = ", ".join(person.dislikes) or "none"
        lines.append(
            f"- {person.person_name} ({person.role}): {allergy_text}; likes: {likes}; "
            f"dislikes: {dislikes}"
        )
    return "\n".join(lines) or "- none"


PEOPLE_PROMPT_INSTRUCTION = (
    "Never choose meals overlapping allergies marked hard-block. Avoid non-blocking "
    "individual allergens when a practical alternative exists."
)

DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]


def _appliance_prompt_lines(context: PlannerContext) -> str:
    owned = [item.replace("_", " ") for item in context.appliances]
    return ", ".join(owned) or "none listed"


def _day_budget_prompt_lines(context: PlannerContext, planned_days: list[int]) -> str:
    lines: list[str] = []
    owned = {normalize_cooking_method(item) for item in context.appliances}
    for day in planned_days:
        schedule = _schedule_for_day(context, day)
        preferred = [
            normalized
            for item in schedule.preferred_appliances
            if (normalized := normalize_cooking_method(item)) in owned
        ]
        appliances = ",".join(preferred) or "none"
        max_minutes = str(schedule.max_active_minutes) if schedule.max_active_minutes else "none"
        label = f", label={schedule.schedule_label!r}" if schedule.schedule_label else ""
        lines.append(
            f"- {day}={DAY_NAMES[day]}: max_active_minutes={max_minutes}, "
            f"preferred_appliances={appliances}, "
            f"allow_pre_prep={'yes' if schedule.allow_pre_prep else 'no'}{label}"
        )
    return "\n".join(lines) or "- none"


def _household_profile_prompt_block(
    context: PlannerContext, health_focus: HealthFocus | None = None
) -> str:
    payload: dict[str, object] = {
        "preferred_cuisines": (
            context.profile.deterministic.preferred_cuisines if context.profile else []
        ),
        "health_focus": health_focus or context.household.health_focus,
        "nutrition_goals": context.household.nutrition_goals,
        "complete_meals_with_sides": context.household.complete_meals_with_sides,
        "pantry_on_hand": (
            context.profile.deterministic.pantry_on_hand[:25] if context.profile else []
        ),
    }
    if context.profile is not None:
        brief = context.profile.llm_brief
        payload["llm_brief"] = {
            "cooking_persona": brief.cooking_persona,
            "weeknight_strategy": brief.weeknight_strategy,
            "flavor_directions": brief.flavor_directions,
            "kid_friendly_strategy": brief.kid_friendly_strategy,
            "protein_rotation_hints": brief.protein_rotation_hints,
        }
    return "\n[HOUSEHOLD PROFILE CONTRACT]\n" + json.dumps(payload, separators=(",", ":"))


def _weekly_prompt(
    context: PlannerContext,
    discovery: DiscoveryContext,
    *,
    planned_days: list[int],
    desired_new: int,
    notes: str | None,
    current_meals: list[AvoidEntry] | None = None,
    ratio: float | None = None,
    health_focus: HealthFocus | None = None,
) -> str:
    target_days = ", ".join(f"{day}={DAY_NAMES[day]}" for day in planned_days)
    favorites_target = len(planned_days) - desired_new
    if ratio is not None and ratio <= 0 and desired_new == 0:
        mix_contract = (
            f"Use exactly 0 new meals. All {len(planned_days)} slots must set existing_meal_id "
            "copied exactly from ELIGIBLE FAMILY FAVORITES; every new_meal value must be null."
        )
    elif ratio is not None and ratio <= 0:
        mix_contract = (
            f"Use exactly {favorites_target} favorites and exactly {desired_new} new meals. "
            "The new meals are only the minimum needed because too few safe favorites are "
            "available for this week."
        )
    elif ratio is not None and ratio >= 0.99:
        mix_contract = (
            f"Use exactly {desired_new} new meals and 0 favorites. Every slot must use a "
            "non-null new_meal; every existing_meal_id must be null. The favorites list is "
            "taste context only, not a choice list."
        )
    else:
        mix_contract = (
            f"Use exactly {desired_new} new meals and exactly {favorites_target} favorites. "
            "Count slots before returning; do not treat this ratio as approximate."
        )
    favorites_heading = "[ELIGIBLE FAMILY FAVORITES]"
    favorites_lines = _meal_prompt_lines(context)
    if ratio is not None and ratio >= 0.99:
        favorites_heading = "[FAVORITES TASTE SUMMARY — DO NOT SELECT]"
        favorites_lines = _favorite_taste_reference_lines(context)
    current_section = ""
    if current_meals:
        recent = [_planned_meal(entry) for entry in current_meals]
        titles = [
            f"id={meal.meal_id} title={meal.title!r}"
            if meal.meal_id in context.eligible_by_id or desired_new == 0
            else _clip_prompt_text(meal.title, 80)
            for meal in recent[:30]
        ]
        flavors = sorted({name.replace("_", " ") for meal in recent for name in meal.flavors})
        current_section = (
            "\n[RECENTLY PLANNED OR SHOWN — CHOOSE FRESH ALTERNATIVES]\n"
            + "; ".join(titles)
            + "\nWhenever alternatives exist, choose different favorites and fresh deal-inspired "
            "ideas instead of the meals listed here."
            "\nRECENT FLAVOR PROFILES / SAUCES TO AVOID (do NOT reuse these glazes, sauces, "
            "or templates even on a different protein): " + (", ".join(flavors) or "none")
        )
    return (
        "[HARD ALLERGY EXCLUSIONS]\n"
        + (", ".join(context.allergies) or "none")
        + "\n[OPTIONAL DISLIKES]\n"
        + (", ".join(context.dislikes) or "none")
        + "\n[HOUSEHOLD PEOPLE & INDIVIDUAL NEEDS]\n"
        + _people_prompt_lines(context)
        + "\n"
        + PEOPLE_PROMPT_INSTRUCTION
        + "\n[KITCHEN APPLIANCES OWNED]\n"
        + _appliance_prompt_lines(context)
        + "\nOnly pick or propose recipes that can be cooked with the owned appliances above; "
        + "avoid requiring unowned specialized appliances."
        + "\n[DAY-OF-WEEK TIME BUDGETS & RHYTHM]\n"
        + _day_budget_prompt_lines(context, planned_days)
        + _household_profile_prompt_block(context, health_focus)
        + "\n[FEATURED & WEEKLY DEALS]\n"
        + _deal_prompt_lines(context)
        + f"\n{favorites_heading}\n"
        + favorites_lines
        + current_section
        + "\n[WEB-DISCOVERED RECIPE CANDIDATES]\n"
        + _discovery_prompt_lines(discovery, _avoidance(context.avoid_entries, context))
        + "\n[TARGET DAYS & MIX]\n"
        + f"Plan exactly these days: {target_days}. {mix_contract} "
        + "Taste profile: "
        + _taste_profile(
            context.eligible_favorites, enable_kid_forks=context.household.enable_kid_forks
        )
        + "\n[WEEK NOTES]\n"
        + (notes or "none")
        + f"\nReturn exactly {len(planned_days)} slots, one for EVERY requested weekday "
        + f"({target_days}). Never recycle a recent glaze, sauce, or seasoning template on "
        "a different protein. Use distinct formats, at most one pasta/noodle dinner, "
        "and different sauces throughout. Keep briefs short and reasoning_badge under 5 words."
    )


ANTI_CLICHE_RULE = (
    "Never start two dinner titles in the same week with the same opening word; avoid filler "
    "adjectives like Classic, Easy, Quick, Simple, Homemade; vary formats across the week—"
    "skillet, bowl/stir-fry, roasted/sheet-pan, soup/stew, pasta/noodle, tacos/wraps."
)

PLANNER_SYSTEM_PROMPT = (
    "You are SupperGrid's fast weekly dinner lineup planner. Return only schema-valid JSON. "
    "Never include allergens from HARD ALLERGY EXCLUSIONS. Avoid consecutive identical main "
    "proteins. Every slot must be a substantial, real dinner entree—never an appetizer, snack, "
    "finger-food bite, dip, dessert, or standalone side dish. Every slot must include either "
    "a non-null existing_meal_id copied exactly "
    "from ELIGIBLE FAMILY FAVORITES or a non-null new_meal object. Choose meals; do not "
    "write full ingredient lists, recipe instructions, tags, or allergen flags; "
    "enrichment fills recipe details asynchronously. "
    "For each new_meal, write one "
    "concise practical brief_description under 120 characters. When creating a new_meal, "
    "strongly prefer a real recipe from WEB-DISCOVERED RECIPE CANDIDATES and preserve "
    "its exact source_url. Set new_meal.source_url only to an exact candidate URL, "
    "otherwise null. Keep reasoning_badge crisp under 80 characters. Use no more than "
    "three matched_deal_ids per slot, only from the supplied weekly deals. Return compact JSON "
    "without indentation. " + PRE_PREP_PROMPT_RULE + " In this planner JSON "
    "schema, custom_pre_prep_notes is the field that stores pre_prep_notes."
)


def _planner_system_prompt(context: PlannerContext, health_focus: HealthFocus | None = None) -> str:
    parts = [PLANNER_SYSTEM_PROMPT, ANTI_CLICHE_RULE]
    effective_health_focus = health_focus or context.household.health_focus
    if effective_health_focus == "healthy":
        parts.append(
            "Prioritize nutritious, whole-food dinners with lean proteins, plenty of "
            "vegetables, and whole grains; avoid breaded/fried novelty snacks, heavy "
            "cream-laden dishes, and ultra-processed convenience entrees."
        )
    elif effective_health_focus == "balanced":
        parts.append(
            "Focus on well-rounded everyday family dinners featuring real proteins and "
            "vegetables; avoid novelty snack foods or appetizer-style heat-ups."
        )
    else:
        parts.append(
            "Comfort classics and family favorites are welcome, but every slot must still "
            "be a real dinner entree."
        )
    nonblocking_example = next(
        (
            (person.person_name, person.allergies[0])
            for person in context.people
            if person.allergies and not person.block_household_plan
        ),
        None,
    )
    if nonblocking_example is not None:
        person_name, allergen = nonblocking_example
        parts.append(
            "Whenever a chosen meal contains an allergen matching a non-blocking household "
            f"member allergy (e.g., `{person_name}: {allergen}`), set `custom_kid_notes` "
            "to a short practical swap naming that person (e.g., 'Make a milk-free portion "
            f"for {person_name} by skipping cheddar and using olive oil.')."
        )
    if context.household.enable_kid_forks:
        parts.append(
            "For each dinner where kids might prefer a simpler plate (sauces, spice, "
            "glazes, or mixed dishes), write a short, meal-specific `custom_kid_notes` tip "
            "tailored to that exact dish; NEVER repeat the same generic sentence across "
            "multiple nights."
        )
    else:
        parts.append("Leave `custom_kid_notes` null unless a non-blocking allergy swap is needed.")
    return " ".join(parts)


async def _complete_weekly_draft(
    llm: LLMProvider,
    context: PlannerContext,
    discovery: DiscoveryContext,
    *,
    planned_days: list[int],
    desired_new: int,
    notes: str | None,
    current_meals: list[AvoidEntry] | None = None,
    ratio: float | None = None,
    health_focus: HealthFocus | None = None,
) -> SlimPlannedWeekDraft:
    prompt = _weekly_prompt(
        context,
        discovery,
        planned_days=planned_days,
        desired_new=desired_new,
        notes=notes,
        current_meals=current_meals,
        ratio=ratio,
        health_focus=health_focus,
    )

    async def request(instructions: str) -> SlimPlannedWeekDraft:
        return await llm.complete_json(
            system_prompt=_planner_system_prompt(context, health_focus),
            user_prompt=instructions,
            response_model=SlimPlannedWeekDraft,
            max_tokens=WEEKLY_LINEUP_MAX_TOKENS,
            repair=False,
            temperature=0.85,
            presence_penalty=0.35,
            top_p=0.92,
        )

    try:
        draft = await request(prompt)
        missing = set(planned_days) - {slot.day_of_week for slot in draft.slots}
        if not missing:
            return draft
        names = ", ".join(DAY_NAMES[day] for day in sorted(missing))
        try:
            retry = await request(
                f"{prompt}\nMissing weekdays: {names}. Redo ALL {len(planned_days)} slots."
            )
        except Exception:
            logger.warning("Incomplete draft retry failed, repairing the first draft")
            return draft
        # Keep first-pass days if the retry omitted a different weekday.
        return SlimPlannedWeekDraft(
            slots=list({slot.day_of_week: slot for slot in [*draft.slots, *retry.slots]}.values())
        )
    except Exception as exc:
        logger.warning("Weekly meal plan LLM synthesis failed: %s", exc)
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "The meal planning model could not produce a valid plan. "
            "Your existing plan was not changed; try again.",
        ) from None


def _valid_deal_ids(
    raw_ids: Sequence[uuid.UUID | str], context: PlannerContext, *, day_of_week: int | None = None
) -> list[str]:
    if day_of_week is None:
        valid = {str(deal_id) for deal_id in context.deal_ids}
    else:
        slot_date = context.week_start_date + timedelta(days=day_of_week)
        valid = {
            str(deal.id)
            for deal in context.deals
            if deal.valid_through is None or deal.valid_through >= slot_date
        }
    return [str(deal_id) for deal_id in dict.fromkeys(raw_ids) if str(deal_id) in valid]


def _canonical_url_key(value: str | None) -> str:
    raw = (value or "").strip()
    if not raw:
        return ""
    try:
        parsed = urlparse(raw)
    except ValueError:
        return raw
    if not parsed.scheme or not parsed.netloc:
        return raw
    path = parsed.path.rstrip("/") or "/"
    return urlunparse(
        (parsed.scheme.lower(), parsed.netloc.lower(), path, parsed.params, parsed.query, "")
    )


def _selectable_favorite_count(meals: Sequence[Meal]) -> int:
    used_titles: set[str] = set()
    used_urls: set[str] = set()
    noodle_keys: list[tuple[str, str]] = []
    for meal in meals:
        title_key = canonicalize(meal.title)
        url_key = _canonical_url_key(meal.source_url)
        if _meal_similarity_signature(meal.title, meal.tags).archetype == "pasta_noodles":
            noodle_keys.append((title_key, url_key))
            continue
        if title_key in used_titles or (url_key and url_key in used_urls):
            continue
        used_titles.add(title_key)
        if url_key:
            used_urls.add(url_key)
    # Reserve the single noodle slot for an identity unavailable as a non-noodle.
    has_noodles = any(
        title not in used_titles and url not in used_urls for title, url in noodle_keys
    )
    return len(used_titles) + int(has_noodles)


def _sanitize_new_meal(
    new_meal: SlimProposedNewMeal,
    context: PlannerContext,
    discovery: DiscoveryContext,
    warnings: list[str],
) -> SlimProposedNewMeal | None:
    if new_meal.source_url and len(new_meal.source_url) > MEAL_SOURCE_URL_MAX_LENGTH:
        return None
    favorite_title_keys = {canonicalize(meal.title) for meal in context.eligible_favorites}
    favorite_url_keys = {
        _canonical_url_key(meal.source_url)
        for meal in context.eligible_favorites
        if meal.source_url
    }
    if canonicalize(new_meal.title) in favorite_title_keys or (
        new_meal.source_url and _canonical_url_key(new_meal.source_url) in favorite_url_keys
    ):
        logger.info("Rejected a proposed new meal that copies a saved favorite")
        return None
    scraped = discovery.scraped.get(new_meal.source_url or "")
    if _is_non_dinner_candidate(new_meal.title, new_meal.source_url or "", scraped):
        logger.info("Rejected non-dinner proposed new meal: %s", new_meal.title)
        return None
    assessment = _assess_discovered_meal_safety(
        context,
        title=new_meal.title,
        brief_description=new_meal.brief_description,
        scraped=scraped,
        allergen_flags=[],
    )
    if assessment.status == "blocked_allergen":
        hit = assessment.hits[0]
        warnings.append(
            f"Skipped AI suggestion '{new_meal.title}' because it conflicts with "
            f"household allergies ({hit.allergen}: {hit.ingredient})"
        )
        return None
    if new_meal.source_url and new_meal.source_url not in discovery.allowed_urls:
        new_meal.source_url = None
    return new_meal


def _web_meals(
    context: PlannerContext,
    discovery: DiscoveryContext,
    warnings: list[str],
    *,
    scraped_only: bool = False,
) -> Iterator[SlimProposedNewMeal]:
    """Prefer scraped recipes, then allow trusted search results for weekly repair."""
    results = {row.url: row for row in discovery.results}
    urls = list(discovery.scraped)
    if not scraped_only:
        urls.extend(url for url in results if url not in discovery.scraped)
    for url in urls:
        scraped = discovery.scraped.get(url)
        row = results.get(url)
        title = (scraped.title if scraped else None) or (row.title if row else "")
        if not title.strip():
            continue
        brief = (row.snippet if row else "") or ""
        if scraped:
            if scraped_only and not (scraped.raw_ingredients or scraped.instructions):
                continue
            if not brief.strip():
                brief = " ".join((scraped.instructions or "").split())[:180]
            if not brief:
                brief = "Scraped family recipe using " + ", ".join(scraped.raw_ingredients[:3])
        try:
            candidate = SlimProposedNewMeal(
                title=title.strip()[:200],
                brief_description=(brief or title)[:500],
                source_url=url,
                prep_minutes=scraped.prep_minutes if scraped else None,
                cook_minutes=scraped.cook_minutes if scraped else None,
            )
        except ValueError:
            continue
        sanitized = _sanitize_new_meal(candidate, context, discovery, warnings)
        if sanitized is not None:
            if row and not scraped_only:
                sanitized.source_url = url
            yield sanitized


def _normalized_note(value: str | None) -> str:
    return " ".join((value or "").lower().split())


def _choice_assessment(
    context: PlannerContext,
    discovery: DiscoveryContext,
    *,
    meal_id: uuid.UUID | None,
    new_meal: SlimProposedNewMeal | None,
) -> AllergenAssessment | None:
    if meal_id is not None:
        meal = context.eligible_by_id.get(meal_id)
        if meal is None:
            return None
        return assess_meal_safety(
            title=meal.title,
            ingredients=context.ingredient_names.get(meal.id, []),
            components=context.component_names.get(meal.id, []),
            llm_allergen_flags=[str(item) for item in meal.allergen_flags or []],
            household_allergies=context.allergies,
            people=context.people,
        )
    if new_meal is None:
        return None
    scraped = discovery.scraped.get(new_meal.source_url or "")
    ingredients = [new_meal.brief_description]
    if scraped is not None:
        ingredients.extend(scraped.raw_ingredients)
    return assess_meal_safety(
        title=new_meal.title,
        ingredients=ingredients,
        components=[],
        llm_allergen_flags=[],
        household_allergies=context.allergies,
        people=context.people,
    )


def _natural_join(values: list[str]) -> str:
    if len(values) == 1:
        return values[0]
    if len(values) == 2:
        return " and ".join(values)
    return f"{', '.join(values[:-1])}, and {values[-1]}"


def _with_allergy_swap_fallback(
    assessment: AllergenAssessment | None,
    note: str | None,
    *,
    meal_title: str | None = None,
    meal_description: str | None = None,
) -> str | None:
    if assessment is None:
        return note
    additions: list[str] = []
    current_note = note or ""
    for alert in assessment.person_alerts:
        if alert.status != "allergen_alert":
            continue
        if alert.person_name.lower() in current_note.lower():
            continue
        confirmed_hits = [value for value in alert.hits if value.severity == "confirmed"]
        excluded_texts = {canonicalize(value) for value in (meal_title, meal_description) if value}
        usable_hits = [
            value
            for value in confirmed_hits
            if canonicalize(value.ingredient) not in excluded_texts
        ] or confirmed_hits
        ingredients_by_allergen: dict[str, list[str]] = {}
        for hit in usable_hits:
            ingredients = ingredients_by_allergen.setdefault(hit.allergen, [])
            if canonicalize(hit.ingredient) not in {canonicalize(value) for value in ingredients}:
                ingredients.append(hit.ingredient)
        if not ingredients_by_allergen:
            allergen = alert.matched_allergens[0] if alert.matched_allergens else "allergen"
            ingredients_by_allergen[allergen] = [allergen]
        allergens = list(ingredients_by_allergen)
        all_ingredients: list[str] = []
        for ingredients in ingredients_by_allergen.values():
            for ingredient in ingredients:
                if canonicalize(ingredient) not in {
                    canonicalize(value) for value in all_ingredients
                }:
                    all_ingredients.append(ingredient)
        ingredient_text = _natural_join(all_ingredients)
        if len(allergens) == 1:
            portion_text = f"a {allergens[0]}-free portion"
        else:
            portion_text = f"one portion free of {_natural_join(allergens)}"
        addition = (
            f"Allergy swap for {alert.person_name}: make {portion_text} "
            f"(omit or swap {ingredient_text})."
        )
        additions.append(addition)
        current_note = f"{current_note} {addition}" if current_note else addition
    if not additions:
        return note
    return " ".join([*additions, note] if note else additions)


def _choice_time_and_methods(
    context: PlannerContext,
    discovery: DiscoveryContext,
    *,
    meal_id: uuid.UUID | None,
    new_meal: SlimProposedNewMeal | None,
) -> tuple[int | None, list[str], Meal | None]:
    if meal_id is not None:
        meal = context.eligible_by_id.get(meal_id)
        if meal is None:
            return None, [], None
        tags = meal.tags if isinstance(meal.tags, dict) else {}
        methods = tags.get("cooking_methods", [])
        total = (
            None
            if meal.prep_minutes is None and meal.cook_minutes is None
            else (meal.prep_minutes or 0) + (meal.cook_minutes or 0)
        )
        return total, [str(item) for item in methods] if isinstance(methods, list) else [], meal
    if new_meal is None:
        return None, [], None
    scraped = discovery.scraped.get(new_meal.source_url or "")
    prep = (
        new_meal.prep_minutes
        if new_meal.prep_minutes is not None
        else (scraped.prep_minutes if scraped is not None else None)
    )
    cook = (
        new_meal.cook_minutes
        if new_meal.cook_minutes is not None
        else (scraped.cook_minutes if scraped is not None else None)
    )
    total = None if prep is None and cook is None else (prep or 0) + (cook or 0)
    return total, [], None


def _choice_similarity_signature(
    context: PlannerContext,
    *,
    meal_id: uuid.UUID | None,
    new_meal: SlimProposedNewMeal | None,
) -> MealSimilaritySignature | None:
    if meal_id is not None:
        meal = context.eligible_by_id.get(meal_id)
        if meal is None:
            return None
        return _meal_similarity_signature(
            meal.title, meal.tags if isinstance(meal.tags, dict) else {}
        )
    if new_meal is not None:
        return _meal_similarity_signature(new_meal.title, description=new_meal.brief_description)
    return None


def _choice_planning_details(
    context: PlannerContext,
    discovery: DiscoveryContext,
    choice: ResolvedChoice,
) -> tuple[str | None, dict[str, Any], int | None, int | None]:
    if choice.meal_id is not None:
        meal = context.eligible_by_id.get(choice.meal_id)
        if meal is None:
            return None, {}, None, None
        return (
            meal.title,
            meal.tags if isinstance(meal.tags, dict) else {},
            meal.prep_minutes,
            meal.cook_minutes,
        )
    if choice.new_meal is not None:
        scraped = discovery.scraped.get(choice.new_meal.source_url or "")
        prep = (
            choice.new_meal.prep_minutes
            if choice.new_meal.prep_minutes is not None
            else (scraped.prep_minutes if scraped is not None else None)
        )
        cook = (
            choice.new_meal.cook_minutes
            if choice.new_meal.cook_minutes is not None
            else (scraped.cook_minutes if scraped is not None else None)
        )
        return choice.new_meal.title, {}, prep, cook
    return None, {}, None, None


def _choice_active_minutes(
    context: PlannerContext,
    discovery: DiscoveryContext,
    choice: ResolvedChoice,
) -> int | None:
    _title, tags, prep, cook = _choice_planning_details(context, discovery, choice)
    return meal_active_minutes(tags, prep, cook)


def _decluster_consecutive_proteins(
    context: PlannerContext,
    discovery: DiscoveryContext,
    choices: dict[int, ResolvedChoice],
    planned_days: list[int],
    pinned_days: set[int] | None = None,
) -> None:
    ordered_days = sorted(planned_days)
    pinned = pinned_days or set()

    def signature(day: int) -> MealSimilaritySignature | None:
        choice = choices.get(day)
        if choice is None:
            return None
        return _choice_similarity_signature(
            context, meal_id=choice.meal_id, new_meal=choice.new_meal
        )

    def clash_score() -> int:
        score = 0
        for index in range(len(ordered_days) - 1):
            left = signature(ordered_days[index])
            right = signature(ordered_days[index + 1])
            if left is None or right is None:
                continue
            if (left.protein is not None and left.protein == right.protein) or (
                left.archetype is not None and left.archetype == right.archetype
            ):
                score += 1
        return score

    def fits_source_budget(day: int) -> bool:
        choice = choices.get(day)
        if choice is None:
            return True
        active = _choice_active_minutes(context, discovery, choice)
        budget = _schedule_for_day(context, day).max_active_minutes
        return active is None or budget is None or active <= budget

    def swap_preserves_budgets(day_a: int, day_b: int) -> bool:
        choice_a = choices.get(day_a)
        choice_b = choices.get(day_b)
        if choice_a is None or choice_b is None:
            return False
        for choice, source_day, destination_day in (
            (choice_a, day_a, day_b),
            (choice_b, day_b, day_a),
        ):
            active = _choice_active_minutes(context, discovery, choice)
            destination_budget = _schedule_for_day(context, destination_day).max_active_minutes
            if (
                active is not None
                and destination_budget is not None
                and active > destination_budget
                and fits_source_budget(source_day)
            ):
                return False
        return True

    for _pass in range(len(ordered_days)):
        current_score = clash_score()
        if current_score == 0:
            return
        best_swap: tuple[int, int] | None = None
        best_score = current_score
        for left_index, day_a in enumerate(ordered_days):
            for day_b in ordered_days[left_index + 1 :]:
                if day_a in pinned or day_b in pinned:
                    continue
                if not swap_preserves_budgets(day_a, day_b):
                    continue
                choices[day_a], choices[day_b] = choices[day_b], choices[day_a]
                score = clash_score()
                choices[day_a], choices[day_b] = choices[day_b], choices[day_a]
                if score < best_score:
                    best_score = score
                    best_swap = (day_a, day_b)
        if best_swap is None:
            return
        day_a, day_b = best_swap
        choices[day_a], choices[day_b] = choices[day_b], choices[day_a]


def _append_weekly_choice_warnings(
    context: PlannerContext,
    discovery: DiscoveryContext,
    choices: dict[int, ResolvedChoice],
    planned_days: list[int],
    warnings: list[str],
) -> None:
    for day in planned_days:
        choice = choices.get(day)
        if choice is None:
            continue
        selected_title, selected_tags, selected_prep, selected_cook = _choice_planning_details(
            context, discovery, choice
        )
        if selected_title is None:
            continue
        schedule = _schedule_for_day(context, day)
        missing = meal_requires_unowned_appliance(selected_tags, context.appliances)
        if missing:
            appliances = ", ".join(item.replace("_", " ") for item in missing)
            warnings.append(
                f"{DAY_NAMES[day]} dinner '{selected_title}' requires unowned "
                f"specialized appliance: {appliances}."
            )
        active_minutes = meal_active_minutes(selected_tags, selected_prep, selected_cook)
        if (
            schedule.max_active_minutes is not None
            and active_minutes is not None
            and active_minutes > schedule.max_active_minutes
        ):
            warnings.append(
                f"{DAY_NAMES[day]} dinner '{selected_title}' needs about "
                f"{active_minutes} active minutes, over the "
                f"{schedule.max_active_minutes}-minute budget."
            )


def _postprocess_weekly_choice_notes(
    context: PlannerContext,
    discovery: DiscoveryContext,
    choices: dict[int, ResolvedChoice],
    planned_days: list[int],
) -> None:
    seen_notes: set[str] = set()
    for day in planned_days:
        choice = choices.get(day)
        if choice is None:
            continue
        assessment = _choice_assessment(
            context,
            discovery,
            meal_id=choice.meal_id,
            new_meal=choice.new_meal,
        )
        meal = context.eligible_by_id.get(choice.meal_id) if choice.meal_id is not None else None
        meal_title = (
            meal.title if meal is not None else choice.new_meal.title if choice.new_meal else None
        )
        choice.custom_kid_notes = _with_allergy_swap_fallback(
            assessment,
            choice.custom_kid_notes,
            meal_title=meal_title,
            meal_description=(
                choice.new_meal.brief_description if choice.new_meal is not None else None
            ),
        )
        note_key = _normalized_note(choice.custom_kid_notes)
        if note_key:
            has_required_person_note = bool(
                assessment is not None
                and any(alert.person_name.lower() in note_key for alert in assessment.person_alerts)
            )
            if note_key in seen_notes and not has_required_person_note:
                replacement: str | None = None
                if choice.meal_id is not None:
                    meal = context.eligible_by_id.get(choice.meal_id)
                    replacement = meal.kid_variation_notes if meal is not None else None
                replacement_key = _normalized_note(replacement)
                choice.custom_kid_notes = (
                    replacement if replacement_key and replacement_key not in seen_notes else None
                )
                note_key = _normalized_note(choice.custom_kid_notes)
            if note_key:
                seen_notes.add(note_key)
        total_minutes, methods, _meal = _choice_time_and_methods(
            context,
            discovery,
            meal_id=choice.meal_id,
            new_meal=choice.new_meal,
        )
        choice.custom_pre_prep_notes = sanitize_pre_prep_notes(
            choice.custom_pre_prep_notes,
            total_minutes=total_minutes,
            cooking_methods=methods,
        )


@dataclass
class _WeeklyCandidate:
    choice: ResolvedChoice
    title: str
    url: str
    signature: MealSimilaritySignature


def _weekly_candidate(
    context: PlannerContext,
    meal: Meal | SlimProposedNewMeal,
    slot: SlimPlannedSlotDraft | None = None,
    source_url: str | None = None,
) -> _WeeklyCandidate:
    if isinstance(meal, Meal):
        signature = _meal_similarity_signature(meal.title, meal.tags)
        badge = "Reliable family favorite"
    else:
        signature = _meal_similarity_signature(meal.title, description=meal.brief_description)
        badge = "Recipe from the web"
    choice = ResolvedChoice(
        meal_id=meal.id if isinstance(meal, Meal) else None,
        new_meal=None if isinstance(meal, Meal) else meal,
        custom_kid_notes=slot.custom_kid_notes
        if slot and context.household.enable_kid_forks
        else None,
        custom_pre_prep_notes=slot.custom_pre_prep_notes if slot else None,
        reasoning_badge=slot.reasoning_badge if slot else badge,
        matched_deal_ids=[str(value) for value in slot.matched_deal_ids] if slot else [],
    )
    return _WeeklyCandidate(
        choice,
        canonicalize(meal.title),
        _canonical_url_key(source_url or meal.source_url),
        signature,
    )


class _VarietyPenalty(IntEnum):
    FRESH = 0
    SOFT_FLAVOR = 1
    SIMILAR = 2
    FLAVOR_CLONE = 3
    RECENT_IDENTITY = 4


def _variety_penalty(
    candidate: _WeeklyCandidate,
    chosen: Sequence[_WeeklyCandidate],
    avoid: _Avoidance,
) -> _VarietyPenalty | None:
    """Lower is fresher. Never duplicate an identity or stack noodles within a week."""
    meal_id = candidate.choice.meal_id
    signature = candidate.signature
    for other in chosen:
        if (
            candidate.title == other.title
            or (candidate.url and candidate.url == other.url)
            or (meal_id and meal_id == other.choice.meal_id)
            or signature.archetype == other.signature.archetype == "pasta_noodles"
        ):
            return None
    if meal_id in avoid.ids or candidate.title in avoid.titles or candidate.url in avoid.urls:
        return _VarietyPenalty.RECENT_IDENTITY
    if signature.flavors & avoid.hard_flavors or any(
        signature.flavors & other.signature.flavors for other in chosen
    ):
        return _VarietyPenalty.FLAVOR_CLONE
    if _is_too_similar_in_week(signature, [other.signature for other in chosen]):
        return _VarietyPenalty.SIMILAR
    if signature.flavors & avoid.soft_flavors:
        return _VarietyPenalty.SOFT_FLAVOR
    return _VarietyPenalty.FRESH


def _resolve_weekly_choices(
    draft: SlimPlannedWeekDraft,
    context: PlannerContext,
    discovery: DiscoveryContext,
    planned_days: list[int],
    avoid_entries: Sequence[AvoidEntry] | None = None,
    desired_new: int | None = None,
    ratio: float | None = None,
    notes: str | None = None,
    *,
    pending: list[int] | None = None,
    locked: dict[int, _WeeklyCandidate] | None = None,
    replacements: SlimPlannedWeekDraft | None = None,
) -> tuple[dict[int, ResolvedChoice], list[str], int, int]:
    warnings: list[str] = []
    has_hard_allergies = bool(context.allergies) or any(
        person.block_household_plan and person.allergies for person in context.people
    )
    avoid = _avoidance(context.avoid_entries if avoid_entries is None else avoid_entries, context)
    # Search, scraped and draft titles can each omit a different part of the dish.
    source_flavors: dict[str, frozenset[str]] = {}
    for row in discovery.results:
        url = _canonical_url_key(row.url)
        recipe = discovery.scraped.get(row.url)
        flavors = flavor_profile_signature(row.title, row.snippet)
        if recipe:
            flavors |= flavor_profile_signature(recipe.title or "", row.snippet)
            if (
                _canonical_url_key(recipe.url) in avoid.urls
                or canonicalize(recipe.title or "") in avoid.titles
            ):
                avoid.urls.add(url)
        if canonicalize(row.title) in avoid.titles:
            avoid.urls.add(url)
        source_flavors[url] = flavors

    def new_candidate(
        meal: SlimProposedNewMeal,
        slot: SlimPlannedSlotDraft | None = None,
    ) -> _WeeklyCandidate:
        original_url = slot.new_meal.source_url if slot and slot.new_meal else meal.source_url
        key = _canonical_url_key(original_url)
        candidate = _weekly_candidate(
            context, meal, slot, original_url if key in avoid.urls else None
        )
        if key in source_flavors:
            signature = candidate.signature
            candidate.signature = replace(
                signature, flavors=signature.flavors | source_flavors[key]
            )
        return candidate

    strict_all_new = desired_new == len(planned_days) and (ratio is None or ratio >= 0.99)
    favorites = (
        [_weekly_candidate(context, meal) for meal in context.eligible_favorites]
        if not strict_all_new or has_hard_allergies
        else []
    )
    web = (
        [new_candidate(meal) for meal in _web_meals(context, discovery, warnings)]
        if desired_new != 0
        else []
    )
    selected = dict(locked or {})
    proposals: dict[int, SlimPlannedSlotDraft] = {}
    for slot in draft.slots:
        proposals.setdefault(slot.day_of_week, slot)
    revised = {slot.day_of_week: slot for slot in replacements.slots} if replacements else {}

    def options(slot: SlimPlannedSlotDraft | None) -> list[_WeeklyCandidate]:
        if slot is None:
            return []
        result = []
        if not strict_all_new and slot.existing_meal_id:
            favorite = context.eligible_by_id.get(slot.existing_meal_id)
            if favorite:
                result.append(_weekly_candidate(context, favorite, slot))
        if slot.new_meal and desired_new != 0:
            meal = _sanitize_new_meal(slot.new_meal.model_copy(), context, discovery, warnings)
            if meal:
                result.append(new_candidate(meal, slot))
        return result

    def best(
        day: int, candidates: list[_WeeklyCandidate]
    ) -> tuple[_VarietyPenalty, _WeeklyCandidate] | None:
        others = [item for key, item in selected.items() if key != day]
        winner: tuple[_VarietyPenalty, _WeeklyCandidate] | None = None
        for candidate in candidates:
            penalty = _variety_penalty(candidate, others, avoid)
            if penalty is not None and (winner is None or penalty < winner[0]):
                winner = (penalty, candidate)
                if penalty == _VarietyPenalty.FRESH:
                    break
        return winner

    replacement_days = pending if desired_new else None
    for day in planned_days:
        if day in selected:
            continue
        proposal = proposals.get(day)
        proposed = options(revised.get(day)) + options(proposal)
        prefer_new = desired_new == len(planned_days) or (
            bool(desired_new) and proposal is not None and proposal.new_meal is not None
        )
        # Preserve the requested favorite slots (and their deal matches) if the
        # only conflict is a repeated lead word or other soft similarity.
        winner = best(day, proposed + favorites) if not prefer_new else None
        if not winner or winner[0] >= _VarietyPenalty.FLAVOR_CLONE:
            winner = best(day, proposed + web + favorites)
        if not winner and favorites:
            # A proposed noodle dinner may have consumed the only URL or title
            # shared with a non-noodle favorite. Free that slot before skipping.
            for prior_day, prior in selected.items():
                if (
                    prior.choice.meal_id is None
                    or prior.signature.archetype != "pasta_noodles"
                    or (locked and prior_day in locked)
                ):
                    continue
                swap = best(
                    prior_day,
                    [item for item in favorites if item.signature.archetype != "pasta_noodles"],
                )
                # Keep the accepted favorite when the swap itself would need replacement.
                if swap and (replacement_days is None or swap[0] < _VarietyPenalty.FLAVOR_CLONE):
                    selected[prior_day] = swap[1]
                    winner = best(day, proposed + web + favorites)
                    if not winner:
                        selected[prior_day] = prior
                break
        if strict_all_new and has_hard_allergies and proposed and winner and winner[1] in favorites:
            # A distinct, safe new dinner still meets the requested mix after recency relaxation.
            recent = best(day, proposed)
            if recent and recent[0] == _VarietyPenalty.RECENT_IDENTITY:
                winner = recent
        if replacement_days is not None and (
            not winner
            or winner[0] >= _VarietyPenalty.FLAVOR_CLONE
            or (prefer_new and (winner[0] == _VarietyPenalty.SIMILAR or winner[1].choice.meal_id))
        ):
            replacement_days.append(day)
            continue
        if winner:
            if winner[0] >= _VarietyPenalty.FLAVOR_CLONE:
                logger.info(
                    "Relaxed %s after exhausting alternatives for day %s", winner[0].name, day
                )
            selected[day] = winner[1]

    new_count = sum(item.choice.new_meal is not None for item in selected.values())
    if pending and desired_new is not None:
        # Only rebalance slots that cannot meet the mix through pending days.
        desired_new = min(desired_new, max(new_count, desired_new - len(pending)))
    if desired_new is not None and new_count != desired_new:
        # Try every destination before relaxing similarity. Never trade a filled night
        # for an exact repeat or recent flavor clone just to meet a ratio.
        adding_new = new_count < desired_new
        pool = web if adding_new else favorites
        days = list(reversed(planned_days)) if adding_new else planned_days
        for limit in (_VarietyPenalty.FRESH, _VarietyPenalty.SOFT_FLAVOR, _VarietyPenalty.SIMILAR):
            for day in days:
                if new_count == desired_new:
                    break
                if day not in selected or (locked and day in locked):
                    continue
                if (selected[day].choice.new_meal is not None) == adding_new:
                    continue
                swap = best(day, pool)
                if swap and swap[0] <= limit:
                    selected[day] = swap[1]
                    new_count += 1 if adding_new else -1

    if pending:
        if locked is not None:
            locked.update(selected)
        return {}, warnings, 0, 0

    favorites_count = len(selected) - new_count
    choices = {day: item.choice for day, item in selected.items()}
    for day in planned_days:
        if day not in choices:
            choices[day] = ResolvedChoice(None, None, None, None, None, [], slot_type="skip")
            warnings.append(
                "Not enough safe meals were available to fill every dinner night"
                if has_hard_allergies
                else "Could not find enough distinct meals to fill every dinner night."
            )
    if strict_all_new and not has_hard_allergies and new_count < len(planned_days):
        warnings.append(
            "Not enough safe new meals were available to reach the requested new-meal "
            "ratio; unfilled nights were left empty rather than using favorites."
        )

    _decluster_consecutive_proteins(
        context,
        discovery,
        choices,
        planned_days,
        pinned_days=_pinned_days_from_notes(notes) | set(locked or {}),
    )
    for day in planned_days:
        resolved_choice = choices.get(day)
        if resolved_choice is not None:
            resolved_choice.matched_deal_ids = _valid_deal_ids(
                resolved_choice.matched_deal_ids, context, day_of_week=day
            )
    _append_weekly_choice_warnings(context, discovery, choices, planned_days, warnings)
    _postprocess_weekly_choice_notes(context, discovery, choices, planned_days)
    warnings = list(dict.fromkeys(warnings))
    return choices, warnings, favorites_count, new_count


async def _resolve_with_replacements(
    draft: SlimPlannedWeekDraft,
    llm: LLMProvider,
    context: PlannerContext,
    discovery: DiscoveryContext,
    planned_days: list[int],
    desired_new: int,
    ratio: float,
    notes: str | None,
    health_focus: HealthFocus | None,
) -> tuple[dict[int, ResolvedChoice], list[str], int, int]:
    pending: list[int] = []
    locked: dict[int, _WeeklyCandidate] = {}
    result = _resolve_weekly_choices(
        draft,
        context,
        discovery,
        planned_days,
        desired_new=desired_new,
        ratio=ratio,
        notes=notes,
        pending=pending,
        locked=locked,
    )
    if not pending:
        return result
    locked_lines = []
    for day, candidate in locked.items():
        sig = candidate.signature
        locked_lines.append(
            f"{DAY_NAMES[day]}: {candidate.title} ({sig.protein}, {sig.archetype}, "
            f"{', '.join(sorted(sig.flavors))})"
        )
    forbidden = []
    for slot in draft.slots:
        if slot.day_of_week in pending and slot.new_meal:
            meal = slot.new_meal
            flavors = flavor_profile_signature(meal.title, meal.brief_description)
            forbidden.append(meal.title)
            forbidden.extend(name.replace("_", " ") for name in sorted(flavors))
    remaining_new = desired_new - sum(c.choice.new_meal is not None for c in locked.values())
    prompt = _weekly_prompt(
        context,
        DiscoveryContext([], {}, set()),
        planned_days=pending,
        desired_new=max(0, min(len(pending), remaining_new)),
        notes=notes,
        current_meals=list(context.avoid_entries),
        ratio=ratio,
        health_focus=health_focus,
    )
    prompt += (
        "\n[LOCKED DINNERS — avoid these titles, proteins, formats and flavors]\n"
        + "\n".join(locked_lines)
        + "\nDo NOT suggest these rejected dishes or their sauces: "
        + (", ".join(forbidden) or "none")
        + "\nReturn fresh replacements ONLY for "
        + ", ".join(f"{day}={DAY_NAMES[day]}" for day in pending)
        + ". Use short briefs and null source_url."
    )
    try:
        replacements = await llm.complete_json(
            system_prompt=_planner_system_prompt(context, health_focus),
            user_prompt=prompt,
            response_model=SlimPlannedWeekDraft,
            max_tokens=700,
            repair=False,
            temperature=0.85,
            presence_penalty=0.35,
            top_p=0.92,
        )
    except Exception as exc:
        logger.warning("Targeted replacement failed; using validated alternatives: %s", exc)
        replacements = None
    choices, warnings, favorites, new = _resolve_weekly_choices(
        draft,
        context,
        discovery,
        planned_days,
        desired_new=desired_new,
        ratio=ratio,
        notes=notes,
        locked=locked,
        replacements=replacements,
    )
    return choices, list(dict.fromkeys(result[1] + warnings)), favorites, new


def _candidate_enrichment_input(
    proposed: SlimProposedNewMeal, scraped: ScrapedRecipe | None
) -> str:
    lines = [
        "AI-planned meal brief:",
        f"Title: {proposed.title}",
        f"Description: {proposed.brief_description}",
    ]
    if proposed.source_url:
        lines.append(f"Source URL: {proposed.source_url}")
    if scraped is not None:
        if scraped.raw_ingredients:
            lines.append("Scraped ingredients:")
            lines.extend(f"- {item}" for item in scraped.raw_ingredients[:50])
        if scraped.instructions:
            lines.append("Scraped instructions:")
            lines.append(" ".join(scraped.instructions.split())[:5000])
    return "\n".join(lines)[:10000]


async def _persist_candidate_meal(
    db: AsyncSession,
    ctx: AuthContext,
    proposed: SlimProposedNewMeal,
    discovery: DiscoveryContext,
) -> Meal:
    scraped = discovery.scraped.get(proposed.source_url or "")
    safety_ingredients = [proposed.brief_description]
    if scraped is not None:
        safety_ingredients.extend(scraped.raw_ingredients)
    meal = Meal(
        household_id=ctx.household_id,
        title=proposed.title.strip()[:200],
        source_type="ai_discovered",
        source_url=proposed.source_url,
        raw_input=_candidate_enrichment_input(proposed, scraped),
        prep_minutes=proposed.prep_minutes,
        cook_minutes=proposed.cook_minutes,
        pre_prep_notes=None,
        kid_variation_notes=None,
        tags=(
            {"summary": summary}
            if (summary := valid_recipe_summary_text(proposed.brief_description))
            else {}
        ),
        allergen_flags=[],
        status="candidate",
        enrichment_status="pending",
        enrichment_skip_url_fetch=bool(
            scraped is not None and (scraped.raw_ingredients or scraped.instructions)
        ),
    )
    db.add(meal)
    await db.flush()
    apply_safety_metadata(meal, safety_ingredients, [])
    return meal


async def get_existing_plan(
    db: AsyncSession, ctx: AuthContext, week_start_date: date, *, for_update: bool = False
) -> MealPlan | None:
    stmt = select(MealPlan).where(
        MealPlan.household_id == ctx.household_id,
        MealPlan.week_start_date == week_start_date,
    )
    if for_update:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    return await db.scalar(stmt)


async def _planned_meal_entries(
    db: AsyncSession, ctx: AuthContext, plan_id: uuid.UUID, *, soft: bool = False
) -> list[AvoidEntry]:
    rows = (
        await db.execute(
            select(MealPlanSlot.meal_id, Meal.title, Meal.source_url, Meal.tags)
            .join(Meal, Meal.id == MealPlanSlot.meal_id)
            .where(
                MealPlanSlot.household_id == ctx.household_id,
                MealPlanSlot.meal_plan_id == plan_id,
                MealPlanSlot.slot_type == "planned_meal",
                Meal.household_id == ctx.household_id,
            )
        )
    ).all()
    return [
        PlannedMeal(
            meal_id, title, source_url, _meal_similarity_signature(title, tags).flavors, soft
        )
        for meal_id, title, source_url, tags in rows
        if meal_id is not None
    ]


async def _recent_plan_avoid_entries(
    db: AsyncSession,
    ctx: AuthContext,
    week_start_date: date,
) -> list[AvoidEntry]:
    recent_plans = list(
        (
            await db.scalars(
                select(MealPlan)
                .where(
                    MealPlan.household_id == ctx.household_id,
                    MealPlan.week_start_date != week_start_date,
                )
                .order_by(
                    func.abs(MealPlan.week_start_date - week_start_date),
                    MealPlan.week_start_date.desc(),
                )
                .limit(6)
            )
        ).all()
    )
    entries: list[AvoidEntry] = []
    for index, plan in enumerate(recent_plans):
        entries.extend(await _planned_meal_entries(db, ctx, plan.id, soft=index >= 3))
    return entries


def _merge_avoid_entries(*groups: Sequence[AvoidEntry], limit: int = 45) -> list[AvoidEntry]:
    merged: list[AvoidEntry] = []
    seen_entries: set[tuple[uuid.UUID | None, str]] = set()
    seen_identities: set[tuple[str, str]] = set()
    for group in groups:
        for entry in group:
            meal = _planned_meal(entry)
            title_key = canonicalize(meal.title)
            entry_key = (meal.meal_id, title_key)
            identity_key = (title_key, _canonical_url_key(meal.source_url))
            if entry_key in seen_entries or identity_key in seen_identities:
                continue
            seen_entries.add(entry_key)
            seen_identities.add(identity_key)
            merged.append(entry)
            if len(merged) >= limit:
                return merged
    return merged


async def _generate_plan_impl(
    db: AsyncSession,
    ctx: AuthContext,
    llm: LLMProvider,
    search_provider: SearchProvider,
    recipe_fetcher: RecipeFetcher,
    data: MealPlanGenerateRequest,
) -> tuple[MealPlan, list[tuple[uuid.UUID, bool, str | None]]]:
    total_started = time.perf_counter()
    household = await db.scalar(select(Household).where(Household.id == ctx.household_id))
    if household is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Household not found")
    week = resolve_week_start(household, data.week_start_date)
    existing = await get_existing_plan(db, ctx, week)
    if existing is not None and existing.status == "locked" and not data.replace_locked:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This week is locked. Pass replace_locked=true to regenerate.",
        )
    if (
        existing is not None
        and existing.status == "completed"
        and ("replace_locked" not in data.model_fields_set or not data.replace_locked)
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Completed plans are protected. Explicitly pass replace_locked=true to regenerate.",
        )

    stage1_started = time.perf_counter()
    current_entries = (
        await _planned_meal_entries(db, ctx, existing.id)
        if existing is not None and data.avoid_current_plan
        else []
    )
    recent_entries = (
        await _recent_plan_avoid_entries(db, ctx, week) if data.avoid_current_plan else []
    )
    ring_entries = _regeneration_ring_entries(ctx.household_id) if data.avoid_current_plan else []
    avoid_entries = _merge_avoid_entries(current_entries, ring_entries, recent_entries)
    current_meal_ids = {
        prior_id for entry in avoid_entries if (prior_id := _planned_meal(entry).meal_id)
    }
    previous_summary = existing.generation_summary if existing is not None else {}
    previous_deal_ids = {
        str(deal_id)
        for deal_id in (
            previous_summary.get("sampled_deal_ids", [])
            if isinstance(previous_summary, dict)
            else []
        )
    }
    planner_rng = random.SystemRandom()
    context = await load_planner_context(
        db,
        ctx,
        week_start_date=week,
        use_deals=data.use_deals,
        rng=planner_rng,
        current_meal_ids=current_meal_ids,
        previous_deal_ids=previous_deal_ids,
    )
    context.avoid_entries = avoid_entries
    context.regenerating = existing is not None
    stage1_ms = round((time.perf_counter() - stage1_started) * 1000)
    slot_types = allocate_slot_types(
        data, household.default_dinners_per_week, context.day_schedules
    )
    planned_days = sorted(
        day for day, slot_type in slot_types.items() if slot_type == "planned_meal"
    )
    if not planned_days:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "Select at least one dinner night to plan."
        )
    ratio = (
        data.new_meal_ratio if data.new_meal_ratio is not None else household.default_new_meal_ratio
    )
    desired_new = desired_new_count(
        len(planned_days),
        ratio,
        _selectable_favorite_count(context.eligible_favorites),
        rng=planner_rng,
    )
    stage2_started = time.perf_counter()
    discovery = await discover_recipes(
        context,
        search_provider,
        recipe_fetcher,
        desired_new=desired_new,
        db=db,
        planned_days=planned_days,
        bypass_cache=bool(existing is not None and data.avoid_current_plan),
        rng=planner_rng,
        health_focus=data.health_focus,
    )
    stage2_ms = round((time.perf_counter() - stage2_started) * 1000)
    stage3_started = time.perf_counter()
    draft = await _complete_weekly_draft(
        llm,
        context,
        discovery,
        planned_days=planned_days,
        desired_new=desired_new,
        notes=data.notes,
        current_meals=avoid_entries or None,
        ratio=ratio,
        health_focus=data.health_focus,
    )
    choices, warnings, favorites_count, new_count = await _resolve_with_replacements(
        draft,
        llm,
        context,
        discovery,
        planned_days,
        desired_new,
        ratio,
        data.notes,
        data.health_focus,
    )
    stage3_ms = round((time.perf_counter() - stage3_started) * 1000)

    stage4_started = time.perf_counter()
    # Only now take the row lock: external search, scraping, and LLM calls are complete.
    existing = await get_existing_plan(db, ctx, week, for_update=True)
    if existing is not None and existing.status == "locked" and not data.replace_locked:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This week is locked. Pass replace_locked=true to regenerate.",
        )
    if (
        existing is not None
        and existing.status == "completed"
        and ("replace_locked" not in data.model_fields_set or not data.replace_locked)
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Completed plans are protected. Explicitly pass replace_locked=true to regenerate.",
        )

    previous_meal_ids: set[uuid.UUID] = set()
    existing_slots_by_key: dict[tuple[int, str], MealPlanSlot] = {}
    if existing is None:
        plan = MealPlan(household_id=ctx.household_id, week_start_date=week)
        db.add(plan)
        await db.flush()
    else:
        plan = existing
        previous_meal_ids = await planned_meal_ids(db, ctx, plan.id)
        existing_slots = list(
            (
                await db.scalars(
                    select(MealPlanSlot).where(
                        MealPlanSlot.meal_plan_id == plan.id,
                        MealPlanSlot.household_id == ctx.household_id,
                    )
                )
            ).all()
        )
        existing_slots_by_key = {
            (slot.day_of_week, slot.meal_period): slot for slot in existing_slots
        }
    replacement_planned_count = sum(
        1
        for day in planned_days
        if (choice := choices.get(day)) is not None
        and choice.slot_type == "planned_meal"
        and (choice.meal_id is not None or choice.new_meal is not None)
    )
    if existing is not None and previous_meal_ids and replacement_planned_count == 0:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Planner could not find any replacement dinners; the existing week was left unchanged.",
        )
    plan.status = "draft"
    plan.locked_at = None
    plan.generation_summary = {
        "dinners_requested": len(planned_days),
        "favorites_count": favorites_count,
        "new_meals_count": new_count,
        "deals_considered": len(context.deals),
        "sampled_deal_ids": [str(deal.id) for deal in context.deals],
        "warnings": warnings,
    }

    planned_ids: set[uuid.UUID] = set()
    pending_enrichment: list[tuple[uuid.UUID, bool, str | None]] = []
    slot_rows: list[dict[str, Any]] = []
    for day in range(7):
        slot_type = slot_types.get(day, "skip")
        choice = choices.get(day)
        meal_id: uuid.UUID | None = None
        custom_kid_notes = None
        custom_pre_prep_notes = None
        reasoning_badge = None
        matched_ids: list[str] = []
        if slot_type == "planned_meal" and choice is not None:
            custom_kid_notes = choice.custom_kid_notes
            custom_pre_prep_notes = choice.custom_pre_prep_notes
            reasoning_badge = choice.reasoning_badge
            matched_ids = choice.matched_deal_ids
            slot_type = choice.slot_type
            if choice.new_meal is not None:
                meal = await _persist_candidate_meal(db, ctx, choice.new_meal, discovery)
                meal_id = meal.id
                scraped = discovery.scraped.get(choice.new_meal.source_url or "")
                pending_enrichment.append(
                    (
                        meal.id,
                        meal.enrichment_skip_url_fetch,
                        scraped.image_url if scraped is not None else None,
                    )
                )
            else:
                meal_id = choice.meal_id
        if slot_type != "planned_meal":
            meal_id = None
            matched_ids = []
        if meal_id is not None:
            planned_ids.add(meal_id)
        slot_rows.append(
            {
                "day_of_week": day,
                "meal_period": "dinner",
                "slot_type": slot_type,
                "meal_id": meal_id,
                "custom_kid_notes": custom_kid_notes,
                "custom_pre_prep_notes": custom_pre_prep_notes,
                "reasoning_badge": reasoning_badge,
                "matched_deal_ids": matched_ids,
            }
        )

    reusable_rows: dict[int, MealPlanSlot] = {}
    for index, row in enumerate(slot_rows):
        existing_slot = existing_slots_by_key.get((row["day_of_week"], row["meal_period"]))
        if (
            existing_slot is not None
            and existing_slot.slot_type == row["slot_type"]
            and existing_slot.meal_id == row["meal_id"]
        ):
            reusable_rows[index] = existing_slot

    reusable_slot_ids = {slot.id for slot in reusable_rows.values()}
    for slot in existing_slots_by_key.values():
        if slot.id not in reusable_slot_ids:
            await db.delete(slot)
    if existing_slots_by_key:
        await db.flush()

    for index, row in enumerate(slot_rows):
        existing_slot = reusable_rows.get(index)
        if existing_slot is not None:
            existing_slot.custom_kid_notes = row["custom_kid_notes"]
            existing_slot.custom_pre_prep_notes = row["custom_pre_prep_notes"]
            existing_slot.reasoning_badge = row["reasoning_badge"]
            existing_slot.matched_deal_ids = row["matched_deal_ids"]
            continue
        db.add(
            MealPlanSlot(
                household_id=ctx.household_id,
                meal_plan_id=plan.id,
                day_of_week=row["day_of_week"],
                meal_period=row["meal_period"],
                slot_type=row["slot_type"],
                meal_id=row["meal_id"],
                custom_kid_notes=row["custom_kid_notes"],
                custom_pre_prep_notes=row["custom_pre_prep_notes"],
                reasoning_badge=row["reasoning_badge"],
                matched_deal_ids=row["matched_deal_ids"],
            )
        )
    await record_meals_planned(db, ctx, planned_ids - previous_meal_ids)
    await db.commit()
    if planned_ids:
        _record_regeneration_entries(
            ctx.household_id, await _planned_meal_entries(db, ctx, plan.id)
        )
    await db.refresh(plan)
    stage4_ms = round((time.perf_counter() - stage4_started) * 1000)
    total_ms = round((time.perf_counter() - total_started) * 1000)
    logger.info(
        "Planner generate_plan household=%s stage1_ms=%d stage2_ms=%d cache_hit=%s "
        "stage3_ms=%d stage4_db_ms=%d total_ms=%d",
        ctx.household_id,
        stage1_ms,
        stage2_ms,
        discovery.cache_hit,
        stage3_ms,
        stage4_ms,
        total_ms,
    )
    return plan, pending_enrichment


async def generate_plan(
    db: AsyncSession,
    ctx: AuthContext,
    llm: LLMProvider,
    search_provider: SearchProvider,
    recipe_fetcher: RecipeFetcher,
    data: MealPlanGenerateRequest,
) -> tuple[MealPlan, list[tuple[uuid.UUID, bool, str | None]]]:
    async with interactive_llm_priority(ctx.household_id):
        return await _generate_plan_impl(db, ctx, llm, search_provider, recipe_fetcher, data)


def _reroll_prompt(
    context: PlannerContext,
    discovery: DiscoveryContext,
    *,
    slot: MealPlanSlot,
    mode: str,
    notes: str | None,
    excluded_ids: set[uuid.UUID],
) -> str:
    excluded_titles = [
        context.eligible_by_id[meal_id].title
        for meal_id in excluded_ids
        if meal_id in context.eligible_by_id
    ]
    return (
        "[HARD ALLERGY EXCLUSIONS]\n"
        + (", ".join(context.allergies) or "none")
        + "\n[OPTIONAL DISLIKES]\n"
        + (", ".join(context.dislikes) or "none")
        + "\n[HOUSEHOLD PEOPLE & INDIVIDUAL NEEDS]\n"
        + _people_prompt_lines(context)
        + "\n"
        + PEOPLE_PROMPT_INSTRUCTION
        + "\n[KITCHEN APPLIANCES OWNED]\n"
        + _appliance_prompt_lines(context)
        + "\nOnly pick or propose recipes that can be cooked with the owned appliances above; "
        + "avoid requiring unowned specialized appliances."
        + "\n[DAY-OF-WEEK TIME BUDGETS & RHYTHM]\n"
        + _day_budget_prompt_lines(context, [slot.day_of_week])
        + "\n[FEATURED & WEEKLY DEALS]\n"
        + _deal_prompt_lines(context)
        + "\n[ELIGIBLE FAMILY FAVORITES]\n"
        + _meal_prompt_lines(context, excluded_ids)
        + "\n[WEB-DISCOVERED RECIPE CANDIDATES]\n"
        + _discovery_prompt_lines(discovery)
        + "\n[TARGET DAYS & MIX]\n"
        + f"Choose exactly one dinner for {DAY_NAMES[slot.day_of_week]}. Mode: {mode}. "
        + "The response must include one non-null choice: for mode=new include a new_meal "
        + "object, for mode=favorite include an existing_meal_id, otherwise include exactly "
        + "one of them. Do not repeat meals already planned this week: "
        + (", ".join(excluded_titles) or "none")
        + ". Avoid repeating adjacent days' main proteins. "
        + "Taste profile: "
        + _taste_profile(
            context.eligible_favorites, enable_kid_forks=context.household.enable_kid_forks
        )
        + "\n[WEEK NOTES]\n"
        + (notes or "none")
    )


async def _reroll_slot_impl(
    db: AsyncSession,
    ctx: AuthContext,
    llm: LLMProvider,
    search_provider: SearchProvider,
    recipe_fetcher: RecipeFetcher,
    plan: MealPlan,
    slot: MealPlanSlot,
    data: SlotRerollRequest,
) -> tuple[MealPlanSlot, list[tuple[uuid.UUID, bool, str | None]]]:
    total_started = time.perf_counter()
    stage1_started = time.perf_counter()
    planner_rng = random.SystemRandom()
    context = await load_planner_context(
        db, ctx, week_start_date=plan.week_start_date, use_deals=True, rng=planner_rng
    )
    stage1_ms = round((time.perf_counter() - stage1_started) * 1000)
    other_slots = list(
        (
            await db.scalars(
                select(MealPlanSlot).where(
                    MealPlanSlot.household_id == ctx.household_id,
                    MealPlanSlot.meal_plan_id == plan.id,
                    MealPlanSlot.id != slot.id,
                )
            )
        ).all()
    )
    excluded_ids = {other.meal_id for other in other_slots if other.meal_id is not None}
    if slot.meal_id is not None:
        excluded_ids.add(slot.meal_id)
    wants_discovery = data.mode in {"new", "deal_focused"} or (
        data.mode == "any" and len(context.eligible_favorites) < 3
    )
    stage2_started = time.perf_counter()
    discovery = await discover_recipes(
        context,
        search_provider,
        recipe_fetcher,
        desired_new=1 if wants_discovery else 0,
        deal_focused=data.mode == "deal_focused",
        db=db,
        planned_days=[slot.day_of_week],
        rng=planner_rng,
    )
    stage2_ms = round((time.perf_counter() - stage2_started) * 1000)
    stage3_started = time.perf_counter()
    try:
        proposal = await llm.complete_json(
            system_prompt=_planner_system_prompt(context),
            user_prompt=_reroll_prompt(
                context,
                discovery,
                slot=slot,
                mode=data.mode,
                notes=data.notes,
                excluded_ids=excluded_ids,
            ),
            response_model=SlimSingleSlotProposal,
            max_tokens=SINGLE_SLOT_MAX_TOKENS,
            repair=False,
            temperature=0.85,
            presence_penalty=0.35,
            top_p=0.92,
        )
    except Exception as exc:
        logger.warning("Single-slot reroll LLM synthesis failed: %s", exc)
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "The meal planning model could not produce a valid replacement; "
            "the slot was not changed.",
        ) from None
    stage3_ms = round((time.perf_counter() - stage3_started) * 1000)

    warnings: list[str] = []
    used = set(excluded_ids)
    meal_id: uuid.UUID | None = None
    new_meal: SlimProposedNewMeal | None = None
    proposal_accepted = False
    used_scraped_fallback = False
    if proposal.existing_meal_id is not None:
        candidate_id = proposal.existing_meal_id
        if candidate_id in context.eligible_by_id and candidate_id not in used:
            meal_id = candidate_id
            proposal_accepted = True
    if meal_id is None and proposal.new_meal is not None:
        new_meal = _sanitize_new_meal(proposal.new_meal, context, discovery, warnings)
        proposal_accepted = new_meal is not None
    if data.mode == "favorite" and new_meal is not None:
        new_meal = None
        proposal_accepted = False
    elif data.mode == "new" and meal_id is not None:
        meal_id = None
        proposal_accepted = False
    if meal_id is None and new_meal is None:
        if data.mode == "new":
            excluded_titles = (
                set(
                    (
                        await db.scalars(
                            select(Meal.title).where(
                                Meal.household_id == ctx.household_id,
                                Meal.id.in_(excluded_ids),
                            )
                        )
                    ).all()
                )
                if excluded_ids
                else set()
            )
            title_keys = {canonicalize(title) for title in excluded_titles}
            new_meal = next(
                (
                    meal
                    for meal in _web_meals(context, discovery, warnings, scraped_only=True)
                    if canonicalize(meal.title) not in title_keys
                ),
                None,
            )
            used_scraped_fallback = new_meal is not None
        else:
            fallback = next(
                (meal for meal in context.eligible_favorites if meal.id not in used), None
            )
            if fallback is not None:
                meal_id = fallback.id
    if meal_id is None and new_meal is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Could not find a distinct replacement dinner for this night. "
            "Try a different reroll option or add more meals.",
        )

    stage4_started = time.perf_counter()
    # Only now take row locks: search, scraping, and LLM calls are complete.
    locked_plan = await db.scalar(
        select(MealPlan)
        .where(MealPlan.id == plan.id, MealPlan.household_id == ctx.household_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if locked_plan is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal plan not found")
    if locked_plan.status == "completed":
        raise HTTPException(status.HTTP_409_CONFLICT, "Completed plans cannot be rerolled")
    locked_slot = await db.scalar(
        select(MealPlanSlot)
        .where(
            MealPlanSlot.id == slot.id,
            MealPlanSlot.meal_plan_id == locked_plan.id,
            MealPlanSlot.household_id == ctx.household_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if locked_slot is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Meal plan slot not found")
    plan = locked_plan
    slot = locked_slot

    current_other_meal_ids = set(
        (
            await db.scalars(
                select(MealPlanSlot.meal_id).where(
                    MealPlanSlot.meal_plan_id == plan.id,
                    MealPlanSlot.household_id == ctx.household_id,
                    MealPlanSlot.id != slot.id,
                    MealPlanSlot.meal_id.is_not(None),
                )
            )
        ).all()
    )
    if meal_id is not None and meal_id in current_other_meal_ids:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "The plan changed while the replacement was being prepared; no slot was changed.",
        )
    if new_meal is not None:
        current_other_titles = {
            canonicalize(title)
            for title in (
                await db.scalars(
                    select(Meal.title)
                    .join(MealPlanSlot, MealPlanSlot.meal_id == Meal.id)
                    .where(
                        MealPlanSlot.meal_plan_id == plan.id,
                        MealPlanSlot.household_id == ctx.household_id,
                        MealPlanSlot.id != slot.id,
                        Meal.household_id == ctx.household_id,
                    )
                )
            ).all()
        }
        if canonicalize(new_meal.title) in current_other_titles:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "The plan changed while the replacement was being prepared; no slot was changed.",
            )

    previous_meal_id = slot.meal_id
    pending_enrichment: list[tuple[uuid.UUID, bool, str | None]] = []
    if new_meal is not None:
        meal = await _persist_candidate_meal(db, ctx, new_meal, discovery)
        meal_id = meal.id
        scraped = discovery.scraped.get(new_meal.source_url or "")
        pending_enrichment.append(
            (
                meal.id,
                meal.enrichment_skip_url_fetch,
                scraped.image_url if scraped is not None else None,
            )
        )
    slot.slot_type = "planned_meal"
    slot.meal_id = meal_id
    if proposal_accepted:
        slot.matched_deal_ids = _valid_deal_ids(
            proposal.matched_deal_ids, context, day_of_week=slot.day_of_week
        )
        slot.custom_kid_notes = (
            proposal.custom_kid_notes if context.household.enable_kid_forks else None
        )
        slot.custom_pre_prep_notes = proposal.custom_pre_prep_notes
        slot.reasoning_badge = proposal.reasoning_badge[:160]
    else:
        slot.matched_deal_ids = []
        slot.custom_kid_notes = None
        slot.custom_pre_prep_notes = None
        slot.reasoning_badge = (
            "Recipe from the web" if used_scraped_fallback else "Reliable family favorite"
        )
    assessment = _choice_assessment(
        context,
        discovery,
        meal_id=None if new_meal is not None else meal_id,
        new_meal=new_meal,
    )
    favorite = context.eligible_by_id.get(meal_id) if new_meal is None and meal_id else None
    meal_title = new_meal.title if new_meal is not None else favorite.title if favorite else None
    slot.custom_kid_notes = _with_allergy_swap_fallback(
        assessment,
        slot.custom_kid_notes,
        meal_title=meal_title,
        meal_description=new_meal.brief_description if new_meal is not None else None,
    )
    other_notes = {
        _normalized_note(value)
        for value in (
            await db.scalars(
                select(MealPlanSlot.custom_kid_notes).where(
                    MealPlanSlot.meal_plan_id == plan.id,
                    MealPlanSlot.household_id == ctx.household_id,
                    MealPlanSlot.id != slot.id,
                    MealPlanSlot.custom_kid_notes.is_not(None),
                )
            )
        ).all()
        if value
    }
    slot_note_key = _normalized_note(slot.custom_kid_notes)
    has_required_person_note = bool(
        assessment is not None
        and any(alert.person_name.lower() in slot_note_key for alert in assessment.person_alerts)
    )
    if slot_note_key and slot_note_key in other_notes and not has_required_person_note:
        replacement = None
        if new_meal is None and meal_id is not None:
            replacement_meal = context.eligible_by_id.get(meal_id)
            replacement = (
                replacement_meal.kid_variation_notes if replacement_meal is not None else None
            )
        replacement_key = _normalized_note(replacement)
        slot.custom_kid_notes = (
            replacement if replacement_key and replacement_key not in other_notes else None
        )
    total_minutes, methods, _meal = _choice_time_and_methods(
        context,
        discovery,
        meal_id=None if new_meal is not None else meal_id,
        new_meal=new_meal,
    )
    slot.custom_pre_prep_notes = sanitize_pre_prep_notes(
        slot.custom_pre_prep_notes,
        total_minutes=total_minutes,
        cooking_methods=methods,
    )
    if (
        meal_id is not None
        and meal_id != previous_meal_id
        and meal_id not in current_other_meal_ids
    ):
        await record_meals_planned(db, ctx, {meal_id})
    await db.commit()
    await db.refresh(slot)
    stage4_ms = round((time.perf_counter() - stage4_started) * 1000)
    total_ms = round((time.perf_counter() - total_started) * 1000)
    logger.info(
        "Planner reroll_slot household=%s stage1_ms=%d stage2_ms=%d cache_hit=%s "
        "stage3_ms=%d stage4_db_ms=%d total_ms=%d",
        ctx.household_id,
        stage1_ms,
        stage2_ms,
        discovery.cache_hit,
        stage3_ms,
        stage4_ms,
        total_ms,
    )
    return slot, pending_enrichment


async def reroll_slot(
    db: AsyncSession,
    ctx: AuthContext,
    llm: LLMProvider,
    search_provider: SearchProvider,
    recipe_fetcher: RecipeFetcher,
    plan: MealPlan,
    slot: MealPlanSlot,
    data: SlotRerollRequest,
) -> tuple[MealPlanSlot, list[tuple[uuid.UUID, bool, str | None]]]:
    async with interactive_llm_priority(ctx.household_id):
        return await _reroll_slot_impl(
            db, ctx, llm, search_provider, recipe_fetcher, plan, slot, data
        )
