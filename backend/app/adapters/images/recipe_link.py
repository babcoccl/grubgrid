import asyncio
import logging
from urllib.parse import urljoin

import httpx

from app.adapters.recipes.http_fetcher import (
    USER_AGENT,
    ssrf_safe_transport,
    validate_public_http_url,
)

logger = logging.getLogger(__name__)

MAX_DOWNLOAD_BYTES = 3_000_000
MAX_REDIRECTS = 3
ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}


class RecipeLinkImageAdapter:
    """SSRF-safe downloader for linked recipe page images (no search, no stock photos)."""

    def __init__(self, timeout: float = 8.0) -> None:
        self._timeout = timeout

    async def download_image(self, url: str) -> tuple[bytes, str]:
        # Total wall-clock budget: httpx read timeouts are per-socket-read, so a
        # trickling server could otherwise hold the connection (and the caller's
        # database resources) open far beyond the configured timeout.
        async with asyncio.timeout(self._timeout):
            return await self._download(url)

    async def _download(self, url: str) -> tuple[bytes, str]:
        current_url = await validate_public_http_url(url)
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(self._timeout),
            follow_redirects=False,
            http2=True,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "image/webp,image/jpeg,image/png,image/*;q=0.8",
            },
            transport=ssrf_safe_transport(),
            trust_env=False,
        ) as client:
            for _ in range(MAX_REDIRECTS + 1):
                async with client.stream("GET", current_url) as response:
                    if response.status_code in {301, 302, 303, 307, 308}:
                        location = response.headers.get("location")
                        if not location:
                            raise ValueError("Image redirect missing location")
                        current_url = await validate_public_http_url(urljoin(current_url, location))
                        continue
                    response.raise_for_status()
                    content_type = (
                        (response.headers.get("content-type") or "").split(";")[0].strip().lower()
                    )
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
        raise ValueError("Image redirect loop exceeded maximum redirects")
