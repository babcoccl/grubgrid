import asyncio
from logging.config import fileConfig

from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from alembic import context
from app.core.config import get_settings
from app.core.database import Base
from app.deals import models as deals_models  # noqa: F401  (registers tables on Base.metadata)
from app.households import models  # noqa: F401  (registers tables on Base.metadata)
from app.meals import models as meals_models  # noqa: F401  (registers tables on Base.metadata)
from app.planner import models as planner_models  # noqa: F401  (registers tables on Base.metadata)
from app.routines import models as routines_models  # noqa: F401  (registers tables on Base.metadata)
from app.shopping import models as shopping_models  # noqa: F401  (registers tables on Base.metadata)
from app.staples import models as staples_models  # noqa: F401  (registers tables on Base.metadata)

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata
database_url = get_settings().database_url


def run_migrations_offline() -> None:
    context.configure(url=database_url, target_metadata=target_metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata)
    with context.begin_transaction():
        context.run_migrations()


async def run_migrations_online() -> None:
    engine = create_async_engine(database_url, poolclass=NullPool)
    async with engine.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await engine.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    asyncio.run(run_migrations_online())
