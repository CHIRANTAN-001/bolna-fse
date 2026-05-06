from contextlib import asynccontextmanager
from typing import AsyncGenerator, Any, Union
import logging

import asyncpg
from asyncpg import Connection, Pool
from asyncpg.pool import PoolConnectionProxy

from .config import settings

logger = logging.getLogger(__name__)

# Define a custom type for the database connection
DBConnection = Union[asyncpg.Connection, PoolConnectionProxy]

class Database:
    def __init__(self) -> None:
        self._pool: Pool | None = None

    @property
    def pool(self) -> Pool:
        if self._pool is None:
            raise RuntimeError("Database pool is not initialized. Call connect() first.")
        return self._pool

    async def connect(self) -> None:
        if self._pool is not None:
            return

        pool_options: dict[str, Any] = {
            "min_size": settings.db_pool_min_size,
            "max_size": settings.db_pool_max_size,
        }

        if settings.database_url:
            self._pool = await asyncpg.create_pool(
                dsn=settings.database_url,
                **pool_options,
            )
            return

        self._pool = await asyncpg.create_pool(
            host=settings.db_host,
            port=settings.db_port,
            database=settings.db_name,
            user=settings.db_user,
            password=settings.db_password,
            **pool_options,
        )

    async def disconnect(self) -> None:
        if self._pool is None:
            return

        await self._pool.close()
        self._pool = None

    @asynccontextmanager
    async def connection(self) -> AsyncGenerator[DBConnection]:
        async with self.pool.acquire() as connection:
            yield connection


database = Database()


async def connect_db() -> None:
    await database.connect()


async def disconnect_db() -> None:
    await database.disconnect()
