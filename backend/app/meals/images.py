import asyncio
import io
import logging
import uuid

from PIL import Image, ImageOps

from app.adapters.images.base import ImageProvider
from app.adapters.storage.base import StorageProvider
from app.meals.models import Meal

logger = logging.getLogger(__name__)

MAX_UPLOAD_BYTES = 3 * 1024 * 1024
MAX_IMAGE_DIMENSIONS = (1200, 800)
MAX_DECODE_PIXELS = 40_000_000  # bound decoded raster memory (~160 MB RGB)
CONTENT_TYPE_EXTENSIONS = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}


def meal_image_key(household_id: uuid.UUID, meal_id: uuid.UUID, ext: str) -> str:
    return f"meals/{household_id}/{meal_id}.{ext}"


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


async def cache_provider_image(
    image_provider: ImageProvider,
    storage: StorageProvider,
    meal: Meal,
    *,
    exclude_source_ids: set[str] | None = None,
) -> bool:
    """Search, download, and cache a provider image for the meal. Returns True when stored."""
    candidate = await image_provider.search_food_image(
        meal.title, exclude_source_ids=exclude_source_ids
    )
    if candidate is None:
        return False
    data, content_type = await image_provider.download_image(candidate.image_url)
    ext = CONTENT_TYPE_EXTENSIONS.get(content_type, "jpg")
    key = meal_image_key(meal.household_id, meal.id, ext)
    await storage.put_bytes(key, data, content_type)
    if meal.image_storage_key and meal.image_storage_key != key:
        try:
            await storage.delete(meal.image_storage_key)
        except Exception:
            logger.warning("Failed to delete superseded meal image %s", meal.image_storage_key)
    meal.image_storage_key = key
    meal.image_content_type = content_type
    meal.image_source = "pixabay"
    meal.image_source_id = candidate.source_id
    return True


def process_uploaded_image(data: bytes) -> bytes:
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
    rgb_image.thumbnail(MAX_IMAGE_DIMENSIONS)
    buffer = io.BytesIO()
    rgb_image.save(buffer, format="JPEG", quality=85)
    return buffer.getvalue()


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
