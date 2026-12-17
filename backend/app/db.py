from urllib.parse import parse_qs, urlencode, urlparse, urlunparse

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass


def normalize_db_url(url: str) -> tuple[str, dict[str, object]]:
    """Normalize Postgres/SQLite URLs for async drivers and extract asyncpg SSL args."""
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql+asyncpg://", 1)
    elif url.startswith("postgresql://") and "+asyncpg" not in url:
        url = url.replace("postgresql://", "postgresql+asyncpg://", 1)

    if url.startswith("sqlite"):
        return url, {"check_same_thread": False, "timeout": 30}

    parsed = urlparse(url)
    query = parse_qs(parsed.query, keep_blank_values=True)
    connect_args: dict[str, object] = {}
    if "sslmode" in query:
        ssl_mode = query.pop("sslmode")[0]
        if ssl_mode and ssl_mode != "disable":
            connect_args["ssl"] = ssl_mode
    elif parsed.hostname and parsed.hostname.endswith((".supabase.co", ".supabase.com")):
        connect_args["ssl"] = "require"

    pgbouncer_flag = query.pop("pgbouncer", [""])[0].lower()
    if parsed.port == 6543 or pgbouncer_flag == "true":
        connect_args["statement_cache_size"] = 0

    cleaned_query = urlencode({k: v[0] for k, v in query.items()})
    normalized = urlunparse(parsed._replace(query=cleaned_query))
    return normalized, connect_args


def make_engine(database_url: str) -> AsyncEngine:
    url, connect_args = normalize_db_url(database_url)
    is_sqlite = url.startswith("sqlite")
    kwargs: dict[str, object] = {
        "echo": False,
        "connect_args": connect_args,
        "pool_pre_ping": not is_sqlite,
    }
    if not is_sqlite:
        # Supabase's free session pool observed in production caps clients at 15.
        # Leave room for health/dashboard requests and external administration;
        # do not configure 10 + 10 connections against that smaller hard limit.
        kwargs["pool_size"] = 8
        kwargs["max_overflow"] = 0
        kwargs["pool_timeout"] = 30
    engine = create_async_engine(url, **kwargs)
    if is_sqlite:

        @event.listens_for(engine.sync_engine, "connect")
        def _enable_sqlite_foreign_keys(dbapi_connection: object, _connection_record: object) -> None:
            # Match Postgres FK enforcement locally so insert ordering bugs surface in tests.
            cursor = dbapi_connection.cursor()  # type: ignore[attr-defined]
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return engine


def make_session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
