from typing import Literal, Protocol

from pydantic import BaseModel


class ImageCandidate(BaseModel):
    provider: Literal["pixabay"]
    source_id: str
    image_url: str
    page_url: str | None = None


class ImageProvider(Protocol):
    async def search_food_image(
        self, query: str, exclude_source_ids: set[str] | None = None
    ) -> ImageCandidate | None: ...

    async def download_image(self, url: str) -> tuple[bytes, str]:
        """Returns (bytes, content_type). Raises ValueError on SSRF/size/MIME violations."""
        ...
