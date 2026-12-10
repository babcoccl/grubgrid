from typing import Protocol


class ImageProvider(Protocol):
    async def download_image(self, url: str) -> tuple[bytes, str]:
        """Download image bytes with SSRF, redirect, MIME, and byte-size validation."""
        ...
