"""Benchmark the fast two-phase planner against an OpenAI-compatible LLM endpoint.

Reads LLM_BASE_URL, LLM_MODEL, and optionally LLM_API_KEY from the environment. The output is
sanitized JSON and never includes the endpoint, credentials, or local host details.
"""

import argparse
import asyncio
import json
import os
import re
import time
import uuid
from datetime import date
from typing import Any

from app.adapters.llm.openai_adapter import OpenAILLMAdapter
from app.adapters.recipes.base import ScrapedRecipe
from app.adapters.search.base import SearchResult
from app.households.models import Household
from app.meals.enrichment import MealEnrichmentResult, _enrichment_user_prompt
from app.meals.models import Meal
from app.planner.engine import (
    SINGLE_SLOT_MAX_TOKENS,
    WEEKLY_LINEUP_MAX_TOKENS,
    DiscoveryContext,
    PlannerContext,
    _planner_system_prompt,
    _reroll_prompt,
    _weekly_prompt,
)
from app.planner.models import MealPlanSlot
from app.planner.schemas import SlimPlannedWeekDraft, SlimSingleSlotProposal


def _fixture_context() -> tuple[PlannerContext, DiscoveryContext]:
    household = Household(
        name="Benchmark Household",
        timezone="America/New_York",
        settings_json={"enable_kid_forks": True},
        appliances=["oven", "stovetop", "sheet_pan", "slow_cooker"],
        allergies=[],
        dislikes=["mushrooms"],
    )
    favorites = [
        Meal(
            id=uuid.uuid4(),
            household_id=uuid.uuid4(),
            title="Taco Night",
            tags={
                "proteins": ["beef"],
                "cuisines": ["mexican"],
                "cooking_methods": ["stovetop"],
            },
            prep_minutes=10,
            cook_minutes=20,
            avg_rating=4.5,
        ),
        Meal(
            id=uuid.uuid4(),
            household_id=uuid.uuid4(),
            title="Pasta Night",
            tags={
                "proteins": ["chicken"],
                "cuisines": ["italian"],
                "cooking_methods": ["stovetop"],
            },
            prep_minutes=10,
            cook_minutes=25,
            avg_rating=4.0,
        ),
    ]
    context = PlannerContext(
        household=household,
        week_start_date=date(2026, 1, 5),
        deals=[],
        eligible_favorites=favorites,
        ingredient_names={},
        component_names={},
        allergies=["peanut"],
        dislikes=["mushrooms"],
        people=[],
        day_schedules={},
        appliances=["oven", "stovetop", "sheet_pan", "slow_cooker"],
    )
    url = "https://example.com/chicken-rice-bowls"
    result = SearchResult(
        title="Easy Chicken Rice Bowls",
        url=url,
        snippet="Weeknight chicken and rice bowls with broccoli and a simple pan sauce.",
    )
    scraped = ScrapedRecipe(
        url=url,
        title="Easy Chicken Rice Bowls",
        raw_ingredients=[
            "1.5 lb boneless chicken thighs",
            "2 cups cooked rice",
            "1 head broccoli",
            "2 tbsp soy sauce",
            "1 tbsp olive oil",
        ],
        instructions="Cook rice. Brown chicken, add broccoli, simmer with sauce, and serve.",
        prep_minutes=12,
        cook_minutes=22,
    )
    return context, DiscoveryContext(results=[result], scraped={url: scraped}, allowed_urls={url})


async def _time_call(label: str, call: Any) -> dict[str, Any]:
    started = time.perf_counter()
    result = await call
    elapsed = time.perf_counter() - started
    return {"label": label, "seconds": round(elapsed, 2), "result": result}


def _contains_novice_safe_steps(result: MealEnrichmentResult) -> bool:
    instructions = "\n".join(component.instructions or "" for component in result.components)
    has_temperature = re.search(r"\b(325|350|375|400|425|145|160|165)\s*°?\s*F\b", instructions)
    has_time = re.search(r"\b\d+\s*(?:minutes?|mins?)\b", instructions, re.IGNORECASE)
    has_safety = re.search(
        r"internal temperature|food thermometer|165\s*°?\s*F", instructions, re.I
    )
    return bool(instructions.strip() and has_temperature and has_time and has_safety)


async def run_benchmark(
    base_url: str, model: str, api_key: str, timeout_seconds: float
) -> dict[str, Any]:
    adapter = OpenAILLMAdapter(
        base_url=base_url, api_key=api_key, model=model, timeout=timeout_seconds
    )
    context, discovery = _fixture_context()
    system_prompt = _planner_system_prompt(context)
    planned_days = [1, 2, 3, 4, 5]

    weekly_user_prompt = _weekly_prompt(
        context, discovery, planned_days=planned_days, desired_new=2, notes=None
    )
    weekly = await _time_call(
        "weekly_lineup",
        adapter.complete_json(
            system_prompt=system_prompt,
            user_prompt=weekly_user_prompt,
            response_model=SlimPlannedWeekDraft,
            max_tokens=WEEKLY_LINEUP_MAX_TOKENS,
            repair=False,
        ),
    )
    weekly_result: SlimPlannedWeekDraft = weekly.pop("result")
    weekly_format = adapter.last_response_format

    slot = MealPlanSlot(day_of_week=2, meal_period="dinner", slot_type="planned_meal")
    reroll_user_prompt = _reroll_prompt(
        context,
        discovery,
        slot=slot,
        mode="new",
        notes=None,
        excluded_ids=set(),
    )
    reroll = await _time_call(
        "single_slot_reroll",
        adapter.complete_json(
            system_prompt=system_prompt,
            user_prompt=reroll_user_prompt,
            response_model=SlimSingleSlotProposal,
            max_tokens=SINGLE_SLOT_MAX_TOKENS,
            repair=False,
        ),
    )
    reroll_result: SlimSingleSlotProposal = reroll.pop("result")
    reroll_format = adapter.last_response_format

    enrichment_prompt = _enrichment_user_prompt(
        "Easy Chicken Rice Bowls",
        "Weeknight chicken and rice bowls with broccoli and a simple pan sauce. "
        "Use 1.5 lb boneless chicken thighs, rice, broccoli, soy sauce, and olive oil. "
        "Preserve a plain chicken-and-rice kid variation before adding sauce.",
    )
    enrichment = await _time_call(
        "meal_enrichment",
        adapter.complete_json(
            system_prompt=(
                "You are SupperGrid's meal enrichment parser. Return only practical structured "
                "meal data for a busy family. Recipe instructions must be numbered, novice-safe, "
                "and include explicit heat or oven temperatures, cook durations, visual doneness "
                "cues, and USDA safe internal temperatures for any protein."
            ),
            user_prompt=enrichment_prompt,
            response_model=MealEnrichmentResult,
            max_tokens=3000,
            repair=False,
        ),
    )
    enrichment_result: MealEnrichmentResult = enrichment.pop("result")
    enrichment_format = adapter.last_response_format

    validation = {
        "weekly_slot_count": len(weekly_result.slots),
        "weekly_has_new_meal": any(slot.new_meal is not None for slot in weekly_result.slots),
        "reroll_has_choice": bool(
            reroll_result.existing_meal_id is not None or reroll_result.new_meal is not None
        ),
        "enrichment_ingredient_count": len(enrichment_result.ingredients),
        "enrichment_component_count": len(enrichment_result.components),
        "enrichment_novice_safe_steps": _contains_novice_safe_steps(enrichment_result),
    }
    failures = []
    if weekly["seconds"] >= 15:
        failures.append("weekly lineup exceeded the 15 second target")
    if reroll["seconds"] >= 10:
        failures.append("single-slot reroll exceeded the 10 second target")
    if validation["weekly_slot_count"] != len(planned_days):
        failures.append("weekly lineup did not return exactly the requested days")
    if not validation["weekly_has_new_meal"]:
        failures.append("weekly lineup did not include a new meal")
    if not validation["reroll_has_choice"]:
        failures.append("single-slot reroll did not include a meal choice")
    if validation["enrichment_ingredient_count"] == 0:
        failures.append("meal enrichment returned no ingredients")
    if not validation["enrichment_novice_safe_steps"]:
        failures.append("meal enrichment lacked concrete novice-safe cooking steps")

    return {
        "model": model,
        "weekly_lineup": {
            **weekly,
            "target_seconds": 15,
            "within_target": weekly["seconds"] < 15,
            "response_format": weekly_format,
        },
        "single_slot_reroll": {
            **reroll,
            "target_seconds": 10,
            "within_target": reroll["seconds"] < 10,
            "response_format": reroll_format,
        },
        "meal_enrichment": {
            **enrichment,
            "response_format": enrichment_format,
            "ingredient_count": len(enrichment_result.ingredients),
            "component_count": len(enrichment_result.components),
        },
        "validation": validation,
        "valid": not failures,
        "failures": failures,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default=os.environ.get("LLM_BASE_URL"))
    parser.add_argument("--model", default=os.environ.get("LLM_MODEL"))
    parser.add_argument("--api-key", default=os.environ.get("LLM_API_KEY", "not-needed"))
    parser.add_argument("--timeout", type=float, default=120.0)
    args = parser.parse_args()
    if not args.base_url or not args.model:
        raise SystemExit("Set LLM_BASE_URL and LLM_MODEL or pass --base-url and --model")
    result = asyncio.run(run_benchmark(args.base_url, args.model, args.api_key, args.timeout))
    print(json.dumps(result, indent=2, sort_keys=True))
    if not result["valid"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
