import io
from pathlib import Path

from alembic import command
from alembic.config import Config


def test_attachment_migration_uses_existing_constraint_name(monkeypatch):
    monkeypatch.setenv(
        "DATABASE_URL", "postgresql+psycopg://local:local@localhost/disposable"
    )
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.set_main_option(
        "script_location", str(Path(__file__).resolve().parents[1] / "migrations")
    )
    output = io.StringIO()
    config.output_buffer = output
    command.upgrade(config, "c5d83e7f1a20:c86e0066c001", sql=True)
    sql = output.getvalue()
    assert "DROP CONSTRAINT ck_messages_content_state;" in sql
    assert "ADD CONSTRAINT ck_messages_content_state CHECK" in sql
    assert "ck_messages_ck_messages_content_state" not in sql
    assert "ck_messages_content_length" not in sql
    assert "ENABLE ROW LEVEL SECURITY" in sql
    assert "ON DELETE SET NULL" in sql


def test_attachment_downgrade_uses_existing_constraint_name(monkeypatch):
    monkeypatch.setenv(
        "DATABASE_URL", "postgresql+psycopg://local:local@localhost/disposable"
    )
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.set_main_option(
        "script_location", str(Path(__file__).resolve().parents[1] / "migrations")
    )
    output = io.StringIO()
    config.output_buffer = output
    command.downgrade(config, "c86e0066c001:c5d83e7f1a20", sql=True)
    sql = output.getvalue()
    assert "DROP CONSTRAINT ck_messages_content_state;" in sql
    assert "length(trim(content)) BETWEEN 1 AND 5000" in sql
    assert "ck_messages_ck_messages_content_state" not in sql
