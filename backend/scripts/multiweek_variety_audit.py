"""Opt-in QA-6. From backend run python -m scripts.multiweek_variety_audit --run A (or B).

Requires a migrated, throwaway PostgreSQL 16 database named qa6_audit on a private
Unix socket, APP_ENV=test, LLM_PROVIDER=openai, LLM_DISABLE_THINKING=true and
explicit LLM_BASE_URL / LLM_MODEL. A requires SEARXNG_BASE_URL or --fixture.
Review stdout locally for semantic matches and redact scraped text before publication.
"""

import argparse
import asyncio
import itertools
import json
import logging
import os
import random
import re
import time
import uuid
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from functools import cached_property
from pathlib import Path

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.adapters.llm.base import LLMProvider
from app.adapters.recipes.base import RecipeFetcher, ScrapedRecipe
from app.adapters.recipes.http_fetcher import HttpRecipeFetcher
from app.adapters.search.base import SearchProvider, SearchResult
from app.adapters.search.searxng_adapter import SearXNGSearchAdapter
from app.adapters.search.stub import StubSearchProvider
from app.core.config import get_settings
from app.core.database import SessionLocal, engine
from app.core.deps import AuthContext, get_llm_provider
from app.households.models import Household, HouseholdDaySchedule, HouseholdPerson
from app.households.presets import RECIPE_SITE_CATALOG
from app.households.profile import generate_household_profile
from app.meals.enrichment import enrich_meal_task
from app.meals.models import Meal, MealComponent, MealIngredient
from app.planner import engine as planner
from app.planner.models import MealPlanSlot
from app.planner.schemas import MealPlanGenerateRequest
from app.staples.schemas import canonicalize

SITES = [
    "recipetineats.com",
    "budgetbytes.com",
    "skinnytaste.com",
    "damndelicious.net",
    "thewoksoflife.com",
    "themediterraneandish.com",
    "isabeleats.com",
    "indianhealthyrecipes.com",
]
CUISINES = ["american", "italian", "mexican", "asian", "mediterranean", "indian"]
FAVORITES = [
    ("Chicken Pot Pie", "chicken"),
    ("Beef Lasagna", "beef"),
    ("Pork Carnitas", "pork"),
    ("Salmon Rice Pilaf", "salmon"),
    ("Chickpea Stew", "chickpea"),
]


def emit(**fields: object) -> None:
    print(json.dumps(fields, ensure_ascii=False), flush=True)


def check_environment() -> None:
    settings = get_settings()
    url = engine.url
    socket = url.query.get("host")
    if not (
        settings.app_env == "test"
        and url.drivername == "postgresql+asyncpg"
        and not url.host
        and not url.port
        and url.database == "qa6_audit"
        and set(url.query) == {"host"}
        and isinstance(socket, str)
        and Path(socket).is_absolute()
        and "," not in socket
        and Path(socket).stat().st_mode & 0o077 == 0
        and Path(socket, ".s.PGSQL.5432").is_socket()
    ):
        raise SystemExit("Use only the private QA-6 Unix socket and test database.")
    if not (
        settings.llm_provider == "openai"
        and settings.llm_disable_thinking
        and os.getenv("LLM_MODEL")
        and os.getenv("LLM_BASE_URL")
    ):
        raise SystemExit("Set the live Outpost LLM environment as documented.")
    if set(SITES) - {site.domain for site in RECIPE_SITE_CATALOG}:
        raise SystemExit("QA-6 blog missing from catalog")


async def seed(db: AsyncSession, llm: LLMProvider) -> AuthContext:
    household = Household(
        name="QA household",
        allergies=[],
        allergies_confirmed_at=datetime.now(UTC),
        default_dinners_per_week=5,
        default_new_meal_ratio=1.0,
        settings_json={
            "enable_kid_forks": False,
            "health_focus": "balanced",
            "complete_meals_with_sides": True,
            "preferred_recipe_sites": SITES,
            "preferred_cuisines": CUISINES,
        },
    )
    db.add(household)
    await db.flush()
    for index, role in enumerate(("adult", "adult", "kid", "kid")):
        db.add(
            HouseholdPerson(
                household_id=household.id,
                role=role,
                allergies=[],
                name=f"{role} {index + 1}",
                sort_order=index,
            )
        )
    for day in range(7):
        db.add(
            HouseholdDaySchedule(
                household_id=household.id,
                day_of_week=day,
                default_slot_type="planned_meal" if 1 <= day <= 5 else "skip",
            )
        )
    for title, protein in FAVORITES:
        db.add(
            Meal(
                household_id=household.id,
                title=title,
                status="active",
                tags={"proteins": [protein]},
            )
        )
    await db.flush()
    profile = await generate_household_profile(db, household.id, llm)
    emit(profile=profile.brief_source, min_p=get_settings().llm_min_p)
    if profile.brief_source != "llm":
        raise RuntimeError("Profile synthesis fell back")
    return AuthContext(
        user_id=uuid.uuid4(), household_id=household.id, role="owner", display_name="QA", email=""
    )


# Synthetic discovery cards, six per site in SITES order. Only the stub fetcher
# sees their URLs. Ingredient lists supply the same prompt fields as clean scrapes.
CARDS = [
    [
        ("Honey Garlic Chicken", "chicken thighs, honey, soy sauce, garlic, broccoli"),
        ("Beef Stroganoff", "beef strips, mushrooms, sour cream, egg noodles"),
        ("Thai Green Fish Curry", "cod, green curry paste, coconut milk, beans, rice"),
        ("Italian Sausage Rigatoni", "sausage, rigatoni, crushed tomatoes, basil"),
        ("Lemon Herb Roast Lamb", "lamb chops, lemon, rosemary, potatoes"),
        ("Teriyaki Salmon", "salmon, mirin, soy sauce, brown sugar, rice"),
    ],
    [
        ("Honey Garlic Pork Chops", "pork chops, honey, garlic, soy sauce, green beans"),
        ("Smoky Black Bean Chili", "black beans, chipotle, tomatoes, corn"),
        ("Cajun Chicken Pasta", "chicken, penne, cream, cajun seasoning, peppers"),
        ("Maple Dijon Salmon", "salmon, maple syrup, dijon, asparagus"),
        ("Sesame Ginger Tofu Bowls", "tofu, sesame, ginger, soy sauce, rice"),
        ("American Turkey Burgers", "ground turkey, cheddar, buns, pickles, mustard"),
    ],
    [
        ("Creamy Tuscan Chicken", "chicken, sun dried tomatoes, spinach, cream"),
        ("Buffalo Turkey Meatballs", "turkey, hot sauce, butter, celery, potatoes"),
        ("Balsamic Pork Tenderloin", "pork, balsamic vinegar, thyme, squash"),
        ("Cilantro Lime Shrimp Tacos", "shrimp, tortillas, lime, cilantro, slaw"),
        ("Eggplant Parmigiana", "eggplant, mozzarella, marinara, breadcrumbs"),
        ("American BBQ Beef Sandwiches", "beef, barbecue sauce, buns, cabbage"),
    ],
    [
        ("Garlic Butter Steak Skillet", "steak, butter, garlic, potatoes, parsley"),
        ("Creamy Tuscan Salmon", "salmon, spinach, cream, sun dried tomatoes"),
        ("Chicken Piccata", "chicken, capers, lemon, butter, linguine"),
        ("Cajun Shrimp Pasta", "shrimp, penne, cream, cajun seasoning"),
        ("Basil Pesto Gnocchi", "gnocchi, basil, parmesan, pine nuts, olive oil"),
        ("Sweet Chili Pork Stir Fry", "pork, sweet chili sauce, snap peas, rice"),
    ],
    [
        ("Kung Pao Chicken", "chicken, dried chilies, peanuts, black vinegar, rice"),
        ("Asian Beef and Broccoli", "beef, broccoli, oyster sauce, garlic, rice"),
        ("Mapo Tofu", "tofu, pork, chili bean paste, Sichuan pepper, rice"),
        ("Ginger Scallion Fish", "cod, ginger, scallions, soy sauce, rice"),
        ("Pork Lo Mein", "pork, egg noodles, cabbage, soy sauce, sesame oil"),
        ("Shrimp Fried Rice", "shrimp, eggs, peas, rice, soy sauce"),
    ],
    [
        ("Chicken Shawarma Bowls", "chicken, cumin, turmeric, tahini, rice"),
        ("Mediterranean Chickpea Stew", "chickpeas, tomatoes, kale, cumin, feta"),
        ("Lemon Garlic Cod", "cod, lemon, garlic, parsley, couscous"),
        ("Lamb Souvlaki", "lamb, oregano, lemon, pita, yogurt"),
        ("Greek Beef Stuffed Peppers", "beef, peppers, rice, dill, feta"),
        ("Shrimp Orzo Skillet", "shrimp, orzo, tomatoes, olives, feta"),
    ],
    [
        ("Pork Carnitas Tacos", "pork shoulder, orange, cumin, tortillas"),
        ("Cilantro Lime Chicken", "chicken, cilantro, lime, garlic, rice"),
        ("Mexican Beef Enchiladas", "beef, red chile sauce, tortillas, cheese"),
        ("Chipotle Shrimp Bowls", "shrimp, chipotle, corn, avocado, rice"),
        ("Steak Fajitas", "steak, peppers, onions, cumin, tortillas"),
        ("Black Bean Tostadas", "black beans, tostadas, avocado, salsa"),
    ],
    [
        ("Chicken Tikka Masala", "chicken, yogurt, garam masala, tomatoes, cream"),
        ("Indian Chickpea Masala", "chickpeas, coriander, cumin, tomato, rice"),
        ("Butter Paneer", "paneer, butter, fenugreek, tomato, cream"),
        ("Coconut Fish Curry", "cod, coconut milk, mustard seeds, curry leaves"),
        ("Lamb Biryani", "lamb, basmati rice, cardamom, saffron, yogurt"),
        ("Red Lentil Dal", "lentils, turmeric, cumin, ghee, rice"),
    ],
]


class Catalog:
    def __init__(self) -> None:
        self.recipes = {}
        for domain, cards in zip(SITES, CARDS, strict=True):
            for index, (title, ingredients) in enumerate(cards):
                url = f"https://{domain}/qa6/{index}"
                self.recipes[url] = ScrapedRecipe(
                    url=url, title=title, raw_ingredients=ingredients.split(", ")
                )

    async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]:
        sites = set(re.findall(r"site:([\w.-]+)", query))
        words = set(re.findall("[a-z]+", query.lower()))
        candidates = [
            SearchResult(
                title=recipe.title or "", url=url, snippet=", ".join(recipe.raw_ingredients)
            )
            for url, recipe in self.recipes.items()
            if not sites or planner.normalize_domain(url) in sites
        ]

        def rank(row: SearchResult) -> tuple[int, int]:
            title = set(row.title.lower().split())
            ingredients = set(re.findall("[a-z]+", row.snippet.lower()))
            return len(words & title), len(words & ingredients)

        # Break relevance ties reproducibly without favoring the first listed blogs.
        random.Random(query).shuffle(candidates)  # noqa: S311
        return sorted(candidates, key=rank, reverse=True)[:max_results]

    async def fetch(self, url: str) -> ScrapedRecipe:
        return self.recipes[url]


class QueryLog:
    def __init__(self, provider: SearchProvider) -> None:
        self.provider = provider
        self.queries: dict[str, list[str | None] | None] = {}

    async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]:
        self.queries[query] = None
        rows = await self.provider.search(query, max_results=max_results)
        self.queries[query] = [planner.normalize_domain(row.url) for row in rows]
        return rows


@dataclass
class Dinner:
    week: int
    day: int
    meal_id: uuid.UUID
    title: str
    description: str
    url: str

    @property
    def label(self) -> str:
        return f"W{self.week}-{planner.DAY_NAMES[self.day][:3]}"

    @cached_property
    def flavors(self) -> set[str]:
        return flavor_profile_signature(self.title, self.description)

    @cached_property
    def lead(self) -> str | None:
        word = re.search(r"[a-z]+", self.title.lower())
        return word.group() if word else None

    @cached_property
    def signature(self) -> planner.MealSimilaritySignature:
        return planner._meal_similarity_signature(self.title)

    @property
    def protein(self) -> str | None:
        return self.signature.protein

    @cached_property
    def format(self) -> str | None:
        if re.search(r"\bsheet[- ]pan\b", f"{self.title} {self.description}", re.I):
            return "sheet_pan"
        return self.signature.archetype


async def lineup(db: AsyncSession, ctx: AuthContext, plan_id: uuid.UUID, week: int) -> list[Dinner]:
    rows = await db.execute(
        select(MealPlanSlot, Meal)
        .outerjoin(
            Meal, (Meal.id == MealPlanSlot.meal_id) & (Meal.household_id == ctx.household_id)
        )
        .where(
            MealPlanSlot.household_id == ctx.household_id,
            MealPlanSlot.meal_plan_id == plan_id,
            MealPlanSlot.meal_period == "dinner",
        )
        .order_by(MealPlanSlot.day_of_week)
    )
    dinners = []
    for slot, meal in rows:
        if meal is None:
            emit(day=slot.day_of_week, slot=slot.slot_type, dropped=1 <= slot.day_of_week <= 5)
            continue
        description = (meal.raw_input or "").partition("Description: ")[2].partition("\n")[0]
        dinner = Dinner(
            week,
            slot.day_of_week,
            meal.id,
            meal.title,
            description,
            planner._canonical_url_key(meal.source_url),
        )
        dinners.append(dinner)
        emit(
            slot=dinner.label,
            title=meal.title,
            brief=description,
            status=meal.status,
            domain=planner.normalize_domain(dinner.url),
            kid=slot.custom_kid_notes is not None or meal.kid_variation_notes is not None,
        )
    return dinners


async def inspect_recipe(household_id: uuid.UUID, meal_id: uuid.UUID) -> None:
    async with SessionLocal() as db:
        meal = (
            await db.scalars(
                select(Meal).where(Meal.household_id == household_id, Meal.id == meal_id)
            )
        ).one()
        ingredients = await db.scalars(
            select(MealIngredient.canonical_name).where(
                MealIngredient.household_id == household_id, MealIngredient.meal_id == meal_id
            )
        )
        components = await db.scalars(
            select(MealComponent)
            .where(MealComponent.household_id == household_id, MealComponent.meal_id == meal_id)
            .order_by(MealComponent.sort_order)
        )
        emit(
            enriched=meal.title,
            status=meal.enrichment_status,
            kid=meal.kid_variation_notes is not None,
            ingredients=list(ingredients),
            steps=[(c.name, c.instructions) for c in components],
        )


async def audit(run: str, fixture: bool) -> None:
    llm = get_llm_provider()
    fetcher: RecipeFetcher = HttpRecipeFetcher()
    provider: SearchProvider
    if run == "B":
        provider = StubSearchProvider(results=[])
        mode = "empty"
    elif fixture:
        catalog = Catalog()
        provider = fetcher = catalog
        mode = "curated_8blog_fixture"
    else:
        provider = SearXNGSearchAdapter(os.environ["SEARXNG_BASE_URL"])
        mode = "live_searxng"
    emit(run=run, mode=mode)
    dinners: list[Dinner] = []
    async with SessionLocal() as db:
        if not await db.scalar(
            text(
                "SELECT inet_server_addr() IS NULL AND current_database() = 'qa6_audit' "
                "AND current_setting('server_version_num')::int / 10000 = 16"
            )
        ):
            raise RuntimeError("Expected local PostgreSQL 16")
        ctx = await seed(db, llm)
        weeks = 6 if run == "A" else 4
        for week in range(1, weeks + 1):
            # Seven days exceed both transient TTLs. Keep all persisted plan history.
            planner.clear_regeneration_history()
            planner.clear_discovery_cache()
            start = date(2027, 1, 3) + timedelta(weeks=week - 1)
            search = QueryLog(provider)
            before = time.perf_counter()
            plan, pending = await planner.generate_plan(
                db, ctx, llm, search, fetcher, MealPlanGenerateRequest(week_start_date=start)
            )
            emit(
                week=week,
                start=str(plan.week_start_date),
                seconds=round(time.perf_counter() - before, 3),
                queries=search.queries,
                new=plan.generation_summary["new_meals_count"],
                favorites=plan.generation_summary["favorites_count"],
            )
            dinners.extend(await lineup(db, ctx, plan.id, week))
            await db.commit()
            if run == "A" and week <= 2:
                for meal_id, skip_fetch, image in pending:
                    await enrich_meal_task(
                        meal_id,
                        ctx.household_id,
                        SessionLocal,
                        llm,
                        fetcher,
                        skip_url_fetch=skip_fetch,
                        search_provider=provider,
                        scraped_image_url=image,
                    )
                    await inspect_recipe(ctx.household_id, meal_id)
    review(dinners)
    if {(d.week, d.day) for d in dinners} != set(
        itertools.product(range(1, weeks + 1), range(1, 6))
    ):
        raise SystemExit("Incomplete weeknight coverage. See the slot log before grading.")


# Multiple matches matter, e.g. a Tuscan entree can also advertise garlic butter.
FLAVORS = {
    "honey_garlic": "honey garlic|garlic honey",
    "garlic_butter": "garlic butter|butter garlic",
    "creamy_tuscan": "creamy tuscan|tuscan cream|marry me",
    "lemon_herb": "lemon herbs?|herb lemon|lemon (?:dill|rosemary|thyme)",
    "lemon_garlic": "lemon garlic|garlic lemon",
    "teriyaki": "teriyaki",
    "sweet_chili": "sweet chill?i",
    "sesame_ginger": "sesame ginger|ginger sesame",
    "maple_dijon": "maple dijon|dijon maple",
    "balsamic": "balsamic",
    "cajun": "cajun",
    "pesto": "pesto",
    "alfredo": "alfredo",
    "garlic_parmesan": "garlic parm(?:esan)?|parmesan garlic",
    "cilantro_lime": "cilantro lime|lime cilantro",
    "chipotle": "chipotle",
    "chimichurri": "chimichurri",
    "bbq": "bbq|barbe[qc]ued?",
    "buffalo": "buffalo",
    "tikka_masala": "tikka masala",
    "butter_curry": "butter (?:chicken|paneer|curry)|makhani",
    "green_curry": "green curry",
    "red_curry": "red curry",
    "fajita": "fajitas?",
    "piccata": "piccata",
    "marsala": "marsala",
    "scampi": "scampi",
    "parmigiana": "parmigiana|(?:chicken|eggplant|veal) parmesan",
    "orange_glaze": "orange (?:glazed?|chicken|beef|sauce)|orange soy",
    "kung_pao": "kung pao",
    "general_tso": "general tso",
    "bulgogi": "bulgogi",
    "shawarma": "shawarma",
    "souvlaki": "souvlaki",
    "taco_seasoned": "taco (?:season\\w*|spic\\w*)",
    "peanut_sauce": "peanut sauce|satay",
    "honey_mustard": "honey (?:mustard|dijon)",
    "honey_soy": "honey soy|soy honey",
    "ginger_soy": "ginger soy|soy ginger",
    "carnitas": "carnitas",
    "coconut_curry": "coconut curry",
}


def flavor_profile_signature(title: str, description: str) -> set[str]:
    parts = [re.sub(r"[^a-z]+", " ", value.lower()) for value in (title, description)]
    return {
        label
        for label, pattern in FLAVORS.items()
        if any(re.search(rf"\b(?:{pattern})\b", part) for part in parts)
    }


def review(dinners: list[Dinner]) -> None:
    """Print deterministic leads. Adjudicate against the briefs and recipes before grading."""
    for dinner in dinners:
        emit(
            slot=dinner.label,
            flavors=sorted(dinner.flavors),
            protein=dinner.protein,
            format=dinner.format,
        )
        if dinner.lead in {"classic", "easy", "quick", "simple"}:
            emit(tier=4, slot=dinner.label, filler=dinner.lead)
        if planner._is_non_dinner_candidate(dinner.title, dinner.url):
            emit(tier=4, slot=dinner.label, non_dinner=True)

    for first, second in itertools.combinations(dinners, 2):
        pair = [first.label, second.label]
        same_id = first.meal_id == second.meal_id
        same_title = canonicalize(first.title) == canonicalize(second.title)
        same_url = bool(first.url and first.url == second.url)
        if same_id or same_title or same_url:
            emit(tier=1, pair=pair, same_id=same_id, same_title=same_title, same_url=same_url)
        if shared := first.flavors & second.flavors:
            emit(tier=2, pair=pair, shared=sorted(shared))
        if first.week != second.week:
            continue
        if first.protein and first.protein == second.protein and second.day == first.day + 1:
            emit(tier=3, pair=pair, protein=first.protein)
        if first.format and first.format == second.format:
            emit(tier=3, pair=pair, format=first.format)
        if first.lead and first.lead == second.lead:
            emit(tier=4, pair=pair, lead=first.lead)
    for protein, count in Counter(d.protein for d in dinners).items():
        if protein and count > 0.4 * len(dinners):
            emit(tier=3, dominant=protein, count=count)
    sources = Counter(planner.normalize_domain(d.url) or "LLM-invented" for d in dinners)
    emit(count=len(dinners), pairs=len(dinners) * (len(dinners) - 1) // 2, sources=sources)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", choices=("A", "B"), required=True)
    parser.add_argument("--fixture", action="store_true", help="Use the 8-blog fallback for A")
    args = parser.parse_args()
    if args.fixture and args.run != "A":
        parser.error("--fixture requires --run A")
    logging.disable(logging.CRITICAL)
    check_environment()
    asyncio.run(audit(args.run, args.fixture))
