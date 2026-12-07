from typing import Protocol


class StorageProvider(Protocol):
    async def put_bytes(self, key: str, data: bytes, content_type: str) -> str:
        """Store data under key and return a locator for it."""
        ...

    async def get_bytes(self, key: str) -> bytes:
        """Raises KeyError when key does not exist."""
        ...

    async def delete(self, key: str) -> None: ...
