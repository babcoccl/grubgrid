import asyncio
import os
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager

# Set before app import; real env vars outrank any developer .env file.
os.environ.update(
    APP_ENV="test",
    ALLOW_PUBLIC_REGISTRATION="true",
    COOKIE_SECURE="false",
    COOKIE_SAMESITE="lax",
    COOKIE_DOMAIN="",
)

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import make_url, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import Settings, get_settings
from app.core.database import Base, get_db
from app.main import app

ClientFactory = Callable[[], AbstractAsyncContextManager[AsyncClient]]

# Tests never touch the dev database: they use a sibling "<name>_test" database.
_base_url = make_url(get_settings().database_url)
TEST_DATABASE_URL = _base_url.set(database=f"{_base_url.database}_test")

# NullPool: no connection outlives the event loop of the test that opened it.
test_engine = create_async_engine(TEST_DATABASE_URL, poolclass=NullPool)
TestSession = async_sessionmaker(test_engine, expire_on_commit=False)


async def _reset_database() -> None:
    admin = create_async_engine(_base_url, poolclass=NullPool, isolation_level="AUTOCOMMIT")
    async with admin.connect() as conn:
        name = TEST_DATABASE_URL.database
        exists = await conn.scalar(
            text("SELECT 1 FROM pg_database WHERE datname = :name"), {"name": name}
        )
        if not exists:
            await conn.execute(text(f'CREATE DATABASE "{name}"'))
    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)


@pytest.fixture(scope="session", autouse=True)
def _database() -> None:
    asyncio.run(_reset_database())


async def _override_get_db() -> AsyncIterator[AsyncSession]:
    async with TestSession() as session:
        yield session


@pytest.fixture(autouse=True)
async def _clean_state() -> AsyncIterator[None]:
    app.dependency_overrides[get_db] = _override_get_db
    yield
    app.dependency_overrides.clear()
    tables = ", ".join(table.name for table in Base.metadata.sorted_tables)
    async with test_engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {tables} CASCADE"))


@pytest.fixture
def settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[Settings]:
    """The live settings object; attribute changes via monkeypatch are undone per test."""
    yield get_settings()


@pytest.fixture
def client_factory() -> ClientFactory:
    """Each client has its own cookie jar, i.e. acts as a separate browser."""

    @asynccontextmanager
    async def factory() -> AsyncIterator[AsyncClient]:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
            yield c

    return factory


@pytest.fixture
async def client(client_factory: ClientFactory) -> AsyncIterator[AsyncClient]:
    async with client_factory() as c:
        yield c
