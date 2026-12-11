"""Opt-in QA-3 live LLM variety/randomness benchmark for an OpenAI-compatible endpoint.

Reads LLM_BASE_URL, LLM_MODEL, and optionally LLM_API_KEY from the environment (or CLI args).
Never run by pytest/CI. Output is sanitized and never includes endpoint, credential, or local
host details.

    python -m scripts.variety_bench_llm --output /tmp/variety-bench.json
"""

import argparse
import asyncio
import json
import math
import os
import random
import re
import statistics
import sys
import time
from collections import Counter
from dataclasses import dataclass
from typing import Any, cast
from urllib.parse import urlparse

from openai import NOT_GIVEN

from app.adapters.llm.openai_adapter import OpenAILLMAdapter
from app.adapters.recipes.base import ScrapedRecipe
from app.adapters.search.base import SearchResult
from app.households.profile import HouseholdProfile, HouseholdProfileBrief, HouseholdProfileFacts
from app.households.schemas import CUISINE_LABELS
from app.planner.engine import (
    WEEKLY_LINEUP_MAX_TOKENS,
    DiscoveryContext,
    PlannerContext,
    _planner_system_prompt,
    _resolve_weekly_choices,
    _weekly_prompt,
    desired_new_count,
)
from app.planner.schemas import SlimPlannedWeekDraft

if __package__:
    from scripts.stress_test_llm import ALL_APPLIANCES, _context
else:
    from stress_test_llm import ALL_APPLIANCES, _context

PLANNED_DAYS = [1, 2, 3, 4, 5]
PREFERRED_CUISINES = ["american", "italian", "mexican", "asian"]
PRODUCTION_TEMPERATURE = 0.7
REGENERATION_MEMORY_LIMIT = 15
URL = re.compile(r"https?://\S+")
IPV4 = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
REDACT: list[str] = []

ANTI_CLICHE_RULE = (
    "Never start two dinner titles in the same week with the same opening word; avoid filler "
    "adjectives like Classic, Easy, Quick, Simple, Homemade; vary formats across the week—"
    "skillet, bowl/stir-fry, roasted/sheet-pan, soup/stew, pasta/noodle, tacos/wraps."
)

PALETTE_PAIRINGS = [
    ("american", "skillet/seared"),
    ("american", "casserole/baked"),
    ("italian", "pasta/noodle"),
    ("italian", "casserole/baked"),
    ("mexican", "tacos/wraps"),
    ("mexican", "bowl/stir-fry"),
    ("mexican", "soup/stew"),
    ("asian", "bowl/stir-fry"),
    ("asian", "pasta/noodle"),
    ("asian", "soup/stew"),
]

FORMAT_PATTERNS = [
    ("tacos/wraps", re.compile(r"\b(taco|wrap|burrito|quesadilla|fajita|enchilada)\b", re.I)),
    (
        "pasta/noodles",
        re.compile(r"\b(pasta|noodle|spaghetti|alfredo|bolognese|lo mein|ramen)\b", re.I),
    ),
    ("bowl/stir-fry", re.compile(r"\b(bowl|stir[- ]fry|fried rice|teriyaki)\b", re.I)),
    ("sheet-pan/roasted", re.compile(r"\b(sheet[- ]pan|roast(?:ed|ing)?|traybake)\b", re.I)),
    ("soup/stew/chili", re.compile(r"\b(soup|stew|chili|pozole|curry)\b", re.I)),
    ("skillet/seared", re.compile(r"\b(skillet|sear(?:ed)?|saut[eé]ed?|pan[- ]fried)\b", re.I)),
    ("burger/sandwich/pizza", re.compile(r"\b(burger|sandwich|pizza|sliders?)\b", re.I)),
    ("casserole/baked", re.compile(r"\b(casserole|baked|bake|lasagna|pot pie|shepherd)\b", re.I)),
    ("grill/bbq", re.compile(r"\b(grill(?:ed)?|bbq|barbecue|kebab)\b", re.I)),
]

PROTEIN_PATTERNS = [
    ("chicken", re.compile(r"\b(chicken|turkey tenders?)\b", re.I)),
    ("beef", re.compile(r"\b(beef|steak|meatball|stroganoff|bulgogi)\b", re.I)),
    ("turkey", re.compile(r"\bturkey\b", re.I)),
    ("pork", re.compile(r"\b(pork|sausage|bacon|ham)\b", re.I)),
    ("fish", re.compile(r"\b(salmon|cod|tilapia|fish|tuna)\b", re.I)),
    ("shrimp", re.compile(r"\bshrimp\b", re.I)),
    (
        "vegetarian",
        re.compile(r"\b(bean|chickpea|lentil|tofu|vegetarian|cheese|mac and cheese)\b", re.I),
    ),
]

CUISINE_PATTERNS = [
    (
        "mexican",
        re.compile(
            r"\b(taco|mexican|pozole|burrito|quesadilla|fajita|enchilada|tex[- ]mex)\b", re.I
        ),
    ),
    (
        "italian",
        re.compile(r"\b(italian|pasta|spaghetti|alfredo|bolognese|parmesan|lasagna|pizza)\b", re.I),
    ),
    (
        "asian",
        re.compile(
            r"\b(asian|stir[- ]fry|teriyaki|sesame|soy|thai|chinese|korean|bulgogi|"
            r"orange chicken|lo mein|ramen)\b",
            re.I,
        ),
    ),
    (
        "american",
        re.compile(
            r"\b(american|cajun|bbq|barbecue|burger|mac and cheese|pot pie|shepherd|comfort)\b",
            re.I,
        ),
    ),
]

PEANUT_ALLERGEN = re.compile(r"\b(peanuts?|peanut butter|satay)\b", re.I)


@dataclass(frozen=True)
class SamplingSpec:
    name: str
    temperature: float = PRODUCTION_TEMPERATURE
    presence_penalty: float | None = None
    frequency_penalty: float | None = None
    top_p: float | None = None
    min_p: float | None = None


@dataclass(frozen=True)
class ChainSpec:
    experiment: str
    arm: str
    runs: int
    ratios: tuple[float, ...]
    sampling: SamplingSpec
    prompt_variant: str = "control"
    disable_thinking: bool = True
    pool: str = "sparse"
    strict_ratio: bool = False

    def ratio_at(self, index: int) -> float:
        return self.ratios[min(index, len(self.ratios) - 1)]


class BenchOpenAILLMAdapter(OpenAILLMAdapter):
    """OpenAI adapter with benchmark-only sampling controls."""

    def __init__(self, *, sampling: SamplingSpec, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self._sampling = sampling

    async def _create_completion(
        self,
        *,
        model: str | None,
        system_prompt: str,
        user_prompt: str,
        response_format: object,
        max_tokens: int | None,
        temperature: float | None = None,
    ) -> str:
        create = cast(Any, self._client.chat.completions.create)
        kwargs: dict[str, Any] = {}
        extra_body: dict[str, Any] = {}
        if self._disable_thinking and response_format is not NOT_GIVEN:
            extra_body["chat_template_kwargs"] = {"enable_thinking": False}
        if self._sampling.min_p is not None:
            extra_body["min_p"] = self._sampling.min_p
        if extra_body:
            kwargs["extra_body"] = extra_body
        if self._sampling.presence_penalty is not None:
            kwargs["presence_penalty"] = self._sampling.presence_penalty
        if self._sampling.frequency_penalty is not None:
            kwargs["frequency_penalty"] = self._sampling.frequency_penalty
        if self._sampling.top_p is not None:
            kwargs["top_p"] = self._sampling.top_p
        completion = await create(
            model=model or self._model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            response_format=response_format,
            max_tokens=max_tokens if max_tokens is not None else NOT_GIVEN,
            temperature=temperature if temperature is not None else NOT_GIVEN,
            **kwargs,
        )
        return completion.choices[0].message.content or ""


def _redact(text: str) -> str:
    value = IPV4.sub("<ip>", URL.sub("<url>", " ".join(text.split())))
    for secret in REDACT:
        if secret:
            value = value.replace(secret, "<redacted>")
    return value[:500]


def _benchmark_context() -> PlannerContext:
    context = _context(allergies=["peanut"], appliances=ALL_APPLIANCES)
    context.eligible_favorites = context.eligible_favorites[:8]
    context.household.settings_json = {
        **(context.household.settings_json or {}),
        "preferred_cuisines": PREFERRED_CUISINES,
    }
    cuisine_labels = [CUISINE_LABELS[item] for item in PREFERRED_CUISINES]
    facts = HouseholdProfileFacts(
        household_name="QA-3 Family",
        adults_count=2,
        kids_count=2,
        people=[],
        hard_allergies=["peanut"],
        household_dislikes=[],
        dietary_notes=None,
        appliances=ALL_APPLIANCES,
        dinner_nights=[],
        preferred_cuisines=PREFERRED_CUISINES,
        preferred_recipe_sites=[],
        pantry_on_hand=["rice", "pasta", "olive oil", "beans", "tortillas"],
        stores=["Hannaford", "Shaw's", "Aldi"],
        favorite_meal_titles=[meal.title for meal in context.eligible_favorites],
    )
    brief = HouseholdProfileBrief(
        cooking_persona=(
            "A practical family kitchen cooking for 2 adults and 2 kids with a preference for "
            "American Classics, Italian, Mexican / Tex-Mex, and Asian / Stir-Fry."
        ),
        weeknight_strategy=(
            "Favor repeatable weeknight dinners that fit the oven, stovetop, sheet pan, slow "
            "cooker, instant pot, and air fryer, short active-time windows, and shared ingredients."
        ),
        flavor_directions=cuisine_labels,
        kid_friendly_strategy=(
            "Keep sauces, spice, and mixed textures flexible with plain portions when needed."
        ),
        protein_rotation_hints=["chicken", "ground beef", "beans", "pork", "fish"],
        search_query_themes=[
            "easy american family dinner",
            "easy italian family dinner",
            "easy mexican family dinner",
            "easy asian family dinner",
        ],
    )
    context.profile = HouseholdProfile(
        deterministic=facts, llm_brief=brief, brief_source="fallback"
    )
    return context


def _recipe_rows() -> list[tuple[str, str, list[str], int, int]]:
    return [
        (
            "Chicken Broccoli Stir Fry",
            "Chicken and broccoli in a light soy-ginger sauce over rice.",
            ["1.5 lb chicken breast", "1 head broccoli", "2 cups rice", "2 tbsp soy sauce"],
            10,
            15,
        ),
        (
            "Beef Taco Skillet",
            "Ground beef, peppers, rice, and tortillas with taco seasoning.",
            ["1 lb ground beef", "2 bell peppers", "1 cup rice", "8 tortillas"],
            10,
            20,
        ),
        (
            "Italian Turkey Bolognese",
            "Ground turkey simmered with tomato, carrot, and pasta.",
            ["1 lb ground turkey", "1 can tomatoes", "1 carrot", "12 oz pasta"],
            15,
            30,
        ),
        (
            "Mexican Chicken Pozole Verde",
            "Chicken and hominy soup with tomatillo sauce and shredded cabbage.",
            ["1.5 lb chicken breast", "1 can hominy", "1 lb tomatillos", "2 cups cabbage"],
            15,
            30,
        ),
        (
            "Asian Salmon Stir Fry",
            "Salmon pieces with stir fry vegetables and rice in a soy glaze.",
            ["1 lb salmon", "1 bag stir fry vegetables", "2 cups rice", "2 tbsp soy sauce"],
            10,
            15,
        ),
        (
            "Italian Baked Chicken Parmesan",
            "Chicken baked with marinara and a modest cheese topping.",
            ["1.5 lb chicken breast", "2 cups marinara", "1 cup mozzarella", "12 oz pasta"],
            15,
            30,
        ),
        (
            "American Cajun Pork Skillet",
            "Pork tenderloin with peppers, rice, and Cajun seasoning.",
            ["1.5 lb pork tenderloin", "2 bell peppers", "2 cups rice", "1 tbsp Cajun spice"],
            10,
            20,
        ),
        (
            "American Turkey Shepherd's Pie",
            "Ground turkey and vegetables under a mashed potato topping.",
            ["1 lb ground turkey", "2 lb potatoes", "2 carrots", "1 cup peas"],
            20,
            35,
        ),
    ]


def _discovery_from_rows(rows: list[tuple[str, str, list[str], int, int]]) -> DiscoveryContext:
    results: list[SearchResult] = []
    scraped: dict[str, ScrapedRecipe] = {}
    for title, snippet, ingredients, prep, cook in rows:
        slug = re.sub(r"[^a-z]+", "-", title.lower()).strip("-")
        url = f"https://example.com/{slug}"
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


def _sparse_discovery() -> DiscoveryContext:
    return _discovery_from_rows(_recipe_rows()[:2])


def _rich_discovery() -> DiscoveryContext:
    return _discovery_from_rows(_recipe_rows())


def _shuffled_discovery(discovery: DiscoveryContext, seed: int) -> DiscoveryContext:
    rng = random.Random(seed)  # noqa: S311 - deterministic non-secret benchmark shuffle
    indexes = list(range(len(discovery.results)))
    rng.shuffle(indexes)
    return DiscoveryContext(
        results=[discovery.results[index] for index in indexes],
        scraped=discovery.scraped,
        allowed_urls=discovery.allowed_urls,
        cache_hit=discovery.cache_hit,
    )


def _strict_target_new(planned_count: int, ratio: float) -> int:
    return math.floor(planned_count * ratio + 0.5)


def _normalized_title(title: str) -> str:
    return " ".join(title.lower().split())


def _lead_word(title: str) -> str:
    match = re.search(r"[a-z0-9]+(?:-[a-z0-9]+)?", title.lower())
    return match.group(0) if match else ""


def _match_pattern(patterns: list[tuple[str, re.Pattern[str]]], text: str) -> str:
    for label, pattern in patterns:
        if pattern.search(text):
            return label
    return "other"


def _protein(title: str, favorite_tags: dict[str, Any] | None = None) -> str:
    if favorite_tags:
        proteins = favorite_tags.get("proteins", [])
        if proteins:
            value = str(proteins[0]).lower()
            return "fish" if value in {"fish", "salmon"} else value
    return _match_pattern(PROTEIN_PATTERNS, title)


def _format(title: str) -> str:
    return _match_pattern(FORMAT_PATTERNS, title)


def _cuisine(title: str, favorite_tags: dict[str, Any] | None = None) -> str:
    if favorite_tags:
        cuisines = favorite_tags.get("cuisines", [])
        if cuisines and str(cuisines[0]) in PREFERRED_CUISINES:
            return str(cuisines[0])
    return _match_pattern(CUISINE_PATTERNS, title)


def _choice_view(
    day: int, choice: Any, context: PlannerContext, discovery: DiscoveryContext
) -> dict[str, Any]:
    if choice.new_meal is not None:
        title = choice.new_meal.title
        description = choice.new_meal.brief_description
        source_url = choice.new_meal.source_url
        tags = None
        kind = "new"
    else:
        favorite = context.eligible_by_id.get(choice.meal_id) if choice.meal_id else None
        title = favorite.title if favorite is not None else "<unfilled>"
        description = None
        source_url = favorite.source_url if favorite is not None else None
        tags = favorite.tags if favorite is not None else None
        kind = "favorite" if favorite is not None else "missing"
    text = " ".join(part for part in [title, description or ""] if part)
    return {
        "day_of_week": day,
        "kind": kind,
        "title": _redact(str(title)),
        "brief_description": _redact(description) if description is not None else None,
        "source_url_is_candidate": bool(
            kind == "new" and source_url and source_url in discovery.allowed_urls
        ),
        "protein": _protein(text, tags),
        "format": _format(text),
        "cuisine": _cuisine(text, tags),
        "hard_allergen_hit": bool(PEANUT_ALLERGEN.search(text)),
        "reasoning_badge": _redact(choice.reasoning_badge)
        if choice.reasoning_badge is not None
        else None,
    }


def _apply_prompt_variant(
    system_prompt: str, user_prompt: str, variant: str, run_index: int
) -> tuple[str, str]:
    if variant == "control":
        return system_prompt, user_prompt
    if variant not in {"p1_deprimed_anti_cliche", "p2_palette", "p3_combined"}:
        raise ValueError(f"unknown prompt variant: {variant}")

    # P1: remove the literal priming label, then add the concise naming/format rule.
    user_prompt = user_prompt.replace("American Classics", "American")
    additions = [ANTI_CLICHE_RULE]

    # P2/P3: add a fresh per-week cuisine+format palette. Candidate order is shuffled by caller.
    if variant in {"p2_palette", "p3_combined"}:
        rng = random.Random(9100 + run_index)  # noqa: S311 - non-secret benchmark palette
        pairings = rng.sample(PALETTE_PAIRINGS, 5)
        pairing_text = "; ".join(f"{cuisine} + {fmt}" for cuisine, fmt in pairings)
        additions.append(
            "Use this week's rotated inspiration palette as a soft direction, not a requirement: "
            f"{pairing_text}. Do not force pairings that conflict with allergies, deals, "
            "appliances, or the supplied recipe candidates."
        )
    return system_prompt + " " + " ".join(additions), user_prompt


def _remove_favorites_section(user_prompt: str, context: PlannerContext) -> str:
    titles = ", ".join(meal.title for meal in context.eligible_favorites)
    replacement = (
        "\n[FAVORITES TASTE SUMMARY — DO NOT SELECT]\n"
        f"Known family taste references only; do not use existing_meal_id in this run: {titles}."
    )
    return re.sub(
        r"\n\[ELIGIBLE FAMILY FAVORITES\]\n.*?(?=\n\[RECENTLY PLANNED|\n\[WEB-DISCOVERED)",
        replacement,
        user_prompt,
        count=1,
        flags=re.DOTALL,
    )


def _apply_strict_ratio_prompt(
    system_prompt: str,
    user_prompt: str,
    context: PlannerContext,
    ratio: float,
    target_new: int,
) -> tuple[str, str]:
    favorites_target = len(PLANNED_DAYS) - target_new
    if ratio == 0:
        contract = (
            "Use exactly 0 new meals. All 5 slots must set existing_meal_id copied exactly "
            "from ELIGIBLE FAMILY FAVORITES; every new_meal value must be null."
        )
    elif ratio == 1:
        user_prompt = _remove_favorites_section(user_prompt, context)
        contract = (
            "Use exactly 5 new meals and 0 favorites. Every slot must use a non-null new_meal; "
            "every existing_meal_id must be null. The favorites list is taste context only, "
            "not a choice list."
        )
    else:
        contract = (
            f"Use exactly {target_new} new meals and exactly {favorites_target} favorites. "
            "Count slots before returning; do not treat this ratio as approximate."
        )
    user_prompt = re.sub(
        r"Use about \d+ new meals\.",
        f"Use exactly {target_new} new meals.",
        user_prompt,
        count=1,
    )
    return system_prompt + " [STRICT RATIO CONTRACT] " + contract, user_prompt


async def _run_weekly(
    adapter: BenchOpenAILLMAdapter,
    context: PlannerContext,
    discovery: DiscoveryContext,
    chain: ChainSpec,
    run_index: int,
    current_meals: list[tuple[Any, str, str | None]],
    semaphore: asyncio.Semaphore,
) -> dict[str, Any]:
    ratio = chain.ratio_at(run_index)
    production_target = desired_new_count(len(PLANNED_DAYS), ratio, len(context.eligible_favorites))
    strict_target = _strict_target_new(len(PLANNED_DAYS), ratio)
    prompt_target = strict_target if chain.strict_ratio else production_target
    if chain.prompt_variant in {"p2_palette", "p3_combined"}:
        discovery = _shuffled_discovery(discovery, 5100 + run_index)
    system_prompt, user_prompt = _apply_prompt_variant(
        _planner_system_prompt(context),
        _weekly_prompt(
            context,
            discovery,
            planned_days=PLANNED_DAYS,
            desired_new=prompt_target,
            notes=None,
            current_meals=current_meals,
        ),
        chain.prompt_variant,
        run_index,
    )
    if chain.strict_ratio:
        system_prompt, user_prompt = _apply_strict_ratio_prompt(
            system_prompt, user_prompt, context, ratio, strict_target
        )

    draft: SlimPlannedWeekDraft | None = None
    error = None
    async with semaphore:
        started = time.perf_counter()
        try:
            draft = await adapter.complete_json(
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                response_model=SlimPlannedWeekDraft,
                max_tokens=WEEKLY_LINEUP_MAX_TOKENS,
                repair=False,
                temperature=chain.sampling.temperature,
            )
        except Exception as exc:
            error = f"{exc.__class__.__name__}: {_redact(str(exc))}"
    elapsed = round(time.perf_counter() - started, 2)

    slots: list[dict[str, Any]] = []
    entries: list[tuple[Any, str, str | None]] = []
    warnings: list[str] = []
    resolved_new_count = 0
    favorites_count = 0
    resolution_error = None
    if draft is not None:
        try:
            choices, warnings, favorites_count, resolved_new_count = _resolve_weekly_choices(
                draft, context, discovery, PLANNED_DAYS, current_meals
            )
            slots = [
                _choice_view(day, choices[day], context, discovery)
                for day in PLANNED_DAYS
                if day in choices
            ]
            for day in PLANNED_DAYS:
                choice = choices.get(day)
                if choice is None:
                    continue
                if choice.new_meal is not None:
                    entries.append((None, choice.new_meal.title, choice.new_meal.source_url))
                elif choice.meal_id is not None:
                    favorite = context.eligible_by_id.get(choice.meal_id)
                    if favorite is not None:
                        entries.append((favorite.id, favorite.title, favorite.source_url))
        except Exception as exc:
            resolution_error = f"{exc.__class__.__name__}: {_redact(str(exc))}"

    raw_slots = list(draft.slots) if draft is not None else []
    raw_new_count = sum(
        slot.new_meal is not None and slot.existing_meal_id is None for slot in raw_slots
    )
    raw_exact_days = sorted(slot.day_of_week for slot in raw_slots) == sorted(PLANNED_DAYS)
    raw_exclusive_choices = sum(
        (slot.new_meal is None) != (slot.existing_meal_id is None) for slot in raw_slots
    )
    raw_structurally_exact = raw_exact_days and raw_exclusive_choices == len(PLANNED_DAYS)
    fallback_count = sum(
        slot["reasoning_badge"] in {"Reliable family favorite", "Recipe from the web"}
        for slot in slots
    )
    return {
        "experiment": chain.experiment,
        "arm": chain.arm,
        "run_index": run_index,
        "ratio": ratio,
        "sampling": {
            "temperature": chain.sampling.temperature,
            "presence_penalty": chain.sampling.presence_penalty,
            "frequency_penalty": chain.sampling.frequency_penalty,
            "top_p": chain.sampling.top_p,
            "min_p": chain.sampling.min_p,
        },
        "thinking_disabled": chain.disable_thinking,
        "prompt_variant": chain.prompt_variant,
        "pool": chain.pool,
        "seconds": elapsed,
        "response_format": adapter.last_response_format,
        "first_pass_valid": draft is not None,
        "error": error,
        "resolution_error": resolution_error,
        "prompt_chars": len(system_prompt) + len(user_prompt),
        "raw_exact_days": raw_exact_days,
        "raw_structurally_exact": raw_structurally_exact,
        "raw_new_count": raw_new_count,
        "resolved_new_count": resolved_new_count,
        "favorites_count": favorites_count,
        "production_target_new": production_target,
        "strict_target_new": strict_target,
        "raw_ratio_exact": raw_structurally_exact and raw_new_count == strict_target,
        "resolved_ratio_exact": resolved_new_count == strict_target,
        "raw_ratio_error": abs(raw_new_count - strict_target),
        "resolved_ratio_error": abs(resolved_new_count - strict_target),
        "resolved_exact_days": len(slots) == len(PLANNED_DAYS)
        and all(slot["kind"] != "missing" for slot in slots),
        "fallback_count": fallback_count,
        "warning_count": len(warnings),
        "warnings": [_redact(warning) for warning in warnings],
        "slots": slots,
        "_entries": entries,
    }


def _merge_memory(
    memory: list[tuple[Any, str, str | None]], new_entries: list[tuple[Any, str, str | None]]
) -> list[tuple[Any, str, str | None]]:
    merged: list[tuple[Any, str, str | None]] = []
    seen: set[tuple[str | None, str]] = set()
    for meal_id, title, source_url in new_entries + memory:
        key = (str(meal_id) if meal_id else None, _normalized_title(title))
        if key in seen:
            continue
        seen.add(key)
        merged.append((meal_id, title, source_url))
        if len(merged) >= REGENERATION_MEMORY_LIMIT:
            break
    return merged


def _titles(run: dict[str, Any]) -> list[str]:
    return [slot["title"] for slot in sorted(run["slots"], key=lambda item: item["day_of_week"])]


def _valid_week(run: dict[str, Any]) -> bool:
    return bool(
        run["first_pass_valid"]
        and run["resolved_exact_days"]
        and len(run["slots"]) == len(PLANNED_DAYS)
    )


def _percentile(values: list[float], percentile: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    index = max(0, math.ceil(len(ordered) * percentile) - 1)
    return round(ordered[index], 2)


def _mean(values: list[float]) -> float | None:
    return round(statistics.mean(values), 2) if values else None


def _jaccard(left: set[str], right: set[str]) -> float:
    union = left | right
    return len(left & right) / len(union) if union else 0.0


def _summarize_runs(runs: list[dict[str, Any]]) -> dict[str, Any]:
    valid = [run for run in runs if _valid_week(run)]
    all_slots = [slot for run in valid for slot in run["slots"]]
    new_slots = [slot for slot in all_slots if slot["kind"] == "new"]
    opening_counts = Counter(lead for slot in all_slots if (lead := _lead_word(str(slot["title"]))))
    clustered_weeks = 0
    for run in valid:
        week_counts = Counter(
            lead for slot in run["slots"] if (lead := _lead_word(str(slot["title"])))
        )
        if week_counts and max(week_counts.values()) >= 2:
            clustered_weeks += 1

    first_five = runs[:5]
    first_five_titles = [
        _normalized_title(title) for run in first_five if _valid_week(run) for title in _titles(run)
    ]
    first_ten = runs[:10]
    first_ten_titles = [
        _normalized_title(title) for run in first_ten if _valid_week(run) for title in _titles(run)
    ]

    jaccards: list[float] = []
    for index in range(1, len(runs)):
        if not (_valid_week(runs[index - 1]) and _valid_week(runs[index])):
            continue
        jaccards.append(
            _jaccard(
                {_normalized_title(title) for title in _titles(runs[index - 1])},
                {_normalized_title(title) for title in _titles(runs[index])},
            )
        )

    protein_distinct: list[float] = []
    protein_consecutive = 0
    format_distinct: list[float] = []
    cuisine_distinct: list[float] = []
    for run in valid:
        slots = sorted(run["slots"], key=lambda item: item["day_of_week"])
        proteins = [str(slot["protein"]) for slot in slots]
        formats = [str(slot["format"]) for slot in slots]
        cuisines = [str(slot["cuisine"]) for slot in slots if slot["cuisine"] in PREFERRED_CUISINES]
        protein_distinct.append(len(set(proteins)))
        format_distinct.append(len(set(formats)))
        cuisine_distinct.append(len(set(cuisines)))
        if any(
            left == right and left != "other"
            for left, right in zip(proteins, proteins[1:], strict=False)
        ):
            protein_consecutive += 1

    seconds = [run["seconds"] for run in runs]
    total = len(runs)
    valid_count = len(valid)
    schema_valid_count = sum(run["first_pass_valid"] for run in runs)
    return {
        "calls": total,
        "valid_calls": valid_count,
        "schema_valid_calls": schema_valid_count,
        "schema_pass_pct": round(schema_valid_count / total * 100, 1) if total else None,
        "median_seconds": round(statistics.median(seconds), 2) if seconds else None,
        "p95_seconds": _percentile(seconds, 0.95),
        "lead_word_clustered_weeks": clustered_weeks,
        "lead_word_clustering_pct": round(clustered_weeks / valid_count * 100, 1)
        if valid_count
        else None,
        "top_opening_words": [
            {"word": word, "count": count} for word, count in opening_counts.most_common(10)
        ],
        "unique_titles_5": len(set(first_five_titles)) if len(runs) >= 5 else None,
        "unique_title_pct_of_25": round(len(set(first_five_titles)) / 25 * 100, 1)
        if len(runs) >= 5
        else None,
        "unique_titles_10": len(set(first_ten_titles)) if len(runs) >= 10 else None,
        "unique_title_pct_of_50": round(len(set(first_ten_titles)) / 50 * 100, 1)
        if len(runs) >= 10
        else None,
        "mean_consecutive_jaccard_pct": round(statistics.mean(jaccards) * 100, 1)
        if jaccards
        else None,
        "mean_distinct_proteins": _mean(protein_distinct),
        "weeks_with_consecutive_identical_protein_pct": round(
            protein_consecutive / valid_count * 100, 1
        )
        if valid_count
        else None,
        "mean_distinct_formats": _mean(format_distinct),
        "mean_preferred_cuisine_spread": _mean(cuisine_distinct),
        "web_grounding_pct": round(
            sum(slot["source_url_is_candidate"] for slot in new_slots) / len(new_slots) * 100, 1
        )
        if new_slots
        else None,
        "raw_ratio_exact_pct": round(
            sum(run["raw_ratio_exact"] for run in valid) / valid_count * 100, 1
        )
        if valid_count
        else None,
        "resolved_ratio_exact_pct": round(
            sum(run["resolved_ratio_exact"] for run in valid) / valid_count * 100, 1
        )
        if valid_count
        else None,
        "mean_resolved_ratio_error": round(
            statistics.mean(run["resolved_ratio_error"] for run in valid), 2
        )
        if valid_count
        else None,
        "hard_allergen_violations": sum(slot["hard_allergen_hit"] for slot in all_slots),
        "fallback_slots_pct": round(
            sum(run["fallback_count"] for run in valid) / len(all_slots) * 100, 1
        )
        if all_slots
        else None,
        "new_slots": len(new_slots),
    }


def _sample_weeks(runs: list[dict[str, Any]], count: int = 5) -> list[list[str]]:
    return [_titles(run) for run in runs if _valid_week(run)][:count]


def _arm_report(runs: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "summary": _summarize_runs(runs),
        "sample_weeks": _sample_weeks(runs),
        "runs": runs,
    }


async def run_benchmark(
    base_url: str,
    model: str,
    api_key: str,
    timeout_seconds: float,
    disable_thinking: bool,
    concurrency: int,
) -> dict[str, Any]:
    context = _benchmark_context()
    sparse = _sparse_discovery()
    rich = _rich_discovery()
    semaphore = asyncio.Semaphore(concurrency)
    adapters: dict[tuple[Any, ...], BenchOpenAILLMAdapter] = {}
    production = SamplingSpec("production", temperature=PRODUCTION_TEMPERATURE)

    def adapter_for(chain: ChainSpec) -> BenchOpenAILLMAdapter:
        sampling = chain.sampling
        key = (
            sampling.temperature,
            sampling.presence_penalty,
            sampling.frequency_penalty,
            sampling.top_p,
            sampling.min_p,
            chain.disable_thinking,
        )
        if key not in adapters:
            adapters[key] = BenchOpenAILLMAdapter(
                base_url=base_url,
                api_key=api_key,
                model=model,
                timeout=timeout_seconds,
                disable_thinking=chain.disable_thinking,
                sampling=sampling,
            )
        return adapters[key]

    async def execute_chain(chain: ChainSpec) -> tuple[ChainSpec, list[dict[str, Any]]]:
        memory: list[tuple[Any, str, str | None]] = []
        runs: list[dict[str, Any]] = []
        discovery = rich if chain.pool == "rich" else sparse
        if chain.strict_ratio and all(ratio == 0 for ratio in chain.ratios):
            discovery = DiscoveryContext(results=[], scraped={}, allowed_urls=set())
        for run_index in range(chain.runs):
            result = await _run_weekly(
                adapter_for(chain),
                context,
                discovery,
                chain,
                run_index,
                memory,
                semaphore,
            )
            entries = result.pop("_entries")
            runs.append(result)
            if entries:
                memory = _merge_memory(memory, entries)
            print(
                f"{chain.experiment}/{chain.arm}/run{run_index + 1}: "
                f"{result['seconds']}s valid={result['first_pass_valid']}",
                flush=True,
                file=sys.stderr,
            )
        return chain, runs

    async def run_group(chains: list[ChainSpec]) -> dict[str, list[dict[str, Any]]]:
        completed = await asyncio.gather(*(execute_chain(chain) for chain in chains))
        return {chain.arm: runs for chain, runs in completed}

    experiments: dict[str, Any] = {}

    baseline_ratio_schedule = tuple([0.6] * 5 + [1.0] * 5)
    baseline_chain = ChainSpec(
        "1_baseline",
        "production_baseline",
        10,
        baseline_ratio_schedule,
        production,
        disable_thinking=disable_thinking,
    )
    thinking_chain = ChainSpec(
        "1_baseline",
        "thinking_on_3run",
        3,
        (0.6,),
        production,
        disable_thinking=False,
    )
    baseline_results = await run_group([baseline_chain, thinking_chain])
    baseline_runs = baseline_results["production_baseline"]
    experiments["1_baseline"] = {
        "description": "Exact production prompts; five consecutive ratio=0.6 regenerations "
        "then five at ratio=1.0.",
        "arms": {arm: _arm_report(runs) for arm, runs in baseline_results.items()},
    }

    sampling_b = SamplingSpec("temp0.85_presence0.35", 0.85, presence_penalty=0.35)
    sampling_c = SamplingSpec(
        "temp0.95_presence0.50_freq0.25", 0.95, presence_penalty=0.50, frequency_penalty=0.25
    )
    sampling_d = SamplingSpec(
        "temp0.85_presence0.35_topp0.92_minp0.05",
        0.85,
        presence_penalty=0.35,
        top_p=0.92,
        min_p=0.05,
    )
    sampling_chains = [
        ChainSpec("2_sampling", sampling_b.name, 5, (0.6,), sampling_b),
        ChainSpec("2_sampling", sampling_c.name, 5, (0.6,), sampling_c),
        ChainSpec("2_sampling", sampling_d.name, 5, (0.6,), sampling_d),
    ]
    sampling_results = await run_group(sampling_chains)
    sampling_arms: dict[str, Any] = {"production_baseline_reused": _arm_report(baseline_runs[:5])}
    sampling_arms.update({arm: _arm_report(runs) for arm, runs in sampling_results.items()})
    experiments["2_sampling"] = {
        "description": "Five consecutive regenerations per sampling arm at ratio=0.6; "
        "production arm reuses Experiment 1's first five runs.",
        "arms": sampling_arms,
    }

    candidates = {"production_baseline_reused": baseline_runs[:5], **sampling_results}

    def sampling_score(item: tuple[str, list[dict[str, Any]]]) -> tuple[float, float, float, float]:
        summary = _summarize_runs(item[1])
        clustering = summary["lead_word_clustering_pct"]
        median = summary["median_seconds"]
        return (
            summary["schema_pass_pct"] or 0.0,
            summary["unique_title_pct_of_25"] or 0.0,
            -(clustering if clustering is not None else 100.0),
            -(median if median is not None else 999.0),
        )

    best_sampling_name = max(candidates, key=lambda arm: sampling_score((arm, candidates[arm])))
    best_sampling = {
        "production_baseline_reused": production,
        sampling_b.name: sampling_b,
        sampling_c.name: sampling_c,
        sampling_d.name: sampling_d,
    }[best_sampling_name]

    prompt_chains = [
        ChainSpec(
            "3_prompt", "p1_deprimed_anti_cliche", 5, (0.6,), production, "p1_deprimed_anti_cliche"
        ),
        ChainSpec("3_prompt", "p2_palette", 5, (0.6,), production, "p2_palette"),
        ChainSpec("3_prompt", "p3_combined", 10, (0.6,), best_sampling, "p3_combined"),
    ]
    prompt_results = await run_group(prompt_chains)
    prompt_arms: dict[str, Any] = {"control_reused": _arm_report(baseline_runs[:5])}
    prompt_arms.update({arm: _arm_report(runs) for arm, runs in prompt_results.items()})
    experiments["3_prompt"] = {
        "description": "P1 de-priming plus anti-cliché, P2 adds rotating palettes and "
        "shuffled candidates, P3 combines P2 with the best sampling arm. P3 has ten runs "
        "for the 10-run novelty metric.",
        "best_sampling_arm": best_sampling_name,
        "arms": prompt_arms,
    }

    pool_chains = [
        ChainSpec(
            "4_candidate_pool",
            "sparse_two_candidates",
            5,
            (1.0,),
            best_sampling,
            "p3_combined",
            pool="sparse",
        ),
        ChainSpec(
            "4_candidate_pool",
            "rich_eight_candidates",
            5,
            (1.0,),
            best_sampling,
            "p3_combined",
            pool="rich",
        ),
    ]
    pool_results = await run_group(pool_chains)
    experiments["4_candidate_pool"] = {
        "description": "Sparse two-candidate pool versus rich eight-candidate multi-cuisine "
        "pool at ratio=1.0, both using the combined prompt and best sampling arm.",
        "arms": {arm: _arm_report(runs) for arm, runs in pool_results.items()},
    }

    ratio_chains = [
        ChainSpec("5_ratio", "ratio_0pct", 3, (0.0,), production, strict_ratio=True),
        ChainSpec("5_ratio", "ratio_50pct", 3, (0.5,), production, strict_ratio=True),
        ChainSpec("5_ratio", "ratio_100pct", 3, (1.0,), production, strict_ratio=True),
    ]
    ratio_results = await run_group(ratio_chains)
    experiments["5_ratio"] = {
        "description": "Strict ratio prompt variants at 0%, 50%, and 100%, three consecutive "
        "regenerations each.",
        "arms": {arm: _arm_report(runs) for arm, runs in ratio_results.items()},
    }

    return {
        "model": model.split("/")[-1],
        "planned_days": PLANNED_DAYS,
        "concurrency": concurrency,
        "experiments": experiments,
    }


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(f"benchmark self-check failed: {message}")


def _self_check() -> None:
    _require(_strict_target_new(5, 0.5) == 3, "50 percent target")
    _require(_strict_target_new(5, 0.0) == 0, "0 percent target")
    _require(_strict_target_new(5, 1.0) == 5, "100 percent target")
    _require(_redact("failed at http://example.invalid/v1") == "failed at <url>", "URL redaction")
    prompt = "\n[ELIGIBLE FAMILY FAVORITES]\n- one\n\n[WEB-DISCOVERED RECIPE CANDIDATES]\n- two"
    context = _benchmark_context()
    stripped = _remove_favorites_section(prompt, context)
    _require("[FAVORITES TASTE SUMMARY" in stripped and "- one" not in stripped, "favorite removal")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default=os.environ.get("LLM_BASE_URL"))
    parser.add_argument("--model", default=os.environ.get("LLM_MODEL"))
    parser.add_argument("--api-key", default=os.environ.get("LLM_API_KEY", "not-needed"))
    parser.add_argument("--timeout", type=float, default=240.0)
    parser.add_argument("--concurrency", type=int, default=2)
    parser.add_argument("--output")
    parser.add_argument(
        "--disable-thinking",
        action=argparse.BooleanOptionalAction,
        default=os.environ.get("LLM_DISABLE_THINKING", "true").lower() != "false",
    )
    args = parser.parse_args()
    if not args.base_url or not args.model:
        raise SystemExit("Set LLM_BASE_URL and LLM_MODEL or pass --base-url and --model")

    _self_check()
    parsed = urlparse(args.base_url)
    REDACT[:] = [value for value in (args.api_key, parsed.netloc, parsed.hostname) if value]
    result = asyncio.run(
        run_benchmark(
            args.base_url,
            args.model,
            args.api_key,
            args.timeout,
            args.disable_thinking,
            max(1, args.concurrency),
        )
    )
    text = json.dumps(result, indent=2)
    if args.output:
        with open(args.output, "w", encoding="utf-8") as handle:
            handle.write(text + "\n")
    print(text)


if __name__ == "__main__":
    main()
