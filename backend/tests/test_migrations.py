import io
import os
import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError

import app.models  # noqa: F401  (registers every table on Base.metadata)
from app.core.database import Base, database_url

BACKEND_DIR = Path(__file__).resolve().parents[1]

# These tests upgrade and downgrade the database, so they never use DATABASE_URL.
TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
requires_database = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="TEST_DATABASE_URL is not set"
)


def alembic_config(output_buffer: io.StringIO | None = None) -> Config:
    return Config(str(BACKEND_DIR / "alembic.ini"), output_buffer=output_buffer)


def insert_user(connection, email: str) -> None:
    connection.execute(
        text(
            "INSERT INTO users (email, password_hash, display_name) "
            "VALUES (:email, 'bcrypt-hash', 'Ada')"
        ),
        {"email": email},
    )


def test_categories_follow_the_merged_topic_migration_with_one_head():
    scripts = ScriptDirectory.from_config(alembic_config())
    assert scripts.get_heads() == ["c86e0066c001"]
    assert scripts.get_revision("c86e0066c001").down_revision == "b80e0045c001"
    assert scripts.get_revision("b80e0045c001").down_revision == "c5d83e7f1a20"
    assert scripts.get_revision("c5d83e7f1a20").down_revision == "f19a77d2c401"
    assert scripts.get_revision("f19a77d2c401").down_revision == "e87d0001c001"
    assert scripts.get_revision("e87d0001c001").down_revision == "b79e0055c001"
    assert scripts.get_revision("b79e0055c001").down_revision == "a79e0044c001"
    assert scripts.get_revision("a79e0044c001").down_revision == "4b5e89fafe4a"
    assert scripts.get_revision("4b5e89fafe4a").down_revision == "dc2355470d78"
    assert scripts.get_revision("dc2355470d78").down_revision == "0010"


def test_offline_sql_creates_users_with_row_level_security(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql://offline:offline@localhost/x")
    buffer = io.StringIO()

    command.upgrade(alembic_config(buffer), "head", sql=True)

    sql = buffer.getvalue()
    assert "CREATE TABLE users" in sql
    assert "ALTER TABLE users ENABLE ROW LEVEL SECURITY" in sql


@pytest.fixture
def migrated_engine(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = alembic_config()
    command.upgrade(config, "head")
    engine = create_engine(database_url())
    yield engine
    engine.dispose()
    command.downgrade(config, "base")


@requires_database
def test_users_table_matches_the_erd(migrated_engine):
    columns = {
        column["name"]: column
        for column in inspect(migrated_engine).get_columns("users")
    }

    assert set(columns) == {
        "id",
        "email",
        "password_hash",
        "session_version",
        "display_name",
        "avatar_url",
        "created_at",
        "updated_at",
    }
    assert [name for name, column in columns.items() if column["nullable"]] == [
        "avatar_url"
    ]


@requires_database
def test_database_fills_id_and_timestamps(migrated_engine):
    with migrated_engine.begin() as connection:
        insert_user(connection, "ada@example.com")
        row = connection.execute(
            text("SELECT id, created_at, updated_at FROM users")
        ).one()

    assert row.id is not None
    assert row.created_at is not None
    assert row.updated_at is not None


@requires_database
@pytest.mark.parametrize("second_email", ["ada@example.com", "Ada@Example.com"])
def test_duplicate_or_uppercase_email_is_rejected(migrated_engine, second_email):
    with migrated_engine.begin() as connection:
        insert_user(connection, "ada@example.com")

    with pytest.raises(IntegrityError), migrated_engine.begin() as connection:
        insert_user(connection, second_email)


@requires_database
def test_row_level_security_is_enabled(migrated_engine):
    with migrated_engine.connect() as connection:
        enabled = connection.execute(
            text(
                "SELECT relname, relrowsecurity FROM pg_class "
                "WHERE relname IN ('users', 'alembic_version')"
            )
        ).all()

    assert dict(enabled) == {"users": True, "alembic_version": True}


@requires_database
def test_models_match_the_migrations(migrated_engine):
    with migrated_engine.connect() as connection:
        context = MigrationContext.configure(connection, opts={"compare_type": True})
        assert compare_metadata(context, Base.metadata) == []


@requires_database
def test_category_expansion_supports_legacy_channel_writes(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = alembic_config()
    engine = create_engine(database_url())
    user, workspace, channel = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    values = {"u": user, "w": workspace, "c": channel}
    try:
        command.upgrade(config, "0010")
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO users (id,email,password_hash,display_name) "
                    "VALUES (:u,'legacy@example.com','hash','Legacy')"
                ),
                values,
            )
            connection.execute(
                text(
                    "INSERT INTO workspaces (id,name,created_by) "
                    "VALUES (:w,'Legacy',:u)"
                ),
                values,
            )
            connection.execute(
                text(
                    "INSERT INTO channels (id,workspace_id,name,visibility,created_by) "
                    "VALUES (:c,:w,'Before','public',:u)"
                ),
                values,
            )
        command.upgrade(config, "head")
        with engine.begin() as connection:
            row = connection.execute(
                text("SELECT category,sort FROM channels WHERE id=:c"), values
            ).one()
            assert tuple(row) == (None, 0)
            connection.execute(
                text("UPDATE channels SET category='Work',sort=7 WHERE id=:c"), values
            )
            connection.execute(
                text(
                    "UPDATE channels SET name='Legacy rename',archived_at=now() "
                    "WHERE id=:c"
                ),
                values,
            )
            row = connection.execute(
                text("SELECT category,sort FROM channels WHERE id=:c"), values
            ).one()
            assert tuple(row) == ("Work", 7)
            connection.execute(
                text(
                    "INSERT INTO channels (workspace_id,name,visibility,created_by) "
                    "VALUES (:w,'After','public',:u)"
                ),
                values,
            )
            row = connection.execute(
                text("SELECT category,sort FROM channels WHERE name='After'")
            ).one()
            assert tuple(row) == (None, 0)
    finally:
        engine.dispose()
        command.downgrade(config, "base")


@requires_database
def test_type_expansion_preserves_legacy_rows_inserts_and_writes(
    monkeypatch,
):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = alembic_config()
    engine = create_engine(database_url())
    values = {"u": uuid.uuid4(), "w": uuid.uuid4(), "c": uuid.uuid4()}
    try:
        command.upgrade(config, "dc2355470d78")
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO users (id,email,password_hash,display_name) "
                    "VALUES (:u,'legacy@example.com','hash','Legacy')"
                ),
                values,
            )
            connection.execute(
                text(
                    "INSERT INTO workspaces (id,name,created_by) "
                    "VALUES (:w,'Legacy',:u)"
                ),
                values,
            )
            connection.execute(
                text(
                    "INSERT INTO channels (id,workspace_id,name,visibility,created_by) "
                    "VALUES (:c,:w,'Before','public',:u)"
                ),
                values,
            )
        command.upgrade(config, "head")
        with engine.begin() as connection:
            assert (
                connection.scalar(text("SELECT type FROM channels WHERE id=:c"), values)
                == "text"
            )
            connection.execute(
                text(
                    "INSERT INTO channels (workspace_id,name,visibility,created_by) "
                    "VALUES (:w,'After','public',:u)"
                ),
                values,
            )
            assert (
                connection.scalar(text("SELECT type FROM channels WHERE name='After'"))
                == "text"
            )
            connection.execute(
                text("UPDATE channels SET type='announcement' WHERE id=:c"), values
            )
            connection.execute(
                text(
                    "UPDATE channels SET name='Legacy rename',archived_at=now() "
                    "WHERE id=:c"
                ),
                values,
            )
            assert (
                connection.scalar(text("SELECT type FROM channels WHERE id=:c"), values)
                == "announcement"
            )
        for invalid in ["voice", "", None]:
            with pytest.raises(IntegrityError):
                with engine.begin() as connection:
                    connection.execute(
                        text("UPDATE channels SET type=:invalid WHERE id=:c"),
                        {**values, "invalid": invalid},
                    )
    finally:
        engine.dispose()
        command.downgrade(config, "base")


@requires_database
def test_topic_upgrade_preserves_legacy_channel_reads_and_writes(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = alembic_config()
    engine = create_engine(database_url())
    parameters = {
        "user": uuid.uuid4(),
        "workspace": uuid.uuid4(),
        "channel": uuid.uuid4(),
    }
    insert_channel = text(
        "INSERT INTO channels (id, workspace_id, name, visibility, created_by) "
        "VALUES (:channel, :workspace, :name, 'public', :user)"
    )
    try:
        command.upgrade(config, "0009")
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO users (id, email, password_hash, display_name) "
                    "VALUES (:user, 'topic-migration@example.com', 'hash', 'Migration')"
                ),
                parameters,
            )
            connection.execute(
                text(
                    "INSERT INTO workspaces (id, name, created_by) "
                    "VALUES (:workspace, 'Legacy', :user)"
                ),
                parameters,
            )
            connection.execute(insert_channel, {**parameters, "name": "Before upgrade"})
        command.upgrade(config, "head")
        columns = {
            column["name"]: column for column in inspect(engine).get_columns("channels")
        }
        assert columns["topic"]["nullable"]
        assert columns["topic"]["type"].length == 250
        with engine.begin() as connection:
            assert connection.execute(
                text("SELECT name, topic FROM channels")
            ).one() == ("Before upgrade", None)
            connection.execute(
                text("UPDATE channels SET topic='Preserved topic' WHERE id=:channel"),
                parameters,
            )
            # Old application writes omit topic, including after application rollback.
            connection.execute(
                text("UPDATE channels SET name='Legacy rename' WHERE id=:channel"),
                parameters,
            )
            connection.execute(
                insert_channel,
                {**parameters, "channel": uuid.uuid4(), "name": "After upgrade"},
            )
            assert (
                connection.scalar(
                    text("SELECT topic FROM channels WHERE id=:channel"), parameters
                )
                == "Preserved topic"
            )
            assert (
                connection.scalar(
                    text("SELECT topic FROM channels WHERE name='After upgrade'")
                )
                is None
            )
        command.downgrade(config, "0009")
        with engine.connect() as connection:
            assert connection.scalar(text("SELECT count(*) FROM channels")) == 2
    finally:
        engine.dispose()
        command.downgrade(config, "base")


@requires_database
def test_downgrade_removes_users(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = alembic_config()
    command.upgrade(config, "head")

    command.downgrade(config, "base")

    engine = create_engine(database_url())
    try:
        assert not inspect(engine).has_table("users")
    finally:
        engine.dispose()


@requires_database
def test_channel_upgrade_preserves_existing_workspace_reads_and_writes(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = alembic_config()
    engine = create_engine(database_url())
    user_id, workspace_id = uuid.uuid4(), uuid.uuid4()
    parameters = {"user": user_id, "workspace": workspace_id}
    try:
        command.upgrade(config, "0007")
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO users (id, email, password_hash, display_name) "
                    "VALUES (:user, 'migration@example.com', 'hash', 'Migration')"
                ),
                parameters,
            )
            connection.execute(
                text(
                    "INSERT INTO workspaces (id, name, created_by) "
                    "VALUES (:workspace, 'Before channel upgrade', :user)"
                ),
                parameters,
            )
            connection.execute(
                text(
                    "INSERT INTO workspace_members (workspace_id, user_id, role) "
                    "VALUES (:workspace, :user, 'owner')"
                ),
                parameters,
            )
            connection.execute(
                text(
                    "INSERT INTO workspace_preferences (user_id, workspace_id) "
                    "VALUES (:user, :workspace)"
                ),
                parameters,
            )

        command.upgrade(config, "head")
        assert inspect(engine).has_table("channels")
        assert inspect(engine).has_table("channel_members")
        with engine.begin() as connection:
            assert (
                connection.scalar(
                    text(
                        "SELECT workspace_id FROM workspace_preferences "
                        "WHERE user_id=:user"
                    ),
                    parameters,
                )
                == workspace_id
            )
            assert (
                connection.scalar(
                    text("SELECT name FROM workspaces WHERE id=:workspace"), parameters
                )
                == "Before channel upgrade"
            )
            connection.execute(
                text(
                    "UPDATE workspaces SET name='After channel upgrade' "
                    "WHERE id=:workspace"
                ),
                parameters,
            )
            connection.execute(
                text("DELETE FROM workspace_preferences WHERE user_id=:user"),
                parameters,
            )
            connection.execute(
                text(
                    "INSERT INTO workspace_preferences (user_id, workspace_id) "
                    "VALUES (:user, :workspace)"
                ),
                parameters,
            )

        command.downgrade(config, "0007")
        assert not inspect(engine).has_table("channels")
        with engine.connect() as connection:
            assert (
                connection.scalar(
                    text("SELECT name FROM workspaces WHERE id=:workspace"), parameters
                )
                == "After channel upgrade"
            )
            assert (
                connection.scalar(
                    text(
                        "SELECT workspace_id FROM workspace_preferences "
                        "WHERE user_id=:user"
                    ),
                    parameters,
                )
                == workspace_id
            )
    finally:
        engine.dispose()
        command.downgrade(config, "base")


@requires_database
def test_conversations_are_guarded_private_text_channels_and_downgrade_cleanly(
    monkeypatch,
):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = alembic_config()
    engine = create_engine(database_url())
    values = {"u": uuid.uuid4(), "w": uuid.uuid4(), "c": uuid.uuid4()}
    insert = text(
        "INSERT INTO channels (workspace_id,name,visibility,type,created_by,"
        "conversation_type) VALUES (:w,:n,'private','text',:u,:k)"
    )
    try:
        command.upgrade(config, "a79e0044c001")
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO users (id,email,password_hash,display_name) "
                    "VALUES (:u,'legacy@example.com','hash','Legacy')"
                ),
                values,
            )
            connection.execute(
                text(
                    "INSERT INTO workspaces (id,name,created_by) "
                    "VALUES (:w,'Legacy',:u)"
                ),
                values,
            )
            connection.execute(
                text(
                    "INSERT INTO channels (id,workspace_id,name,visibility,created_by) "
                    "VALUES (:c,:w,'Before','public',:u)"
                ),
                values,
            )
        command.upgrade(config, "e87d0001c001")
        with engine.begin() as connection:
            # The previous app keeps writing text channels without a conversation type.
            connection.execute(
                text(
                    "INSERT INTO channels (workspace_id,name,visibility,created_by) "
                    "VALUES (:w,'After','public',:u)"
                ),
                values,
            )
            connection.execute(
                text("UPDATE channels SET name='Renamed' WHERE id=:c"), values
            )
            connection.execute(insert, {**values, "n": "direct:a:b", "k": "direct"})
            # Group names stay free to repeat; only direct keys are unique.
            connection.execute(insert, {**values, "n": "group:x", "k": "group"})
            connection.execute(insert, {**values, "n": "group:x", "k": "group"})
        full_insert = text(
            "INSERT INTO channels (workspace_id,name,visibility,type,created_by,"
            "conversation_type) VALUES (:w,:n,:v,:t,:u,:k)"
        )
        rejected = [
            {"n": "direct:a:b", "v": "private", "t": "text", "k": "direct"},
            {"n": "x", "v": "public", "t": "text", "k": "direct"},
            {"n": "y", "v": "private", "t": "announcement", "k": "group"},
        ]
        for row in rejected:
            with pytest.raises(IntegrityError):
                with engine.begin() as connection:
                    connection.execute(full_insert, {**values, **row})
        with engine.connect() as connection:
            assert (
                connection.scalar(
                    text(
                        "SELECT count(*) FROM pg_trigger WHERE tgname LIKE "
                        "'%conversation%' AND NOT tgisinternal"
                    )
                )
                == 3
            )
        command.downgrade(config, "b79e0055c001")
        with engine.begin() as connection:
            assert (
                connection.scalar(
                    text(
                        "SELECT count(*) FROM information_schema.columns "
                        "WHERE table_name='channels' "
                        "AND column_name='conversation_type'"
                    )
                )
                == 0
            )
            assert connection.scalar(text("SELECT count(*) FROM channels")) == 2
            assert (
                connection.scalar(
                    text(
                        "SELECT count(*) FROM pg_trigger WHERE tgname LIKE "
                        "'%conversation%' AND NOT tgisinternal"
                    )
                )
                == 0
            )
    finally:
        engine.dispose()
        command.downgrade(config, "base")


@requires_database
def test_message_edit_expansion_keeps_legacy_writes_and_scrubs_deletions(
    monkeypatch,
):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = alembic_config()
    engine = create_engine(database_url())
    ids = {name: uuid.uuid4() for name in ("u", "w", "c", "m", "r")}
    legacy_insert = text(
        "INSERT INTO messages (id,channel_id,author_id,client_request_id,content) "
        "VALUES (:id,:c,:u,gen_random_uuid(),:content)"
    )
    try:
        # Known develop pair after #64: serving e87d0001c001 (2fd055f), previous
        # b79e0055c001 (232417d). Neither app writes edited_at/deleted_at.
        command.upgrade(config, "e87d0001c001")
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO users (id,email,password_hash,display_name) "
                    "VALUES (:u,'legacy@example.com','hash','Legacy')"
                ),
                ids,
            )
            connection.execute(
                text("INSERT INTO workspaces (id,name,created_by) VALUES (:w,'W',:u)"),
                ids,
            )
            connection.execute(
                text(
                    "INSERT INTO channels (id,workspace_id,name,visibility,created_by) "
                    "VALUES (:c,:w,'General','public',:u)"
                ),
                ids,
            )
            connection.execute(legacy_insert, {**ids, "id": ids["m"], "content": "Old"})
        command.upgrade(config, "c5d83e7f1a20")
        with engine.begin() as connection:
            row = connection.execute(
                text("SELECT content,edited_at,deleted_at FROM messages WHERE id=:m"),
                ids,
            ).one()
            assert tuple(row) == ("Old", None, None)
            # The currently serving and previous retained apps omit the new columns.
            connection.execute(legacy_insert, {**ids, "id": ids["r"], "content": "Hi"})
        for content, deleted in (("  ", False), ("Kept", True)):
            with pytest.raises(IntegrityError), engine.begin() as connection:
                connection.execute(
                    text(
                        "UPDATE messages SET content=:content, deleted_at="
                        "CASE WHEN :deleted THEN now() END WHERE id=:m"
                    ),
                    {**ids, "content": content, "deleted": deleted},
                )
        with engine.begin() as connection:
            connection.execute(
                text("UPDATE messages SET content='',deleted_at=now() WHERE id=:m"),
                ids,
            )
        command.downgrade(config, "e87d0001c001")
        with engine.begin() as connection:
            assert (
                connection.scalar(text("SELECT content FROM messages WHERE id=:m"), ids)
                == "[deleted]"
            )
            with pytest.raises(IntegrityError), connection.begin_nested():
                connection.execute(
                    text("UPDATE messages SET content=' ' WHERE id=:r"), ids
                )
    finally:
        engine.dispose()
        command.downgrade(config, "base")


@requires_database
def test_attachment_migration_allows_file_only_messages_and_keeps_deletions_empty(
    monkeypatch,
):
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = alembic_config()
    engine = create_engine(database_url())
    ids = {name: uuid.uuid4() for name in ("u", "w", "c", "m", "f")}
    insert = text(
        "INSERT INTO messages (id,channel_id,author_id,client_request_id,content) "
        "VALUES (:id,:c,:u,gen_random_uuid(),:content)"
    )
    try:
        # Serving develop after #62 is b80e0045c001; it writes nonblank live text
        # and erases text on delete.
        command.upgrade(config, "b80e0045c001")
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO users (id,email,password_hash,display_name) "
                    "VALUES (:u,'files@example.com','hash','Files')"
                ),
                ids,
            )
            connection.execute(
                text("INSERT INTO workspaces (id,name,created_by) VALUES (:w,'W',:u)"),
                ids,
            )
            connection.execute(
                text(
                    "INSERT INTO channels (id,workspace_id,name,visibility,created_by) "
                    "VALUES (:c,:w,'General','public',:u)"
                ),
                ids,
            )
            connection.execute(insert, {**ids, "id": ids["m"], "content": "Old"})
        command.upgrade(config, "c86e0066c001")
        with engine.begin() as connection:
            connection.execute(insert, {**ids, "id": ids["f"], "content": ""})
            connection.execute(
                text("UPDATE messages SET content='',deleted_at=now() WHERE id=:m"),
                ids,
            )
        for statement in (
            "UPDATE messages SET content='Kept' WHERE id=:m",
            "UPDATE messages SET content=repeat('x', 5001) WHERE id=:f",
        ):
            with pytest.raises(IntegrityError), engine.begin() as connection:
                connection.execute(text(statement), ids)
        # A downgrade must not invent text for file-only messages, so it refuses.
        with pytest.raises(IntegrityError):
            command.downgrade(config, "c5d83e7f1a20")
        with engine.begin() as connection:
            assert connection.scalar(
                text("SELECT to_regclass('message_attachments') IS NOT NULL")
            )
            connection.execute(text("DELETE FROM messages WHERE id=:f"), ids)
        command.downgrade(config, "c5d83e7f1a20")
        with pytest.raises(IntegrityError), engine.begin() as connection:
            connection.execute(insert, {**ids, "id": ids["f"], "content": " "})
        command.upgrade(config, "head")
        command.downgrade(config, "c5d83e7f1a20")
        command.upgrade(config, "head")
    finally:
        engine.dispose()
        command.downgrade(config, "base")
