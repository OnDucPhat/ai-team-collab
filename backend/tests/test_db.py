import pytest
from fastapi.testclient import TestClient

from app.core.database import database_url, dispose_engine, get_engine
from app.main import create_app

LOCAL_URL = "postgresql://postgres:secret@localhost:5432/postgres"


@pytest.fixture
def fresh_engine():
    dispose_engine()
    yield
    dispose_engine()


@pytest.mark.parametrize(
    ("configured", "expected"),
    [
        (
            "postgresql://postgres.ref:secret@pooler.supabase.com:5432/postgres",
            "postgresql+psycopg://postgres.ref:secret@pooler.supabase.com:5432/postgres",
        ),
        (
            "postgres://postgres:secret@localhost:5432/postgres",
            "postgresql+psycopg://postgres:secret@localhost:5432/postgres",
        ),
        (
            "postgresql+psycopg://postgres:secret@localhost:5432/postgres",
            "postgresql+psycopg://postgres:secret@localhost:5432/postgres",
        ),
    ],
)
def test_database_url_selects_the_psycopg_driver(monkeypatch, configured, expected):
    monkeypatch.setenv("DATABASE_URL", configured)

    assert database_url() == expected


def test_missing_database_url_explains_where_to_set_it(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)

    with pytest.raises(RuntimeError, match=r"backend/\.env\.example"):
        database_url()


def test_engine_needs_database_url_only_when_first_used(monkeypatch, fresh_engine):
    monkeypatch.delenv("DATABASE_URL", raising=False)

    with pytest.raises(RuntimeError, match="DATABASE_URL is not set"):
        get_engine()


def test_engine_is_built_once_and_rebuilt_after_dispose(monkeypatch, fresh_engine):
    monkeypatch.setenv("DATABASE_URL", LOCAL_URL)

    engine = get_engine()
    assert engine.url.drivername == "postgresql+psycopg"
    assert get_engine() is engine

    dispose_engine()
    assert get_engine() is not engine


def test_app_shutdown_disposes_the_engine(monkeypatch, fresh_engine):
    monkeypatch.setenv("DATABASE_URL", LOCAL_URL)

    with TestClient(create_app()):
        engine = get_engine()

    assert get_engine() is not engine
