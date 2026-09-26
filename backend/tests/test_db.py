import pytest

from app.db import database_url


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
