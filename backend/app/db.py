from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from .config import asyncpg_connect_args, settings

engine = create_async_engine(settings.database_url, connect_args=asyncpg_connect_args(),
                             pool_pre_ping=True, pool_size=10, max_overflow=10)
Session = async_sessionmaker(engine, expire_on_commit=False)


async def get_db():
    async with Session() as s:
        yield s
