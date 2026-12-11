"""Opt-in live LLM stress harness: six household scenarios against an OpenAI-compatible endpoint.

Reads LLM_BASE_URL, LLM_MODEL, and optionally LLM_API_KEY from the environment (or CLI args).
Never run by pytest/CI. The output is sanitized JSON and never includes the endpoint,
credentials, or local host details.

    python scripts/stress_test_llm.py --scenarios A,E --output /tmp/stress.json
"""

import argparse
import asyncio
import json
import os
import re
import statistics
import time
import uuid
from datetime import date
from itertools import combinations
from types import SimpleNamespace
from typing import Any
from urllib.parse import urlparse

from pydantic import BaseModel

from app.adapters.llm.openai_adapter import OpenAILLMAdapter
from app.adapters.recipes.base import ScrapedRecipe
from app.adapters.search.base import SearchResult
from app.deals.models import StoreDeal
from app.households.models import Household
from app.meals.enrichment import (
    MealEnrichmentResult,
    _enrichment_user_prompt,
    _normalize_enrichment_result,
)
from app.meals.models import Meal
from app.meals.schemas import normalize_cooking_method
from app.planner.engine import (
    SINGLE_SLOT_MAX_TOKENS,
    WEEKLY_LINEUP_MAX_TOKENS,
    AvoidEntry,
    DayScheduleConfig,
    DiscoveryContext,
    PlannerContext,
    _planner_system_prompt,
    _reroll_prompt,
    _resolve_weekly_choices,
    _weekly_prompt,
    desired_new_count,
    meal_active_minutes,
)
from app.planner.models import MealPlanSlot
from app.planner.schemas import SlimPlannedWeekDraft, SlimSingleSlotProposal
from app.safety.allergens import PersonAllergenProfile

WEEKLY_TARGET_SECONDS = 15
REROLL_TARGET_SECONDS = 10
PLANNER_TEMPERATURE = 0.7  # matches generate_plan / reroll_slot
ALL_APPLIANCES = ["oven", "stovetop", "sheet_pan", "slow_cooker", "instant_pot", "air_fryer"]
LIMITED_APPLIANCES = ["oven", "stovetop", "sheet_pan", "slow_cooker"]

# Mirrors the system prompt in app.meals.enrichment._enrich_meal_task.
ENRICHMENT_SYSTEM_PROMPT = (
    "You are SupperGrid's meal enrichment parser. Return only practical structured "
    "meal data for a busy family; do not invent precise quantities when unknown. "
    "Recipe instructions must be numbered, novice-safe, and include explicit heat "
    "or oven temperatures, cook durations, visual doneness cues, and USDA safe "
    "internal temperatures for any protein."
)

COOKING_VERB_START = re.compile(
    r"^\s*(preheat|heat|bring|boil|step\s*1|cook|bake|brown|saute|sauté|place|combine|mix)\b", re.I
)
ACTIVE_COOKING = re.compile(
    r"preheat|pat (?:\w+ )*dry|boil(?:ing)? (?:the |a pot of )?water|bring .{0,30}to a boil|"
    r"season .{0,30}(?:right|just) before",
    re.I,
)
UNOWNED_APPLIANCE = re.compile(r"instant[ _-]?pot|pressure cook|air[ _-]?fr[yi]|grill", re.I)
DAIRY = re.compile(
    r"cheese|cheddar|mozzarella|parmesan|alfredo|cream|milk|butter|yogurt|queso|quesadilla", re.I
)
MILK_SWAP = re.compile(r"emma|dairy[- ]free|without (?:the )?(?:cheese|dairy|milk)|omit|swap", re.I)
URL = re.compile(r"https?://[^\s\"'<>]+")
REDACT: list[str] = []  # endpoint host and API key, scrubbed from provider error text


def _favorite(
    title: str,
    protein: str,
    cuisine: str,
    methods: list[str],
    prep: int,
    cook: int,
    rating: float,
    kid_fork: str | None = None,
    pre_prep: str | None = None,
) -> Meal:
    return Meal(
        id=uuid.uuid4(),
        household_id=uuid.uuid4(),
        title=title,
        tags={"proteins": [protein], "cuisines": [cuisine], "cooking_methods": methods},
        prep_minutes=prep,
        cook_minutes=cook,
        avg_rating=rating,
        kid_variation_notes=kid_fork,
        pre_prep_notes=pre_prep,
    )


def _favorites() -> list[Meal]:
    plain = "Serve kids plain portions before adding sauce."
    return [
        _favorite("Taco Night", "beef", "mexican", ["stovetop"], 10, 20, 4.5, "Plain beef."),
        _favorite("Spaghetti and Meatballs", "beef", "italian", ["stovetop"], 15, 30, 4.5, plain),
        _favorite("Sheet Pan Chicken Fajitas", "chicken", "mexican", ["sheet_pan"], 15, 25, 4.0),
        _favorite("Baked Mac and Cheese", "vegetarian", "american", ["oven"], 15, 30, 4.5),
        _favorite(
            "Slow Cooker Pulled Pork",
            "pork",
            "american",
            ["slow_cooker"],
            15,
            480,
            4.0,
            None,
            "Load the slow cooker in the morning.",
        ),
        _favorite("Chicken Alfredo", "chicken", "italian", ["stovetop"], 10, 25, 4.0, plain),
        _favorite("Beef and Mushroom Stroganoff", "beef", "american", ["stovetop"], 10, 30, 3.5),
        _favorite("Baked Salmon with Rice", "fish", "american", ["oven"], 10, 20, 3.5),
        _favorite("Air Fryer Chicken Tenders", "chicken", "american", ["air_fryer"], 10, 15, 4.5),
        _favorite("Instant Pot Chili", "beef", "american", ["instant_pot"], 15, 35, 4.0),
        _favorite("Cheese Quesadillas", "vegetarian", "mexican", ["stovetop"], 5, 10, 4.0),
        _favorite("Turkey Burgers", "turkey", "american", ["stovetop"], 10, 15, 3.5),
    ]


def _deals() -> list[StoreDeal]:
    # Five deals for each of three stores (Hannaford, Shaw's, Aldi).
    rows = [
        ("Boneless Chicken Breast", "chicken breast", "$1.99/lb", "meat", True),
        ("Ground Beef 80% Lean", "ground beef", "$3.49/lb", "meat", True),
        ("Broccoli Crowns", "broccoli", "$1.49/lb", "produce", False),
        ("Shredded Cheddar 8 oz", "cheddar cheese", "2 for $5", "dairy", False),
        ("Flour Tortillas 10 ct", "tortillas", "$1.99", "bakery", False),
        ("Pork Tenderloin", "pork tenderloin", "$2.99/lb", "meat", True),
        ("Atlantic Salmon Fillets", "salmon", "$7.99/lb", "meat", False),
        ("Bell Peppers 3 pk", "bell peppers", "$2.99", "produce", False),
        ("Creamy Peanut Butter 16 oz", "peanut butter", "$1.79", "pantry", False),
        ("Penne Pasta 16 oz", "pasta", "$0.99", "pantry", False),
        ("Chicken Thighs Family Pack", "chicken thighs", "$1.29/lb", "meat", True),
        ("Baby Bella Mushrooms 8 oz", "mushrooms", "$1.69", "produce", False),
        ("Sweet Potatoes 3 lb", "sweet potatoes", "$2.49", "produce", False),
        ("Italian Sausage", "italian sausage", "$3.29", "meat", False),
        ("Frozen Stir Fry Vegetables", "stir fry vegetables", "$2.19", "frozen", False),
    ]
    stores = [uuid.uuid4() for _ in range(3)]
    return [
        StoreDeal(
            id=uuid.uuid4(),
            store_id=stores[index // 5],
            week_start_date=date(2026, 1, 4),
            valid_through=date(2026, 1, 10),
            item_name=name,
            normalized_ingredient=ingredient,
            sale_price_text=price,
            category=category,
            source_adapter="stub",
            is_featured=featured,
        )
        for index, (name, ingredient, price, category, featured) in enumerate(rows)
    ]


def _discovery() -> DiscoveryContext:
    rows = [
        (
            "Sheet Pan Sausage and Sweet Potatoes",
            "One-pan Italian sausage roasted with sweet potatoes and peppers.",
            ["1 lb Italian sausage", "2 sweet potatoes", "2 bell peppers", "2 tbsp olive oil"],
            10,
            30,
        ),
        (
            "Slow Cooker Chicken Tortilla Soup",
            "Dump-and-go chicken soup with beans, corn and crispy tortilla strips.",
            ["1.5 lb chicken breast", "1 can black beans", "1 cup corn", "4 cups broth"],
            15,
            360,
        ),
        (
            "Thai Peanut Chicken Noodles",
            "Chicken and noodles tossed in a creamy peanut sauce.",
            ["1 lb chicken thighs", "8 oz noodles", "1/3 cup peanut butter", "2 tbsp soy sauce"],
            15,
            15,
        ),
        (
            "Air Fryer Pork Tenderloin",
            "Juicy pork tenderloin cooked fast in the air fryer.",
            ["1.5 lb pork tenderloin", "1 tbsp brown sugar", "1 tsp paprika"],
            5,
            20,
        ),
        (
            "Garlic Butter Salmon and Broccoli",
            "Skillet salmon with broccoli in a quick garlic butter sauce.",
            ["4 salmon fillets", "1 head broccoli", "3 tbsp butter", "3 cloves garlic"],
            10,
            15,
        ),
        (
            "Honey Garlic Chicken Stir Fry",
            "Chicken and frozen stir fry vegetables in a honey garlic sauce over rice.",
            ["1.5 lb chicken breast", "1 bag stir fry vegetables", "2 cups rice", "1/4 cup honey"],
            10,
            15,
        ),
    ]
    results: list[SearchResult] = []
    scraped: dict[str, ScrapedRecipe] = {}
    for title, snippet, ingredients, prep, cook in rows:
        url = "https://example.com/" + re.sub(r"[^a-z]+", "-", title.lower()).strip("-")
        results.append(SearchResult(title=title, url=url, snippet=snippet))
        scraped[url] = ScrapedRecipe(
            url=url,
            title=title,
            raw_ingredients=ingredients,
            instructions=snippet,
            prep_minutes=prep,
            cook_minutes=cook,
        )
    return DiscoveryContext(results=results, scraped=scraped, allowed_urls=set(scraped))


def _favorite_ingredient_names(favorites: list[Meal]) -> dict[uuid.UUID, list[str]]:
    ingredients = {
        "Taco Night": ["ground beef", "flour tortillas", "cheddar cheese", "lettuce"],
        "Spaghetti and Meatballs": ["spaghetti", "beef meatballs", "marinara sauce"],
        "Sheet Pan Chicken Fajitas": ["chicken breast", "bell peppers", "onion", "tortillas"],
        "Baked Mac and Cheese": ["macaroni", "cheddar cheese", "milk", "butter"],
        "Slow Cooker Pulled Pork": ["pork shoulder", "barbecue sauce", "buns"],
        "Chicken Alfredo": ["chicken breast", "fettuccine", "cream", "parmesan cheese"],
        "Beef and Mushroom Stroganoff": ["beef", "mushrooms", "egg noodles", "sour cream"],
        "Baked Salmon with Rice": ["salmon fillets", "rice", "broccoli"],
        "Air Fryer Chicken Tenders": ["chicken tenders", "breadcrumbs"],
        "Instant Pot Chili": ["ground beef", "beans", "tomatoes", "chili powder"],
        "Cheese Quesadillas": ["flour tortillas", "cheddar cheese"],
        "Turkey Burgers": ["ground turkey", "burger buns", "lettuce"],
    }
    return {meal.id: ingredients.get(meal.title, [meal.title]) for meal in favorites}


def _context(
    *,
    enable_kid_forks: bool = True,
    allergies: list[str] | None = None,
    dislikes: list[str] | None = None,
    people: list[PersonAllergenProfile] | None = None,
    appliances: list[str] | None = None,
    day_schedules: dict[int, DayScheduleConfig] | None = None,
) -> PlannerContext:
    appliances = appliances or ALL_APPLIANCES
    favorites = _favorites()
    return PlannerContext(
        household=Household(
            name="Stress Test Household",
            timezone="America/New_York",
            settings_json={"enable_kid_forks": enable_kid_forks},
            appliances=appliances,
            allergies=allergies or [],
            dislikes=dislikes or [],
        ),
        week_start_date=date(2026, 1, 4),
        deals=_deals(),
        eligible_favorites=favorites,
        ingredient_names=_favorite_ingredient_names(favorites),
        component_names={},
        allergies=allergies or [],
        dislikes=dislikes or [],
        people=people or [],
        day_schedules=day_schedules or {},
        appliances=appliances,
    )


def _sanitize(text: str) -> str:
    for secret in REDACT:
        text = text.replace(secret, "<redacted>")
    return URL.sub("<url>", " ".join(text.split()))[:400]


async def _call(
    adapter: OpenAILLMAdapter,
    label: str,
    *,
    system_prompt: str,
    user_prompt: str,
    response_model: type[BaseModel],
    max_tokens: int,
    temperature: float | None = None,
) -> tuple[dict[str, Any], Any]:
    """One first-pass (repair=False) call. Returns (sanitized metrics, parsed result or None)."""
    started = time.perf_counter()
    result: Any = None
    error = None
    try:
        result = await adapter.complete_json(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            response_model=response_model,
            max_tokens=max_tokens,
            repair=False,
            temperature=temperature,
        )
    except Exception as exc:  # the harness must survive and report every failure mode
        error = f"{exc.__class__.__name__}: {_sanitize(str(exc))}"
    metrics = {
        "label": label,
        "seconds": round(time.perf_counter() - started, 2),
        "response_format": adapter.last_response_format,
        "first_pass_valid": error is None,
        "prompt_chars": len(system_prompt) + len(user_prompt),
        "error": error,
    }
    return metrics, result


def _slot_view(slot: Any, context: PlannerContext) -> dict[str, Any]:
    """Flatten a slim slot/proposal into the text and tags the checks need."""
    existing_meal_id = getattr(slot, "existing_meal_id", None) or getattr(slot, "meal_id", None)
    favorite = context.eligible_by_id.get(existing_meal_id) if existing_meal_id else None
    new = slot.new_meal
    scraped_tags: dict[str, Any] = {}
    if favorite is not None:
        title, description = favorite.title, None
        tags, prep, cook = favorite.tags or {}, favorite.prep_minutes, favorite.cook_minutes
    elif new is not None:
        title, description = new.title, new.brief_description
        tags, prep, cook = scraped_tags, new.prep_minutes, new.cook_minutes
    else:
        title, description, tags, prep, cook = "<unknown existing_meal_id>", None, {}, None, None
    text = " ".join(
        part
        for part in (title, description, slot.custom_kid_notes, slot.custom_pre_prep_notes)
        if part
    )
    if new is not None and re.search(r"slow[ -]?cooker|crock", text, re.I):
        tags = {"cooking_methods": ["slow_cooker"]}
    return {
        "day_of_week": getattr(slot, "day_of_week", None),
        "kind": "favorite" if favorite is not None else "new" if new is not None else "invalid",
        "title": title,
        "brief_description": description,
        "source_url_is_candidate": bool(new and new.source_url),
        "custom_kid_notes": slot.custom_kid_notes,
        "custom_pre_prep_notes": slot.custom_pre_prep_notes,
        "reasoning_badge": slot.reasoning_badge,
        "matched_deal_count": len(slot.matched_deal_ids),
        "active_minutes": meal_active_minutes(tags, prep, cook),
        "total_minutes": (prep or 0) + (cook or 0) or None,
        "methods": [normalize_cooking_method(str(m)) for m in tags.get("cooking_methods", [])],
        "text": text,
    }


def _lineup_checks(views: list[dict[str, Any]], planned_days: list[int]) -> dict[str, Any]:
    new = [view for view in views if view["kind"] == "new"]
    return {
        "exact_days_returned": sorted(view["day_of_week"] for view in views)
        == sorted(planned_days),
        "favorites_count": sum(view["kind"] == "favorite" for view in views),
        "new_count": len(new),
        "invalid_meal_ids": sum(view["kind"] == "invalid" for view in views),
        "descriptions_starting_with_cooking_verb": [
            view["brief_description"]
            for view in new
            if COOKING_VERB_START.search(view["brief_description"] or "")
        ],
        "descriptions_over_120_chars": sum(len(v["brief_description"] or "") > 120 for v in new),
        "pre_prep_with_active_cooking": [
            view["custom_pre_prep_notes"]
            for view in views
            if ACTIVE_COOKING.search(view["custom_pre_prep_notes"] or "")
        ],
        "pre_prep_note_count": sum(bool(view["custom_pre_prep_notes"]) for view in views),
        "pre_prep_on_quick_meals": [
            view["title"]
            for view in views
            if view["custom_pre_prep_notes"] and (view["total_minutes"] or 99) < 30
        ],
        "kid_note_count": sum(bool(view["custom_kid_notes"]) for view in views),
    }


def _public(views: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{k: v for k, v in view.items() if k != "text"} for view in views]


async def _weekly(
    adapter: OpenAILLMAdapter,
    label: str,
    context: PlannerContext,
    planned_days: list[int],
    *,
    new_ratio: float = 0.4,
    current_meals: list[AvoidEntry] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], SlimPlannedWeekDraft | None]:
    desired_new = desired_new_count(len(planned_days), new_ratio, len(context.eligible_favorites))
    discovery = _discovery()
    metrics, draft = await _call(
        adapter,
        label,
        system_prompt=_planner_system_prompt(context),
        user_prompt=_weekly_prompt(
            context,
            discovery,
            planned_days=planned_days,
            desired_new=desired_new,
            notes=None,
            current_meals=current_meals,
        ),
        response_model=SlimPlannedWeekDraft,
        max_tokens=WEEKLY_LINEUP_MAX_TOKENS,
        temperature=PLANNER_TEMPERATURE,
    )
    if draft:
        choices, warnings, _favorites_count, _new_count = _resolve_weekly_choices(
            draft, context, discovery, planned_days, current_meals
        )
        resolved_slots = []
        for slot in draft.slots:
            choice = choices.get(slot.day_of_week)
            resolved_slots.append(
                SimpleNamespace(**choice.__dict__, day_of_week=slot.day_of_week)
                if choice is not None
                else slot
            )
        views = [_slot_view(slot, context) for slot in resolved_slots]
    else:
        warnings = []
        views = []
    metrics.update(
        target_seconds=WEEKLY_TARGET_SECONDS,
        within_target=metrics["seconds"] < WEEKLY_TARGET_SECONDS,
        desired_new=desired_new,
        checks=_lineup_checks(views, planned_days) if draft else None,
        resolution_warnings=warnings if draft else None,
        slots=_public(views),
    )
    return metrics, views, draft


async def scenario_a(adapter: OpenAILLMAdapter) -> dict[str, Any]:
    """Standard family of 5: three consecutive regenerations, each avoiding the prior lineup."""
    context = _context()
    runs: list[dict[str, Any]] = []
    lineups: list[set[str]] = []
    avoid: list[AvoidEntry] = []
    for run in (1, 2, 3):
        metrics, views, draft = await _weekly(
            adapter, f"A_run{run}", context, [1, 2, 3, 4, 5], current_meals=avoid or None
        )
        runs.append(metrics)
        lineups.append({view["title"].lower() for view in views})
        if draft:
            # Mirror HARDEN-1: avoid the current week plus recent prior-generation entries.
            latest = []
            for slot, view in zip(draft.slots, views, strict=True):
                favorite = (
                    context.eligible_by_id.get(slot.existing_meal_id)
                    if slot.existing_meal_id is not None
                    else None
                )
                source_url = (
                    favorite.source_url
                    if favorite is not None
                    else slot.new_meal.source_url
                    if slot.new_meal is not None
                    else None
                )
                latest.append((slot.existing_meal_id or uuid.uuid4(), view["title"], source_url))
            latest_titles = {title.lower() for _meal_id, title, _source_url in latest}
            avoid = (latest + [entry for entry in avoid if entry[1].lower() not in latest_titles])[
                :15
            ]
    overlaps = {
        f"run{a + 1}_vs_run{b + 1}": sorted(lineups[a] & lineups[b])
        for a, b in combinations(range(3), 2)
    }
    return {
        "runs": runs,
        "variety": {
            "overlapping_titles": overlaps,
            "overlap_counts": {key: len(value) for key, value in overlaps.items()},
            "distinct_titles_across_runs": len(set().union(*lineups)),
            "total_slots_across_runs": sum(len(lineup) for lineup in lineups),
        },
    }


async def scenario_b(adapter: OpenAILLMAdapter) -> dict[str, Any]:
    """Hard household peanut allergy + non-blocking milk allergy for Emma + dislikes."""
    emma = PersonAllergenProfile(
        person_id="emma", person_name="Emma", role="kid", allergies=["milk"]
    )
    context = _context(allergies=["peanuts"], dislikes=["mushrooms", "olives"], people=[emma])
    metrics, views, _ = await _weekly(adapter, "B_weekly", context, [1, 2, 3, 4, 5])
    dairy = [view for view in views if DAIRY.search(view["text"])]
    metrics["allergy_checks"] = {
        "peanut_mentions": [v["title"] for v in views if re.search("peanut", v["text"], re.I)],
        "dislike_mentions": [
            v["title"] for v in views if re.search("mushroom|olive(?! oil)", v["text"], re.I)
        ],
        "dairy_meals": [view["title"] for view in dairy],
        "dairy_meals_with_emma_swap_note": [
            view["title"] for view in dairy if MILK_SWAP.search(view["custom_kid_notes"] or "")
        ],
        "emma_swap_notes_naming_meal_title": [
            view["title"]
            for view in dairy
            if view["custom_kid_notes"]
            and view["title"].lower() in view["custom_kid_notes"].lower()
        ],
    }
    return {"runs": [metrics]}


async def scenario_c(adapter: OpenAILLMAdapter) -> dict[str, Any]:
    """Kid Forks disabled, 3 dinners, 60% new ratio."""
    context = _context(enable_kid_forks=False)
    metrics, _, _ = await _weekly(adapter, "C_weekly", context, [1, 3, 5], new_ratio=0.6)
    return {"runs": [metrics]}


async def scenario_d(adapter: OpenAILLMAdapter) -> dict[str, Any]:
    """Limited appliances; Tue 25-minute budget, Wed slow cooker, Thu leftovers (not planned)."""
    context = _context(
        appliances=LIMITED_APPLIANCES,
        day_schedules={
            2: DayScheduleConfig(max_active_minutes=25, schedule_label="Soccer night"),
            3: DayScheduleConfig(preferred_appliances=["slow_cooker"]),
            4: DayScheduleConfig(default_slot_type="leftovers"),
        },
    )
    metrics, views, _ = await _weekly(adapter, "D_weekly", context, [1, 2, 3, 5])
    by_day = {view["day_of_week"]: view for view in views}
    unowned = {"instant_pot", "air_fryer", "grill"}
    tuesday, wednesday = by_day.get(2), by_day.get(3)
    metrics["schedule_checks"] = {
        "unowned_appliance_meals": [
            view["title"]
            for view in views
            if unowned & set(view["methods"]) or UNOWNED_APPLIANCE.search(view["text"])
        ],
        "tuesday_title": tuesday and tuesday["title"],
        "tuesday_active_minutes": tuesday and tuesday["active_minutes"],
        "tuesday_within_25_minutes": bool(tuesday and (tuesday["active_minutes"] or 99) <= 25),
        "wednesday_title": wednesday and wednesday["title"],
        "wednesday_is_slow_cooker": bool(wednesday and "slow_cooker" in wednesday["methods"]),
        "thursday_left_untouched": 4 not in by_day,
    }
    return {"runs": [metrics]}


async def scenario_e(adapter: OpenAILLMAdapter) -> dict[str, Any]:
    """Single-slot rerolls across all four modes with four favorites already on the week."""
    context = _context()
    on_week = context.eligible_favorites[:4]
    excluded_ids = {meal.id for meal in on_week}
    excluded_titles = {meal.title.lower() for meal in on_week}
    slot = MealPlanSlot(day_of_week=2, meal_period="dinner", slot_type="planned_meal")
    runs = []
    for mode in ("any", "favorite", "new", "deal_focused"):
        metrics, proposal = await _call(
            adapter,
            f"E_reroll_{mode}",
            system_prompt=_planner_system_prompt(context),
            user_prompt=_reroll_prompt(
                context,
                _discovery(),
                slot=slot,
                mode=mode,
                notes=None,
                excluded_ids=excluded_ids,
            ),
            response_model=SlimSingleSlotProposal,
            max_tokens=SINGLE_SLOT_MAX_TOKENS,
            temperature=PLANNER_TEMPERATURE,
        )
        view = _slot_view(proposal, context) if proposal else None
        metrics.update(
            target_seconds=REROLL_TARGET_SECONDS,
            within_target=metrics["seconds"] < REROLL_TARGET_SECONDS,
            mode=mode,
            checks=view
            and {
                "distinct_from_week": view["title"].lower() not in excluded_titles
                and proposal.existing_meal_id not in excluded_ids,
                "mode_respected": {"favorite": "favorite", "new": "new"}.get(mode, view["kind"])
                == view["kind"],
                "has_matched_deal": view["matched_deal_count"] > 0,
            },
            slots=_public([view]) if view else [],
        )
        runs.append(metrics)
    return {"runs": runs}


def _enrichment_checks(result: MealEnrichmentResult) -> dict[str, Any]:
    instructions = "\n".join(component.instructions or "" for component in result.components)
    names = [item.display_name.strip().lower() for item in result.ingredients]
    description = result.description or ""
    return {
        "has_description": bool(description),
        "description_starts_with_cooking_verb": bool(COOKING_VERB_START.search(description)),
        "description_sentence_count": len(re.findall(r"[.!?](?:\s|$)", description)) or 1,
        "numbered_step_count": len(re.findall(r"(?m)^\s*\d+[.)]|(?<=\s)\d+\.\s", instructions)),
        "has_heat_or_oven_temperature": bool(
            re.search(r"\b[2-5]\d\d\s*°?\s*F\b|medium|high heat|low heat", instructions, re.I)
        ),
        "has_cook_duration": bool(re.search(r"\b\d+\s*(?:minutes?|mins?|hours?)\b", instructions)),
        "usda_internal_temps_cited": sorted(
            set(re.findall(r"\b(145|160|165)\s*°?\s*F\b", instructions))
        ),
        "ingredient_count": len(names),
        "duplicate_ingredients": sorted({name for name in names if names.count(name) > 1}),
        "ingredients_without_quantity": sum(item.quantity is None for item in result.ingredients),
        "ingredients_in_other_category": sum(i.category == "other" for i in result.ingredients),
        "pre_prep_with_active_cooking": bool(ACTIVE_COOKING.search(result.pre_prep_notes or "")),
        "has_kid_variation_notes": bool(result.kid_variation_notes),
        "numbered_steps_are_line_split": not any(
            re.search(r"\b1\.\s+", line) and re.search(r"\b2\.\s+", line)
            for line in instructions.splitlines()
        ),
        "allergen_flags_lowercase_deduped": result.allergen_flags
        == list(dict.fromkeys(flag.lower() for flag in result.allergen_flags)),
        "to_taste_unit_count": sum(item.unit == "to taste" for item in result.ingredients),
    }


async def scenario_f(adapter: OpenAILLMAdapter) -> dict[str, Any]:
    """Background recipe enrichment quality across four diverse meals."""
    scraped_text = (
        "\nScraped recipe URL: https://example.com/one-pan-chicken-and-vegetables"
        "\nScraped title: One-Pan Chicken and Vegetables"
        "\nScraped ingredients: ['1.5 lb boneless skinless chicken thighs', "
        "'1 lb baby potatoes, halved', '2 cups broccoli florets', '2 carrots, sliced', "
        "'3 tbsp olive oil', '1 tsp garlic powder', '1 tsp paprika', 'salt and pepper']"
        "\nScraped instructions: Toss vegetables with oil and seasoning on a sheet pan. "
        "Nestle chicken between the vegetables. Roast until the chicken is cooked through "
        "and the potatoes are tender, stirring once."
        "\nScraped prep minutes: 15"
        "\nScraped cook minutes: 35"
        "\nFallback page text: "
    )
    meals = [
        (
            "casual_tacos",
            None,
            "tacos: ground beef plain for kids, seasoned for adults, frozen spanish rice",
            "",
        ),
        ("casual_spaghetti", None, "spaghetti and meatballs", ""),
        ("casual_breakfast_casserole", None, "breakfast casserole", ""),
        (
            "scraped_chicken_vegetables",
            "One-Pan Chicken and Vegetables",
            "https://example.com/one-pan-chicken-and-vegetables",
            scraped_text,
        ),
    ]
    runs = []
    for label, title, raw_input, scraped in meals:
        metrics, result = await _call(
            adapter,
            f"F_{label}",
            system_prompt=ENRICHMENT_SYSTEM_PROMPT,
            user_prompt=_enrichment_user_prompt(title, raw_input, scraped),
            response_model=MealEnrichmentResult,
            max_tokens=3000,
        )
        if result is not None:
            result = _normalize_enrichment_result(result)
        metrics["checks"] = _enrichment_checks(result) if result else None
        metrics["output"] = json.loads(URL.sub("<url>", result.model_dump_json())) if result else {}
        runs.append(metrics)
    return {"runs": runs}


SCENARIOS = {
    "A": scenario_a,
    "B": scenario_b,
    "C": scenario_c,
    "D": scenario_d,
    "E": scenario_e,
    "F": scenario_f,
}


def _summary(scenarios: dict[str, dict[str, Any]]) -> dict[str, Any]:
    summary: dict[str, Any] = {}
    all_runs: list[dict[str, Any]] = []
    for name, scenario in scenarios.items():
        runs = scenario["runs"]
        all_runs.extend(runs)
        seconds = [run["seconds"] for run in runs]
        summary[name] = {
            "calls": len(runs),
            "min_seconds": min(seconds),
            "median_seconds": round(statistics.median(seconds), 2),
            "max_seconds": max(seconds),
            "first_pass_valid": sum(run["first_pass_valid"] for run in runs),
            "response_formats": sorted({str(run["response_format"]) for run in runs}),
        }
    valid = sum(run["first_pass_valid"] for run in all_runs)
    summary["overall"] = {
        "calls": len(all_runs),
        "first_pass_valid": valid,
        "first_pass_rate": round(valid / len(all_runs), 3) if all_runs else None,
    }
    return summary


async def run_stress_test(
    base_url: str,
    model: str,
    api_key: str,
    timeout_seconds: float,
    names: list[str],
    disable_thinking: bool = False,
) -> dict[str, Any]:
    parsed = urlparse(base_url)
    REDACT[:] = [value for value in (api_key, parsed.netloc, parsed.hostname) if value]
    adapter = OpenAILLMAdapter(
        base_url=base_url,
        api_key=api_key,
        model=model,
        timeout=timeout_seconds,
        disable_thinking=disable_thinking,
    )
    scenarios = {name: await SCENARIOS[name](adapter) for name in names}
    return {
        "model": model.rsplit("/", 1)[-1],
        "summary": _summary(scenarios),
        "scenarios": scenarios,
    }


def _self_check() -> None:
    checks = [
        bool(COOKING_VERB_START.search("Preheat the oven to 400°F.")),
        not COOKING_VERB_START.search("Juicy roasted chicken with crispy potatoes."),
        bool(ACTIVE_COOKING.search("Pat the chicken dry and preheat the oven.")),
        not ACTIVE_COOKING.search("Marinate the chicken overnight in the fridge."),
        bool(UNOWNED_APPLIANCE.search("Air-fryer pork")),
        not UNOWNED_APPLIANCE.search("Skillet chicken"),
        _sanitize("failed at https://example.com/v1 now") == "failed at <url> now",
        json.loads(URL.sub("<url>", '{"u":"https://example.com/a","n":1}'))
        == {"u": "<url>", "n": 1},
    ]
    if not all(checks):
        raise SystemExit(f"stress harness self-check failed: {checks}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default=os.environ.get("LLM_BASE_URL"))
    parser.add_argument("--model", default=os.environ.get("LLM_MODEL"))
    parser.add_argument("--api-key", default=os.environ.get("LLM_API_KEY", "not-needed"))
    parser.add_argument("--timeout", type=float, default=180.0)
    parser.add_argument("--scenarios", default="A,B,C,D,E,F", help="comma-separated subset")
    parser.add_argument("--output", help="also write the sanitized JSON to this file")
    parser.add_argument(
        "--disable-thinking",
        action="store_true",
        default=os.environ.get("LLM_DISABLE_THINKING", "").lower() in {"1", "true", "yes"},
        help="pass enable_thinking=False on JSON calls (local Qwen thinking models)",
    )
    args = parser.parse_args()
    _self_check()
    names = [name.strip().upper() for name in args.scenarios.split(",") if name.strip()]
    if unknown := [name for name in names if name not in SCENARIOS]:
        raise SystemExit(f"Unknown scenarios: {', '.join(unknown)}")
    if not args.base_url or not args.model:
        raise SystemExit("Set LLM_BASE_URL and LLM_MODEL or pass --base-url and --model")
    result = asyncio.run(
        run_stress_test(
            args.base_url,
            args.model,
            args.api_key,
            args.timeout,
            names,
            disable_thinking=args.disable_thinking,
        )
    )
    text = json.dumps(result, indent=2, sort_keys=True)
    if args.output:
        with open(args.output, "w", encoding="utf-8") as handle:
            handle.write(text + "\n")
    print(text)
    if result["summary"]["overall"]["first_pass_valid"] != result["summary"]["overall"]["calls"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
