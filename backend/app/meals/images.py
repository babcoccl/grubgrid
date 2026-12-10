import asyncio
import hashlib
import io
import logging
import uuid
from dataclasses import dataclass
from urllib.parse import urlparse, urlunparse

from PIL import Image, ImageOps

from app.adapters.images.base import ImageProvider
from app.adapters.recipes.base import RecipeFetcher
from app.adapters.storage.base import StorageProvider
from app.meals.models import Meal

logger = logging.getLogger(__name__)

MAX_UPLOAD_BYTES = 3 * 1024 * 1024
MAX_UPLOAD_DIMENSIONS = (1200, 800)
MAX_RECIPE_THUMBNAIL_DIMENSIONS = (640, 420)
MAX_DECODE_PIXELS = 40_000_000  # bound decoded raster memory (~160 MB RGB)
CONTENT_TYPE_EXTENSIONS = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}


def meal_image_key(household_id: uuid.UUID, meal_id: uuid.UUID, ext: str) -> str:
    return f"meals/{household_id}/{meal_id}.{ext}"


def process_image_bytes(data: bytes, *, max_dimensions: tuple[int, int], quality: int) -> bytes:
    """Decode, strip EXIF/metadata, downscale, and re-encode as clean JPEG."""
    image = Image.open(io.BytesIO(data))
    if image.format not in {"JPEG", "PNG", "WEBP"}:
        raise ValueError("Only JPEG, PNG, or WebP images are allowed")
    if image.width * image.height > MAX_DECODE_PIXELS:
        raise ValueError("Image dimensions are too large")
    # Apply EXIF orientation before stripping metadata so phone photos stay upright.
    transposed = ImageOps.exif_transpose(image)
    transposed.load()
    rgb_image = transposed if transposed.mode in {"RGB", "L"} else transposed.convert("RGB")
    rgb_image.thumbnail(max_dimensions)
    buffer = io.BytesIO()
    rgb_image.save(buffer, format="JPEG", quality=quality)
    return buffer.getvalue()


def process_uploaded_image(data: bytes) -> bytes:
    return process_image_bytes(data, max_dimensions=MAX_UPLOAD_DIMENSIONS, quality=85)


def recipe_photo_source_id(page_url: str) -> str:
    """Deterministic source id for a recipe page URL (normalized, no fragment)."""
    parsed = urlparse(page_url.strip())
    normalized = urlunparse(
        parsed._replace(fragment="", scheme=parsed.scheme.lower(), netloc=parsed.netloc.lower())
    ).rstrip("/")
    return f"r-{hashlib.sha256(normalized.encode()).hexdigest()[:12]}"


def attribution_domain(url: str) -> str:
    hostname = (urlparse(url).hostname or "").lower().rstrip(".")
    return hostname[4:] if hostname.startswith("www.") else hostname


@dataclass
class ResolvedRecipePhoto:
    jpeg_bytes: bytes
    source: str  # "recipe_source" | "recipe_reference"
    source_id: str
    attribution_url: str
    attribution_label: str


async def _download_and_downscale(image_provider: ImageProvider, image_url: str) -> bytes:
    raw_bytes, _content_type = await image_provider.download_image(image_url)
    return await asyncio.to_thread(
        process_image_bytes,
        raw_bytes,
        max_dimensions=MAX_RECIPE_THUMBNAIL_DIMENSIONS,
        quality=82,
    )


async def fetch_recipe_link_photo(
    *,
    title: str,
    source_url: str | None,
    reference_recipes: list[dict] | None,
    recipe_fetcher: RecipeFetcher,
    image_provider: ImageProvider,
    scraped_image_url: str | None = None,
    exclude_source_ids: set[str] | None = None,
    per_page_timeout: float = 3.5,
) -> ResolvedRecipePhoto | None:
    """Resolve a linked recipe thumbnail without touching the database.

    Candidates are ordered [source_url, reference_recipes...]; when exclude_source_ids
    matches a candidate (the meal's current photo), iteration rotates to start AFTER it
    so "Try another photo" cycles cleanly across all linked recipes. Returns None when
    no other candidate yields a valid image.
    """
    exclude = exclude_source_ids or set()

    candidates: list[tuple[str, str, str | None]] = []  # (kind, page_url, domain hint)
    if source_url:
        candidates.append(("recipe_source", source_url, None))
    for reference in (reference_recipes or [])[:3]:
        if not isinstance(reference, dict):
            continue
        ref_url = reference.get("url")
        if not ref_url or not str(ref_url).startswith(("http://", "https://")):
            continue
        candidates.append(("recipe_reference", str(ref_url), reference.get("domain") or None))

    if not candidates:
        return None

    # Rotate so the excluded (current) candidate is tried last and skipped entirely.
    order = list(range(len(candidates)))
    for index, (_kind, page_url, _domain) in enumerate(candidates):
        if recipe_photo_source_id(page_url) in exclude:
            order = order[index + 1 :] + order[:index]
            break

    for index in order:
        kind, page_url, domain_hint = candidates[index]
        source_id = recipe_photo_source_id(page_url)
        if source_id in exclude:
            continue
        if len(page_url) > 1000:
            continue
        try:
            image_url = scraped_image_url if kind == "recipe_source" else None
            if not image_url:
                scraped = await asyncio.wait_for(
                    recipe_fetcher.fetch(page_url), timeout=per_page_timeout
                )
                image_url = scraped.image_url
            if not image_url:
                continue
            jpeg = await _download_and_downscale(image_provider, image_url)
            return ResolvedRecipePhoto(
                jpeg_bytes=jpeg,
                source=kind,
                source_id=source_id,
                attribution_url=page_url,
                attribution_label=(domain_hint or attribution_domain(page_url))[:160],
            )
        except Exception as exc:
            logger.info(
                "Recipe image fetch failed for %s: %s: %s",
                page_url,
                type(exc).__name__,
                exc,
            )
    return None


async def apply_resolved_recipe_photo(
    storage: StorageProvider, meal: Meal, photo: ResolvedRecipePhoto
) -> None:
    key = meal_image_key(meal.household_id, meal.id, "jpg")
    await storage.put_bytes(key, photo.jpeg_bytes, "image/jpeg")
    if meal.image_storage_key and meal.image_storage_key != key:
        try:
            await storage.delete(meal.image_storage_key)
        except Exception:
            logger.warning("Failed to delete superseded meal image %s", meal.image_storage_key)
    meal.image_storage_key = key
    meal.image_content_type = "image/jpeg"
    meal.image_source = photo.source
    meal.image_source_id = photo.source_id
    meal.image_attribution_url = photo.attribution_url
    meal.image_attribution_label = photo.attribution_label


async def delete_meal_image(storage: StorageProvider, meal: Meal) -> None:
    if meal.image_storage_key:
        try:
            await storage.delete(meal.image_storage_key)
        except Exception:
            logger.warning("Failed to delete meal image %s", meal.image_storage_key)
        meal.image_storage_key = None
    meal.image_content_type = None
    meal.image_source = None
    meal.image_source_id = None
    meal.image_attribution_url = None
    meal.image_attribution_label = None


async def cache_uploaded_image(storage: StorageProvider, meal: Meal, data: bytes) -> None:
    processed = await asyncio.to_thread(process_uploaded_image, data)
    key = meal_image_key(meal.household_id, meal.id, "jpg")
    await storage.put_bytes(key, processed, "image/jpeg")
    if meal.image_storage_key and meal.image_storage_key != key:
        try:
            await storage.delete(meal.image_storage_key)
        except Exception:
            logger.warning("Failed to delete superseded meal image %s", meal.image_storage_key)
    meal.image_storage_key = key
    meal.image_content_type = "image/jpeg"
    meal.image_source = "upload"
    # Version token keeps the cache-busting image URL unique across replacements.
    meal.image_source_id = f"u-{uuid.uuid4().hex[:12]}"
    meal.image_attribution_url = None
    meal.image_attribution_label = None
