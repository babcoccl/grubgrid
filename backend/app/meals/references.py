import asyncio
import logging
from urllib.parse import urlparse, urlunparse

from app.adapters.search.base import SearchProvider, SearchResult

logger = logging.getLogger(__name__)


def _normalized_url(url: str) -> str | None:
    try:
        parsed = urlparse(url.strip())
    except ValueError:
        return None
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    normalized = parsed._replace(
        fragment="", scheme=parsed.scheme.lower(), netloc=parsed.netloc.lower()
    )
    return urlunparse(normalized).rstrip("/")


def _domain(url: str) -> str:
    hostname = (urlparse(url).hostname or "").lower().rstrip(".")
    return hostname[4:] if hostname.startswith("www.") else hostname


def _clean_results(
    rows: list[SearchResult],
    *,
    exclude_url: str | None,
    limit: int,
) -> list[dict[str, str | None]]:
    excluded = _normalized_url(exclude_url) if exclude_url else None
    seen: set[str] = set()
    references: list[dict[str, str | None]] = []
    for row in rows:
        normalized = _normalized_url(row.url)
        if normalized is None or normalized == excluded or normalized in seen:
            continue
        seen.add(normalized)
        snippet = " ".join((row.snippet or "").split())[:200] or None
        references.append(
            {
                "title": " ".join(row.title.split())[:200] or _domain(normalized),
                "url": normalized,
                "domain": _domain(normalized),
                "snippet": snippet,
            }
        )
        if len(references) >= limit:
            break
    return references


async def _search(search_provider: SearchProvider, query: str) -> list[SearchResult]:
    async with asyncio.timeout(4.0):
        return await search_provider.search(query, max_results=6)


async def find_reference_recipes(
    search_provider: SearchProvider,
    *,
    title: str,
    exclude_url: str | None = None,
    preferred_sites: list[str] | None = None,
    limit: int = 3,
) -> list[dict[str, str | None]]:
    """Find a small set of recipe citations without ever failing meal enrichment."""
    cleaned_title = " ".join(title.split()).strip()
    if not cleaned_title or limit <= 0:
        return []
    try:
        rows: list[SearchResult] = []
        sites = [site.strip().lower().removeprefix("www.") for site in (preferred_sites or [])]
        sites = [site for site in sites if site][:4]
        if sites:
            scoped = " OR ".join(f"site:{site}" for site in sites)
            rows = await _search(search_provider, f"({scoped}) {cleaned_title} recipe")
        if len(_clean_results(rows, exclude_url=exclude_url, limit=2)) < 2:
            rows.extend(await _search(search_provider, f"{cleaned_title} recipe"))
        return _clean_results(rows, exclude_url=exclude_url, limit=min(limit, 5))
    except TimeoutError:
        logger.info("Reference recipe search timed out for %r", cleaned_title)
    except Exception as exc:
        logger.info("Reference recipe search failed for %r: %s", cleaned_title, exc)
    return []
