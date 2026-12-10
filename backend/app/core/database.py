"""Shared database metadata, connection settings, and request-scoped sessions."""

import os
import threading
from collections.abc import Iterator

from sqlalchemy import Engine, MetaData, create_engine
from sqlalchemy.orm import DeclarativeBase, Session

# Fixed in the first migration so every later revision gets predictable names.
NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


def database_url() -> str:
    """Return DATABASE_URL with the SQLAlchemy psycopg 3 driver selected.
    Supabase hands out ``postgresql://`` URLs; SQLAlchemy needs the driver name.
    """
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError(
            "DATABASE_URL is not set. Copy backend/.env.example to backend/.env "
            "and fill in the Supabase connection string."
        )
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url.removeprefix(prefix)
    return url


_engine: Engine | None = None
_engine_lock = threading.Lock()


def get_engine() -> Engine:
    """Create the engine on first use, so the API starts without DATABASE_URL."""
    global _engine
    with _engine_lock:
        if _engine is None:
            _engine = create_engine(database_url(), pool_pre_ping=True)
        return _engine


def dispose_engine() -> None:
    """Close pooled connections. The next get_engine() call builds a new engine."""
    global _engine
    with _engine_lock:
        if _engine is not None:
            _engine.dispose()
            _engine = None


def get_session() -> Iterator[Session]:
    """FastAPI dependency: one session per request. Endpoints commit their own work."""
    with Session(get_engine()) as session:
        yield session
