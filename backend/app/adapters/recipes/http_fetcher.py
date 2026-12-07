import asyncio
import ipaddress
import socket
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup
from recipe_scrapers import scrape_html

from app.adapters.recipes.base import ScrapedRecipe

MAX_REDIRECTS = 3
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
USER_AGENT = "GrubgridRecipeFetcher/1.0 (+https://github.com/babcoccl/grubgrid)"


def _blocked_ip(ip: str) -> bool:
    try:
        return not ipaddress.ip_address(ip).is_global
    except ValueError:
        return True


async def validate_public_http_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Only public http:// and https:// recipe URLs are allowed")
    hostname = parsed.hostname.rstrip(".").lower()
    if hostname == "localhost" or hostname.endswith((".local", ".internal")):
        raise ValueError("Private recipe URL hostnames are not allowed")

    try:
        addresses = [ipaddress.ip_address(hostname)]
    except ValueError:
        loop = asyncio.get_running_loop()
        try:
            infos = await loop.getaddrinfo(hostname, parsed.port, type=socket.SOCK_STREAM)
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
    return url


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


def parse_recipe_html(html: str, final_url: str) -> ScrapedRecipe:
    title: str | None = None
    ingredients: list[str] = []
    instructions: str | None = None
    prep_minutes = cook_minutes = total_minutes = None
    yields: str | None = None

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
    except Exception:
        ingredients = []

    fallback_text = None
    if not title or not ingredients:
        soup = BeautifulSoup(html, "html.parser")
        for tag in soup(["script", "style", "nav", "footer", "header"]):
            tag.decompose()
        lines = [line.strip() for line in soup.get_text("\n").splitlines()]
        fallback_text = "\n".join(line for line in lines if line)[:4000]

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
    )


class HttpRecipeFetcher:
    """SSRF-safe HTTP recipe fetcher using recipe-scrapers with a text fallback."""

    async def fetch(self, url: str) -> ScrapedRecipe:
        current_url = await validate_public_http_url(url)
        timeout = httpx.Timeout(15.0)
        async with httpx.AsyncClient(
            timeout=timeout,
            follow_redirects=False,
            headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"},
        ) as client:
            for _ in range(MAX_REDIRECTS + 1):
                async with client.stream("GET", current_url) as response:
                    if response.status_code in {301, 302, 303, 307, 308}:
                        location = response.headers.get("location")
                        if not location:
                            raise ValueError("Recipe redirect missing location")
                        current_url = await validate_public_http_url(urljoin(current_url, location))
                        continue
                    if response.status_code >= 400:
                        raise ValueError(f"Recipe fetch failed with status {response.status_code}")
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
                    html = b"".join(chunks).decode(response.encoding or "utf-8", errors="replace")
                    return parse_recipe_html(html, current_url)
            raise ValueError("Too many recipe redirects")
