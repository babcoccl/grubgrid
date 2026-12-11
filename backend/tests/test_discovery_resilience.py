import uuid
from datetime import UTC, date, datetime, timedelta

from httpx import AsyncClient
from sqlalchemy import select

from app.adapters.recipes.base import RecipeFetchError, ScrapedRecipe
from app.households.models import Household
from app.planner.engine import (
    PlannerContext,
    _discovery_prompt_lines,
    discover_recipes,
    normalize_domain,
)
from app.planner.models import RecipeDomainCooldown
from tests.conftest import TestSession


def _clean_recipe(url: str) -> ScrapedRecipe:
    return ScrapedRecipe(
        url=url,
        title="Clean Recipe",
        raw_ingredients=["1 lb chicken", "2 cups rice", "1 tbsp oil", "1 tsp salt"],
        instructions="Cook it.",
    )


class ScriptedFetcher:
    def __init__(self, script: dict[str, object]) -> None:
        self.script = script
        self.fetched_urls: list[str] = []

    async def fetch(self, url: str) -> ScrapedRecipe:
        self.fetched_urls.append(url)
        outcome = self.script.get(url, _clean_recipe(url))
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


class StaticSearchProvider:
    def __init__(self, results: list) -> None:
        self._results = results

    async def search(self, query: str, *, max_results: int = 5) -> list:
        return self._results[:max_results]


def _context() -> PlannerContext:
    household = Household(name="Discovery House", settings_json={})
    return PlannerContext(
        household=household,
        week_start_date=date(2026, 12, 7),
        deals=[],
        eligible_favorites=[],
        ingredient_names={},
        component_names={},
        allergies=[],
        dislikes=[],
    )


def _results(count: int = 6) -> list:
    from app.adapters.search.base import SearchResult

    return [
        SearchResult(
            title=f"Result {n}",
            url=f"https://blog{n}.example.com/recipe",
            snippet=f"Snippet {n}",
        )
        for n in range(1, count + 1)
    ]


def test_normalize_domain() -> None:
    assert normalize_domain("https://www.FooBar.com/path?q=1") == "foobar.com"
    assert normalize_domain("https://foobar.com./x") == "foobar.com"
    assert normalize_domain("not-a-url") is None
    assert normalize_domain("") is None


async def test_walks_past_403_failures_and_prioritizes_clean_scrapes() -> None:
    results = _results(6)
    script = {
        results[0].url: RecipeFetchError("blocked", status_code=403),
        results[1].url: RecipeFetchError("blocked", status_code=403),
    }
    fetcher = ScriptedFetcher(script)
    search = StaticSearchProvider(results)

    async with TestSession() as db:
        discovery = await discover_recipes(
            _context(),
            search,
            fetcher,
            desired_new=2,
            db=db,  # type: ignore[arg-type]
        )

    # walked past the two 403s to reach clean scrapes #3 and #4
    assert results[2].url in discovery.scraped
    assert results[3].url in discovery.scraped
    lines = _discovery_prompt_lines(discovery).splitlines()
    assert results[2].url in lines[0]
    assert results[3].url in lines[1]
    assert "scraped_title=Clean Recipe" in lines[0]


async def test_waf_skips_remaining_candidates_from_blocked_domain() -> None:
    from app.adapters.search.base import SearchResult

    results = [
        SearchResult(title="Blocked 1", url="https://blog.example.com/one", snippet=""),
        SearchResult(title="Blocked 2", url="https://blog.example.com/two", snippet=""),
        SearchResult(title="Clean", url="https://other.example.com/recipe", snippet=""),
    ]
    fetcher = ScriptedFetcher({results[0].url: RecipeFetchError("blocked", status_code=403)})
    discovery = await discover_recipes(
        _context(), StaticSearchProvider(results), fetcher, desired_new=2
    )
    assert fetcher.fetched_urls == [results[0].url, results[2].url]
    assert results[2].url in discovery.scraped


async def test_redirect_failure_cools_final_domain() -> None:
    results = _results(1)
    fetcher = ScriptedFetcher(
        {
            results[0].url: RecipeFetchError(
                "blocked", status_code=403, final_url="https://final.example.com/recipe"
            )
        }
    )
    async with TestSession() as db:
        await discover_recipes(
            _context(),
            StaticSearchProvider(results),
            fetcher,
            desired_new=2,
            db=db,  # type: ignore[arg-type]
        )
        assert (
            await db.scalar(
                select(RecipeDomainCooldown).where(
                    RecipeDomainCooldown.domain == "final.example.com"
                )
            )
            is not None
        )
        assert (
            await db.scalar(
                select(RecipeDomainCooldown).where(
                    RecipeDomainCooldown.domain == "blog1.example.com"
                )
            )
            is None
        )


async def test_403_persists_seven_day_cooldown_with_bare_domain() -> None:
    results = _results(2)
    script = {results[0].url: RecipeFetchError("blocked", status_code=403)}
    fetcher = ScriptedFetcher(script)
    search = StaticSearchProvider(results)

    async with TestSession() as db:
        await discover_recipes(
            _context(),
            search,
            fetcher,
            desired_new=2,
            db=db,  # type: ignore[arg-type]
        )
        row = await db.scalar(
            select(RecipeDomainCooldown).where(RecipeDomainCooldown.domain == "blog1.example.com")
        )
        assert row is not None
        assert row.last_status_code == 403
        assert row.failure_count == 1
        remaining = row.blocked_until - datetime.now(UTC)
        assert timedelta(days=6, hours=23) < remaining <= timedelta(days=7)


async def test_cooled_domain_is_skipped_on_subsequent_run() -> None:
    results = _results(3)
    search = StaticSearchProvider(results)

    async with TestSession() as db:
        db.add(
            RecipeDomainCooldown(
                domain="blog1.example.com",
                last_status_code=403,
                failure_count=1,
                blocked_until=datetime.now(UTC) + timedelta(days=3),
                updated_at=datetime.now(UTC),
            )
        )
        await db.commit()
        fetcher = ScriptedFetcher({})
        discovery = await discover_recipes(
            _context(),
            search,
            fetcher,
            desired_new=2,
            db=db,  # type: ignore[arg-type]
        )
        assert "https://blog1.example.com/recipe" not in fetcher.fetched_urls
        # cooled candidates are omitted from the prompt when open candidates exist
        assert all("blog1.example.com" not in r.url for r in discovery.results)


async def test_transient_failure_records_six_hour_cooldown_and_expired_is_retried() -> None:
    results = _results(2)
    script = {results[0].url: RecipeFetchError("down", status_code=503, is_transient=True)}
    fetcher = ScriptedFetcher(script)
    search = StaticSearchProvider(results)

    async with TestSession() as db:
        await discover_recipes(
            _context(),
            search,
            fetcher,
            desired_new=2,
            db=db,  # type: ignore[arg-type]
        )
        row = await db.scalar(
            select(RecipeDomainCooldown).where(RecipeDomainCooldown.domain == "blog1.example.com")
        )
        assert row is not None
        remaining = row.blocked_until - datetime.now(UTC)
        assert timedelta(hours=5, minutes=55) < remaining <= timedelta(hours=6)

        # expire the cooldown: the domain is retried and cleared on a clean scrape
        row.blocked_until = datetime.now(UTC) - timedelta(minutes=1)
        await db.commit()
        fetcher2 = ScriptedFetcher({})
        await discover_recipes(
            _context(),
            search,
            fetcher2,
            desired_new=2,
            db=db,  # type: ignore[arg-type]
        )
        assert results[0].url in fetcher2.fetched_urls
        row = await db.scalar(
            select(RecipeDomainCooldown).where(RecipeDomainCooldown.domain == "blog1.example.com")
        )
        assert row is None


async def test_direct_user_url_intake_never_checks_cooldowns(client: AsyncClient) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "direct@example.com",
            "password": "long-enough-password",
            "display_name": "direct",
            "household_name": "Direct House",
        },
    )
    assert resp.status_code == 201, resp.text
    url = "https://blocked-blog.example.com/recipe"
    async with TestSession() as db:
        db.add(
            RecipeDomainCooldown(
                domain="blocked-blog.example.com",
                last_status_code=403,
                failure_count=2,
                blocked_until=datetime.now(UTC) + timedelta(days=5),
                updated_at=datetime.now(UTC),
            )
        )
        await db.commit()

    from app.core.deps import get_recipe_fetcher
    from app.main import app

    fetcher = app.dependency_overrides[get_recipe_fetcher]()
    resp = await client.post(
        "/api/v1/meals",
        json={
            "title": "Pasted recipe",
            "source_url": url,
            "auto_enrich": True,
            "tags": {"proteins": [], "cuisines": [], "cooking_methods": []},
        },
    )
    assert resp.status_code == 201, resp.text
    assert url in fetcher.fetched_urls


async def test_partial_scrapes_rank_below_clean_but_above_unscraped() -> None:
    results = _results(3)
    partial = ScrapedRecipe(url=results[1].url, title=None, raw_ingredients=[])
    script = {
        results[0].url: partial,
        results[1].url: _clean_recipe(results[1].url),
        results[2].url: RuntimeError("fixture fetch failure"),
    }
    fetcher = ScriptedFetcher(script)
    search = StaticSearchProvider(results)
    discovery = await discover_recipes(
        _context(),
        search,
        fetcher,
        desired_new=2,  # type: ignore[arg-type]
    )
    ordered = [r.url for r in discovery.results]
    assert ordered[0] == results[1].url  # clean scrape first
    assert ordered[1] == results[0].url  # partial scrape next
    assert ordered[2] == results[2].url  # unscraped snippet last


async def test_underfilled_scrape_is_not_offered_to_planner() -> None:
    results = _results(2)
    underfilled = ScrapedRecipe(
        url=results[0].url,
        title="Three Ingredient Chicken",
        raw_ingredients=["chicken", "rice", "salt"],
        instructions="Cook it.",
    )
    discovery = await discover_recipes(
        _context(),
        StaticSearchProvider(results),
        ScriptedFetcher(
            {
                results[0].url: underfilled,
                results[1].url: _clean_recipe(results[1].url),
            }
        ),
        desired_new=2,  # type: ignore[arg-type]
    )

    urls = [result.url for result in discovery.results]
    assert results[0].url not in urls
    assert results[0].url not in discovery.scraped
    assert results[0].url not in discovery.allowed_urls
    assert results[1].url in urls


def test_normalize_domain_never_returns_household_data() -> None:
    domain = normalize_domain(f"https://www.example.com/{uuid.uuid4()}/recipe?h=1")
    assert domain == "example.com"
