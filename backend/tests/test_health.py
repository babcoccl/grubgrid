from collections.abc import AsyncIterator

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.database import get_db
from app.main import app


async def test_health(client: AsyncClient) -> None:
    response = await client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": "0.1.0"}


async def test_ready_ok(client: AsyncClient) -> None:
    response = await client.get("/api/v1/health/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "ready", "database": "ok"}


async def test_ready_returns_503_when_database_is_down(client: AsyncClient) -> None:
    # Port 1 on localhost refuses connections immediately.
    dead_engine = create_async_engine(
        "postgresql+asyncpg://nobody:nothing@127.0.0.1:1/none", poolclass=NullPool
    )

    async def dead_db() -> AsyncIterator[AsyncSession]:
        async with async_sessionmaker(dead_engine)() as session:
            yield session

    app.dependency_overrides[get_db] = dead_db
    response = await client.get("/api/v1/health/ready")
    assert response.status_code == 503
