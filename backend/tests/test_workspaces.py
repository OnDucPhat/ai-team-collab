import os
import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import event, select, text
from sqlalchemy.orm import Session

from app.core.database import dispose_engine, get_engine, get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.auth.models import User
from app.features.workspaces.models import Workspace, WorkspaceMember
from app.features.workspaces.service import create_workspace
from app.main import create_app

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
requires_database = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="TEST_DATABASE_URL is not set"
)
BACKEND_DIR = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("method", ["get", "post"])
def test_unauthenticated_request_fails_before_database_access(method):
    app = create_app()

    def unexpected_session():
        pytest.fail("Unauthenticated requests must not access the database")

    app.dependency_overrides[get_session] = unexpected_session
    with TestClient(app) as client:
        response = client.request(
            method,
            "/workspaces",
            json={"name": "Team"},
            headers={"X-User-Id": str(uuid.uuid4())},
            cookies={"access_token": "unverified-token"},
        )
    assert response.status_code == 401


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": ""},
        {"name": " \t\n "},
        {"name": "x" * 101},
        {"name": None},
        {"name": 123},
        {"name": "Team", "created_by": str(uuid.uuid4())},
        {"name": "Team", "role": "owner"},
    ],
)
def test_invalid_create_payload_is_rejected(body):
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(uuid.uuid4())
    app.dependency_overrides[get_session] = lambda: None
    with TestClient(app) as client:
        response = client.post("/workspaces", json=body)
    assert response.status_code == 422


@pytest.fixture
def workspace_client(monkeypatch):
    dispose_engine()
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    command.upgrade(config, "head")
    app = create_app()
    try:
        with Session(get_engine()) as session:
            alice = User(
                email="alice@example.com", password_hash="unused", display_name="Alice"
            )
            bob = User(
                email="bob@example.com", password_hash="unused", display_name="Bob"
            )
            session.add_all([alice, bob])
            session.commit()
            alice_id, bob_id = alice.id, bob.id
        app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(alice_id)
        with TestClient(app) as client:
            yield client, app, alice_id, bob_id
    finally:
        dispose_engine()
        command.downgrade(config, "base")


@requires_database
def test_create_persists_workspace_and_owner_and_list(workspace_client):
    client, _, alice_id, _ = workspace_client
    assert client.get("/workspaces").json() == []
    response = client.post("/workspaces", json={"name": "  Đội phát triển  "})
    assert response.status_code == 201
    workspace = response.json()
    assert workspace["name"] == "Đội phát triển"
    assert workspace["created_by"] == str(alice_id)
    assert workspace["role"] == "owner"
    assert workspace["created_at"] and workspace["updated_at"]
    with Session(get_engine()) as session:
        membership = session.get(
            WorkspaceMember, (uuid.UUID(workspace["id"]), alice_id)
        )
        assert membership.role == "owner"
    assert client.get("/workspaces").json() == [workspace]


@requires_database
def test_list_is_scoped_to_membership_and_preserves_role(workspace_client):
    client, app, alice_id, bob_id = workspace_client
    shared = client.post("/workspaces", json={"name": "Shared"}).json()
    client.post("/workspaces", json={"name": "Private"})
    with Session(get_engine()) as session:
        session.add(
            WorkspaceMember(
                workspace_id=uuid.UUID(shared["id"]), user_id=bob_id, role="member"
            )
        )
        session.commit()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(bob_id)
    response = client.get("/workspaces")
    assert response.status_code == 200
    assert [(row["id"], row["role"]) for row in response.json()] == [
        (shared["id"], "member")
    ]
    own = client.post("/workspaces", json={"name": "Bob's team"}).json()
    assert own["created_by"] == str(bob_id)
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(alice_id)
    assert own["id"] not in [row["id"] for row in client.get("/workspaces").json()]


@requires_database
def test_duplicate_names_are_allowed_and_list_order_is_stable(workspace_client):
    client, _, _, _ = workspace_client
    first = client.post("/workspaces", json={"name": "Team"}).json()
    second = client.post("/workspaces", json={"name": "Team"}).json()
    assert first["id"] != second["id"]
    assert [row["id"] for row in client.get("/workspaces").json()] == [
        second["id"],
        first["id"],
    ]


@requires_database
def test_membership_failure_rolls_back_workspace(workspace_client):
    _, _, alice_id, _ = workspace_client

    def fail_membership_insert(mapper, connection, target):
        raise RuntimeError("Simulated membership failure")

    event.listen(WorkspaceMember, "before_insert", fail_membership_insert)
    try:
        with Session(get_engine()) as session:
            with pytest.raises(RuntimeError, match="Simulated"):
                create_workspace(session, alice_id, "Must roll back")
            assert session.scalar(select(Workspace.id)) is None
    finally:
        event.remove(WorkspaceMember, "before_insert", fail_membership_insert)


@requires_database
def test_workspace_tables_have_rls_and_downgrade_preserves_users(workspace_client):
    client, _, _, _ = workspace_client
    client.post("/workspaces", json={"name": "Team"})
    with get_engine().connect() as connection:
        rows = connection.execute(
            text(
                "SELECT relname, relrowsecurity FROM pg_class "
                "WHERE relname IN ('workspaces', 'workspace_members')"
            )
        )
        assert dict(rows.all()) == {"workspaces": True, "workspace_members": True}
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    command.downgrade(config, "0001")
    with get_engine().connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM users")) == 2
    command.upgrade(config, "head")
