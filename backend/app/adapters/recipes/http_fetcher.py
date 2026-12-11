import asyncio
import ipaddress
import socket
from typing import Any, cast
from urllib.parse import urljoin, urlparse

import httpcore
import httpx
from bs4 import BeautifulSoup
from recipe_scrapers import scrape_html

from app.adapters.recipes.base import RecipeFetchError, ScrapedRecipe

MAX_REDIRECTS = 3
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
FETCH_TIMEOUT_SECONDS = 15.0
USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


async def resolve_public_addresses(
    hostname: str, port: int | None
) -> list[ipaddress.IPv4Address | ipaddress.IPv6Address]:
    try:
        addresses = [ipaddress.ip_address(hostname)]
    except ValueError:
        loop = asyncio.get_running_loop()
        try:
            infos = await loop.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise ValueError("Recipe URL hostname could not be resolved") from exc
        addresses = []
        for info in infos:
            sockaddr = info[4]
            try:
                addresses.append(ipaddress.ip_address(sockaddr[0]))
            except ValueError:
                continue
    if not addresses or any(not address.is_global for address in addresses):
        raise ValueError("Private, loopback, link-local, or reserved recipe URLs are not allowed")
    return addresses


async def validate_public_http_url(url: str) -> str:
    parsed = urlparse(url)
    try:
        hostname = parsed.hostname
        port = parsed.port
    except ValueError as exc:
        raise ValueError("Recipe URL is malformed") from exc
    if parsed.scheme not in {"http", "https"} or not hostname:
        raise ValueError("Only public http:// and https:// recipe URLs are allowed")
    hostname = hostname.rstrip(".").lower()
    if hostname == "localhost" or hostname.endswith((".local", ".internal")):
        raise ValueError("Private recipe URL hostnames are not allowed")
    await resolve_public_addresses(hostname, port)
    return url


class PublicIPNetworkBackend(httpcore.AsyncNetworkBackend):
    """Connects only to pre-resolved public IPs while httpcore keeps TLS SNI/validation."""

    def __init__(self, delegate: httpcore.AsyncNetworkBackend) -> None:
        self._delegate = delegate

    async def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,  # noqa: ASYNC109 - required httpcore interface
        local_address: str | None = None,
        socket_options: Any = None,
    ) -> httpcore.AsyncNetworkStream:
        try:
            addresses = await resolve_public_addresses(host.rstrip(".").lower(), port)
        except ValueError as exc:
            raise httpcore.ConnectError(str(exc)) from exc
        last_error: Exception | None = None
        for address in addresses:
            try:
                return await self._delegate.connect_tcp(
                    str(address),
                    port,
                    timeout=timeout,
                    local_address=local_address,
                    socket_options=socket_options,
                )
            except (httpcore.ConnectError, httpcore.ConnectTimeout) as exc:
                last_error = exc
        if last_error is not None:
            raise last_error
        raise httpcore.ConnectError("Could not connect to a public recipe host")

    async def connect_unix_socket(
        self,
        path: str,
        timeout: float | None = None,  # noqa: ASYNC109 - required httpcore interface
        socket_options: Any = None,
    ) -> httpcore.AsyncNetworkStream:
        raise httpcore.ConnectError("Unix sockets are not allowed for recipe fetching")

    async def sleep(self, seconds: float) -> None:
        await self._delegate.sleep(seconds)


def ssrf_safe_transport() -> httpx.AsyncHTTPTransport:
    transport = httpx.AsyncHTTPTransport(trust_env=False, http2=True)
    pool = cast(Any, transport)._pool
    pool._network_backend = PublicIPNetworkBackend(pool._network_backend)
    return transport


def _minutes(value: Any) -> int | None:
    if value is None:
        return None
    if hasattr(value, "total_seconds"):
        return max(0, int(value.total_seconds() // 60))
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return None


def _safe_call(scraper: Any, name: str) -> Any:
    try:
        return getattr(scraper, name)()
    except Exception:
        return None


def _extract_scraper_image(value: Any) -> str | None:
    """Normalize recipe-scrapers image() output (str, list, or dict with url)."""
    if isinstance(value, str) and value.strip():
        return value.strip()
    if isinstance(value, dict):
        url = value.get("url")
        if isinstance(url, str) and url.strip():
            return url.strip()
    if isinstance(value, (list, tuple)):
        for item in value:
            extracted = _extract_scraper_image(item)
            if extracted:
                return extracted
    return None


def _validate_image_url(raw_image: str | None, final_url: str) -> str | None:
    if not raw_image:
        return None
    try:
        resolved = urljoin(final_url, raw_image.strip())
        parsed = urlparse(resolved)
    except ValueError:
        return None
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    if len(resolved) > 2000:
        return None
    return resolved


def parse_recipe_html(html: str, final_url: str) -> ScrapedRecipe:
    title: str | None = None
    ingredients: list[str] = []
    instructions: str | None = None
    prep_minutes = cook_minutes = total_minutes = None
    yields: str | None = None
    raw_image: str | None = None
    category: str | None = None

    try:
        scraper = scrape_html(html, org_url=final_url, wild_mode=True)
        title = _safe_call(scraper, "title")
        raw_ingredients = _safe_call(scraper, "ingredients")
        ingredients = [str(item).strip() for item in raw_ingredients or [] if str(item).strip()]
        instructions = _safe_call(scraper, "instructions")
        prep_minutes = _minutes(_safe_call(scraper, "prep_time"))
        cook_minutes = _minutes(_safe_call(scraper, "cook_time"))
        total_minutes = _minutes(_safe_call(scraper, "total_time"))
        yields_value = _safe_call(scraper, "yields")
        yields = str(yields_value) if yields_value else None
        raw_image = _extract_scraper_image(_safe_call(scraper, "image"))
        raw_category = _safe_call(scraper, "category")
        if isinstance(raw_category, str):
            category = raw_category.strip()[:200] or None
        elif isinstance(raw_category, (list, tuple)):
            category = (
                ", ".join(str(item).strip() for item in raw_category if str(item).strip())[:200]
                or None
            )
    except Exception:
        ingredients = []

    fallback_text = None
    soup = None
    if not title or not ingredients:
        soup = BeautifulSoup(html, "html.parser")
        for tag in soup(["script", "style", "nav", "footer", "header"]):
            tag.decompose()
        lines = [line.strip() for line in soup.get_text("\n").splitlines()]
        fallback_text = "\n".join(line for line in lines if line)[:4000]

    if not raw_image:
        if soup is None:
            soup = BeautifulSoup(html, "html.parser")
        meta = (
            soup.find("meta", attrs={"property": "og:image"})
            or soup.find("meta", attrs={"name": "og:image"})
            or soup.find("meta", attrs={"name": "twitter:image"})
        )
        if meta is not None:
            content = meta.get("content")
            if isinstance(content, str) and content.strip():
                raw_image = content.strip()
    image_url = _validate_image_url(raw_image, final_url)

    return ScrapedRecipe(
        url=final_url,
        title=title or None,
        raw_ingredients=ingredients,
        instructions=str(instructions) if instructions else None,
        prep_minutes=prep_minutes,
        cook_minutes=cook_minutes,
        total_minutes=total_minutes,
        yields=yields,
        fallback_text=fallback_text,
        image_url=image_url,
        category=category,
    )


class HttpRecipeFetcher:
    """SSRF-safe HTTP recipe fetcher using recipe-scrapers with a text fallback."""

    async def fetch(self, url: str) -> ScrapedRecipe:
        try:
            return await self._fetch(url)
        except RecipeFetchError:
            raise
        except (httpx.TimeoutException, TimeoutError, httpx.ConnectError) as exc:
            raise RecipeFetchError(
                "Recipe host timed out or could not be reached",
                status_code=None,
                is_transient=True,
            ) from exc

    async def _fetch(self, url: str) -> ScrapedRecipe:
        current_url = await validate_public_http_url(url)
        timeout = httpx.Timeout(FETCH_TIMEOUT_SECONDS)
        async with asyncio.timeout(FETCH_TIMEOUT_SECONDS):
            async with httpx.AsyncClient(
                timeout=timeout,
                follow_redirects=False,
                http2=True,
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                    "Accept-Language": "en-US,en;q=0.9",
                },
                transport=ssrf_safe_transport(),
                trust_env=False,
            ) as client:
                for _ in range(MAX_REDIRECTS + 1):
                    async with client.stream("GET", current_url) as response:
                        if response.status_code in {301, 302, 303, 307, 308}:
                            location = response.headers.get("location")
                            if not location:
                                raise ValueError("Recipe redirect missing location")
                            current_url = await validate_public_http_url(
                                urljoin(current_url, location)
                            )
                            continue
                        if response.status_code >= 400:
                            raise RecipeFetchError(
                                f"Recipe fetch failed with status {response.status_code}",
                                status_code=response.status_code,
                                is_transient=response.status_code >= 500,
                                final_url=current_url,
                            )
                        content_length = response.headers.get("content-length")
                        if content_length and int(content_length) > MAX_RESPONSE_BYTES:
                            raise ValueError("Recipe page is too large")
                        chunks: list[bytes] = []
                        size = 0
                        async for chunk in response.aiter_bytes():
                            size += len(chunk)
                            if size > MAX_RESPONSE_BYTES:
                                raise ValueError("Recipe page is too large")
                            chunks.append(chunk)
                        html = b"".join(chunks).decode(
                            response.encoding or "utf-8", errors="replace"
                        )
                        return parse_recipe_html(html, current_url)
                raise ValueError("Too many recipe redirects")
