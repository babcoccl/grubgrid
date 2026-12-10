import logging
from typing import Any
from urllib.parse import urlparse, urlunparse

import httpx

from app.adapters.search.base import SearchResult

logger = logging.getLogger(__name__)

BLOCKED_RECIPE_DOMAINS = (
    "youtube.com",
    "youtu.be",
    "pinterest.com",
    "tiktok.com",
    "instagram.com",
    "facebook.com",
)


def _normalized_url(url: str) -> str:
    parsed = urlparse(url.strip())
    scheme = parsed.scheme.lower()
    netloc = parsed.netloc.lower()
    path = parsed.path.rstrip("/") or "/"
    return urlunparse((scheme, netloc, path, parsed.params, parsed.query, ""))


def _blocked_domain(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return any(host == domain or host.endswith(f".{domain}") for domain in BLOCKED_RECIPE_DOMAINS)


def parse_searxng_results(payload: dict[str, Any], *, max_results: int = 5) -> list[SearchResult]:
    raw_results = payload.get("results")
    if not isinstance(raw_results, list):
        return []
    parsed: list[SearchResult] = []
    seen: set[str] = set()
    for item in raw_results:
        if len(parsed) >= max_results:
            break
        if not isinstance(item, dict):
            continue
        url = item.get("url")
        title = item.get("title")
        if not isinstance(url, str) or not isinstance(title, str):
            continue
        url = url.strip()
        title = " ".join(title.split())
        if not title or not url.startswith(("http://", "https://")) or _blocked_domain(url):
            continue
        normalized = _normalized_url(url)
        if normalized in seen:
            continue
        seen.add(normalized)
        snippet_raw = item.get("content") or item.get("snippet") or ""
        snippet = " ".join(str(snippet_raw).split())[:300]
        parsed.append(SearchResult(title=title, url=normalized, snippet=snippet))
    return parsed


class SearXNGSearchAdapter:
    """SearchProvider implementation backed by a local/self-hosted SearXNG JSON API."""

    def __init__(
        self,
        base_url: str,
        *,
        client: httpx.AsyncClient | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 10.0,
    ) -> None:
        self._base_url = base_url
        self._client = client
        self._transport = transport
        self._timeout = timeout

    async def search(self, query: str, *, max_results: int = 5) -> list[SearchResult]:
        owns_client = self._client is None
        client = self._client or httpx.AsyncClient(transport=self._transport, timeout=self._timeout)
        try:
            response = await client.get(
                f"{self._base_url.rstrip('/')}/search",
                params={
                    "q": query,
                    "format": "json",
                    "categories": "general",
                    "language": "en-US",
                },
                timeout=self._timeout,
            )
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload, dict):
                raise ValueError("SearXNG response was not a JSON object")
            return parse_searxng_results(payload, max_results=max_results)
        except (httpx.HTTPError, ValueError, TypeError) as exc:
            logger.warning("SearXNG search unavailable for %r: %s", query, exc)
            return []
        finally:
            if owns_client:
                await client.aclose()
