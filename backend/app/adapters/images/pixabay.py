import logging
import re

import httpx

from app.adapters.images.base import ImageCandidate
from app.adapters.recipes.http_fetcher import validate_public_http_url

logger = logging.getLogger(__name__)

PIXABAY_API_URL = "https://pixabay.com/api/"
MAX_DOWNLOAD_BYTES = 1_500_000
ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}

FILLER_WORDS = {
    "easy",
    "quick",
    "weeknight",
    "family",
    "high",
    "protein",
    "classic",
    "sheet",
    "pan",
    "sheet-pan",
    "simple",
    "best",
    "homemade",
    "favorite",
    "favourite",
    "healthy",
    "dinner",
    "recipe",
    "the",
    "and",
    "with",
    "a",
    "an",
}

PROTEIN_WORDS = {
    "chicken",
    "beef",
    "pork",
    "turkey",
    "salmon",
    "shrimp",
    "fish",
    "tofu",
    "steak",
    "sausage",
    "bacon",
    "ham",
    "lamb",
    "cod",
    "tilapia",
    "tuna",
    "meatball",
    "meatballs",
}

FALLBACK_KEYWORDS = {"dinner", "pasta", "casserole", "tacos", "soup", "stew", "curry", "stir fry"}


def clean_food_query(title: str) -> str:
    words = re.findall(r"[a-zA-Z][a-zA-Z'-]*", title.lower())
    kept = [w for w in words if w not in FILLER_WORDS and len(w) > 2]
    return " ".join(kept[:4]).strip() or " ".join(words[:3]).strip() or "dinner"


def fallback_food_query(title: str) -> str | None:
    words = re.findall(r"[a-zA-Z][a-zA-Z'-]*", title.lower())
    protein = next((w for w in words if w in PROTEIN_WORDS), None)
    if protein is None:
        return None
    dish = next((w for w in words if w in FALLBACK_KEYWORDS), "dinner")
    return f"{protein} {dish}"


class PixabayImageAdapter:
    """Pixabay food photography provider. Never logs the API key."""

    def __init__(self, api_key: str, timeout: float = 10.0) -> None:
        self._api_key = api_key
        self._timeout = timeout

    async def _search(self, query: str) -> list[dict]:
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            response = await client.get(
                PIXABAY_API_URL,
                params={
                    "key": self._api_key,
                    "q": query,
                    "category": "food",
                    "image_type": "photo",
                    "orientation": "horizontal",
                    "safesearch": "true",
                    "per_page": 8,
                },
            )
            response.raise_for_status()
            data = response.json()
        hits = data.get("hits", [])
        return [hit for hit in hits if isinstance(hit, dict)]

    async def search_food_image(
        self, query: str, exclude_source_ids: set[str] | None = None
    ) -> ImageCandidate | None:
        exclude = exclude_source_ids or set()
        cleaned = clean_food_query(query)
        hits = await self._search(cleaned)
        if not hits:
            fallback = fallback_food_query(query)
            if fallback and fallback != cleaned:
                hits = await self._search(fallback)
        for hit in hits:
            source_id = str(hit.get("id", ""))
            if not source_id or source_id in exclude:
                continue
            url = hit.get("webformatURL") or hit.get("largeImageURL")
            if not url or not isinstance(url, str):
                continue
            page_url = hit.get("pageURL")
            return ImageCandidate(
                provider="pixabay",
                source_id=source_id,
                image_url=url,
                page_url=page_url if isinstance(page_url, str) else None,
            )
        return None

    async def download_image(self, url: str) -> tuple[bytes, str]:
        await validate_public_http_url(url)
        async with httpx.AsyncClient(timeout=self._timeout, follow_redirects=False) as client:
            async with client.stream("GET", url) as response:
                response.raise_for_status()
                content_type = (response.headers.get("content-type") or "").split(";")[0].strip()
                if content_type not in ALLOWED_CONTENT_TYPES:
                    raise ValueError(f"Unsupported image content type: {content_type!r}")
                chunks: list[bytes] = []
                size = 0
                async for chunk in response.aiter_bytes(chunk_size=65536):
                    size += len(chunk)
                    if size > MAX_DOWNLOAD_BYTES:
                        raise ValueError("Image exceeds maximum download size")
                    chunks.append(chunk)
        return b"".join(chunks), content_type
