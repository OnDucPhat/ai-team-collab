import os
import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import event, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import dispose_engine, get_engine, get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.auth.models import User
from app.features.workspaces.models import Workspace, WorkspaceMember
from app.features.workspaces.service import (
    create_workspace,
    delete_workspace,
    update_workspace,
)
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
        pytest.param({"name": "a\u0000b"}, id="nul-character"),
        {"name": "😀" * 101},
        {"name": "a\nb"},
        {"name": "a\tb"},
        {"name": "a\x7fb"},
        {"name": "a\x85b"},
        {"name": "\tTeam"},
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
        for relation in (
            "workspaces",
            "workspace_members",
            "ix_workspace_members_user_id",
        ):
            assert (
                connection.scalar(
                    text("SELECT to_regclass(:relation)"), {"relation": relation}
                )
                is None
            )
    command.upgrade(config, "head")


@requires_database
@pytest.mark.parametrize("name", ["x" * 100, "😀" * 100], ids=["ascii", "emoji"])
def test_100_character_name_is_stored_unchanged(workspace_client, name):
    client, _, _, _ = workspace_client
    response = client.post("/workspaces", json={"name": name})
    assert response.status_code == 201
    assert response.json()["name"] == name
    with Session(get_engine()) as session:
        assert session.get(Workspace, uuid.UUID(response.json()["id"])).name == name


@requires_database
def test_nul_is_rejected_without_creating_database_records(workspace_client):
    client, _, _, _ = workspace_client
    response = client.post("/workspaces", json={"name": "a\u0000b"})
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "name"]
    with get_engine().connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM workspaces")) == 0
        assert connection.scalar(text("SELECT count(*) FROM workspace_members")) == 0


@requires_database
def test_user_without_memberships_gets_empty_list(workspace_client):
    client, app, _, bob_id = workspace_client
    assert client.post("/workspaces", json={"name": "Alice only"}).status_code == 201
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(bob_id)
    response = client.get("/workspaces")
    assert response.status_code == 200
    assert response.json() == []


@requires_database
def test_verified_middleware_state_uses_real_identity_dependency(workspace_client):
    _, _, alice_id, _ = workspace_client
    app = create_app()

    @app.middleware("http")
    async def verified_identity(request, call_next):
        request.state.current_user = AuthenticatedUser(id=alice_id)
        return await call_next(request)

    # No dependency override: exercise the production get_current_user implementation.
    with TestClient(app) as client:
        created = client.post("/workspaces", json={"name": "Verified team"})
        assert created.status_code == 201
        assert created.json()["created_by"] == str(alice_id)
        listed = client.get("/workspaces")
        assert listed.status_code == 200
        assert listed.json() == [created.json()]


@pytest.mark.parametrize(
    "identity", [None, {"id": str(uuid.uuid4())}, uuid.uuid4(), "user"]
)
@pytest.mark.parametrize("method", ["get", "post"])
def test_wrong_identity_state_type_is_unauthorized(identity, method):
    app = create_app()

    @app.middleware("http")
    async def wrong_identity(request, call_next):
        request.state.current_user = identity
        return await call_next(request)

    def unexpected_session():
        pytest.fail("Invalid identity must not reach the database")

    app.dependency_overrides[get_session] = unexpected_session
    with TestClient(app) as client:
        response = client.request(method, "/workspaces", json={"name": "Team"})
    assert response.status_code == 401


@requires_database
@pytest.mark.parametrize("name", ["", "   "])
def test_database_rejects_blank_workspace_name(workspace_client, name):
    _, _, alice_id, _ = workspace_client
    with pytest.raises(IntegrityError) as caught, get_engine().begin() as connection:
        connection.execute(
            text("INSERT INTO workspaces (name, created_by) VALUES (:name, :user)"),
            {"name": name, "user": alice_id},
        )
    assert caught.value.orig.diag.constraint_name == "ck_workspaces_name_not_blank"


@requires_database
def test_database_rejects_invalid_role(workspace_client):
    client, _, _, _ = workspace_client
    workspace = client.post("/workspaces", json={"name": "Team"}).json()
    with pytest.raises(IntegrityError) as caught, get_engine().begin() as connection:
        connection.execute(
            text(
                "UPDATE workspace_members SET role = 'superadmin' "
                "WHERE workspace_id = :id"
            ),
            {"id": uuid.UUID(workspace["id"])},
        )
    assert caught.value.orig.diag.constraint_name == "ck_workspace_members_role_valid"


@requires_database
def test_database_rejects_duplicate_membership(workspace_client):
    client, _, alice_id, _ = workspace_client
    workspace = client.post("/workspaces", json={"name": "Team"}).json()
    with pytest.raises(IntegrityError) as caught, get_engine().begin() as connection:
        connection.execute(
            text(
                "INSERT INTO workspace_members (workspace_id, user_id, role) "
                "VALUES (:id, :user, 'member')"
            ),
            {"id": uuid.UUID(workspace["id"]), "user": alice_id},
        )
    assert caught.value.orig.diag.constraint_name == "pk_workspace_members"


@requires_database
def test_database_cascades_memberships_when_workspace_is_deleted(workspace_client):
    client, _, _, _ = workspace_client
    workspace = client.post("/workspaces", json={"name": "Team"}).json()
    with get_engine().begin() as connection:
        connection.execute(
            text("DELETE FROM workspaces WHERE id = :id"),
            {"id": uuid.UUID(workspace["id"])},
        )
        assert connection.scalar(text("SELECT count(*) FROM workspace_members")) == 0
        assert connection.scalar(text("SELECT count(*) FROM users")) == 2


@requires_database
@pytest.mark.parametrize(
    "method,allowed", [("patch", {"owner", "admin"}), ("delete", {"owner"})]
)
@pytest.mark.parametrize("role", ["owner", "admin", "member", None])
def test_workspace_mutation_permissions(workspace_client, method, allowed, role):
    client, app, _, bob_id = workspace_client
    workspace = client.post("/workspaces", json={"name": "Original"}).json()
    workspace_id = uuid.UUID(workspace["id"])
    if role:
        with Session(get_engine()) as session:
            session.add(
                WorkspaceMember(workspace_id=workspace_id, user_id=bob_id, role=role)
            )
            session.commit()
    # Bob is never the creator: permission comes from membership, not created_by.
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(bob_id)
    response = client.request(
        method,
        f"/workspaces/{workspace_id}",
        json={"name": "Renamed"},
        headers={"Origin": "http://testserver"},
    )
    expected = (
        (200 if method == "patch" else 204)
        if role in allowed
        else (404 if role is None else 403)
    )
    assert response.status_code == expected
    assert response.headers["cache-control"] == "no-store"
    with Session(get_engine()) as session:
        stored = session.get(Workspace, workspace_id)
        if expected == 204:
            assert response.content == b""
            assert stored is None
            assert session.scalar(select(WorkspaceMember.workspace_id)) is None
            assert len(session.scalars(select(User)).all()) == 2
        else:
            assert stored.name == ("Renamed" if expected == 200 else "Original")
            if expected == 200:
                assert response.json()["role"] == role
                assert response.json()["created_by"] == workspace["created_by"]
                assert response.json()["created_at"] == workspace["created_at"]
                assert response.json()["updated_at"] > workspace["updated_at"]
                assert client.get("/workspaces").json()[0]["name"] == "Renamed"


@requires_database
@pytest.mark.parametrize("name", ["  New team  ", "x" * 100, "😀" * 100])
def test_workspace_rename_boundaries(workspace_client, name):
    client, _, _, _ = workspace_client
    workspace = client.post("/workspaces", json={"name": "Original"}).json()
    response = client.patch(
        f"/workspaces/{workspace['id']}",
        json={"name": name},
        headers={"Origin": "http://testserver"},
    )
    assert response.status_code == 200
    assert response.json()["name"] == name.strip()
    with Session(get_engine()) as session:
        assert session.get(Workspace, uuid.UUID(workspace["id"])).name == name.strip()


@requires_database
@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": ""},
        {"name": "  "},
        {"name": "a\u0000b"},
        {"name": "a\nb"},
        {"name": "x" * 101},
        {"name": "😀" * 101},
        {"name": None},
        {"name": 12},
        {"name": "New", "role": "owner"},
    ],
)
def test_invalid_rename_leaves_workspace_unchanged(workspace_client, body):
    client, _, _, _ = workspace_client
    workspace = client.post("/workspaces", json={"name": "Original"}).json()
    response = client.patch(
        f"/workspaces/{workspace['id']}",
        json=body,
        headers={"Origin": "http://testserver"},
    )
    assert response.status_code == 422
    assert client.get("/workspaces").json() == [workspace]


@requires_database
@pytest.mark.parametrize("method", ["patch", "delete"])
def test_missing_workspace_returns_404(workspace_client, method):
    client, _, _, _ = workspace_client
    response = client.request(
        method,
        f"/workspaces/{uuid.uuid4()}",
        json={"name": "New"},
        headers={"Origin": "http://testserver"},
    )
    assert response.status_code == 404


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_workspace_mutations_require_identity_before_database(method):
    app = create_app()

    def unexpected_session():
        pytest.fail("Unauthenticated mutation accessed database")

    app.dependency_overrides[get_session] = unexpected_session
    with TestClient(app) as client:
        assert (
            client.request(
                method,
                f"/workspaces/{uuid.uuid4()}",
                json={"name": "New"},
                headers={"Origin": "http://testserver"},
            ).status_code
            == 401
        )


@pytest.mark.parametrize("method", ["patch", "delete"])
@pytest.mark.parametrize("origin", [None, "https://foreign.invalid", "null"])
def test_workspace_mutations_reject_untrusted_origin(method, origin):
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(uuid.uuid4())

    def unexpected_session():
        pytest.fail("Foreign mutation accessed database")

    app.dependency_overrides[get_session] = unexpected_session
    with TestClient(app) as client:
        response = client.request(
            method,
            f"/workspaces/{uuid.uuid4()}",
            json={"name": "New"},
            headers={} if origin is None else {"Origin": origin},
        )
    assert response.status_code == 403


def test_workspace_edit_delete_with_real_session(profile_client):
    client = profile_client
    created = client.post("/workspaces", json={"name": "Session team"}).json()
    url = f"/workspaces/{created['id']}"
    assert (
        client.patch(
            url, json={"name": "Updated team"}, headers={"Origin": "http://testserver"}
        ).status_code
        == 200
    )
    assert (
        client.delete(url, headers={"Origin": "http://testserver"}).status_code == 204
    )
    assert client.get("/workspaces").json() == []
    assert (
        client.delete(url, headers={"Origin": "http://testserver"}).status_code == 404
    )


@requires_database
@pytest.mark.parametrize("operation", ["rename", "delete"])
def test_workspace_mutation_rolls_back_on_commit_failure(workspace_client, operation):
    client, _, alice_id, _ = workspace_client
    created = client.post("/workspaces", json={"name": "Keep this team"}).json()
    workspace_id = uuid.UUID(created["id"])
    with Session(get_engine()) as session:

        def fail_commit(_session):
            raise RuntimeError("Simulated commit failure")

        event.listen(session, "before_commit", fail_commit)
        with pytest.raises(RuntimeError, match="Simulated commit failure"):
            if operation == "rename":
                update_workspace(session, workspace_id, alice_id, "Must roll back")
            else:
                delete_workspace(session, workspace_id, alice_id)
        event.remove(session, "before_commit", fail_commit)
        assert session.get(Workspace, workspace_id).name == "Keep this team"
        assert session.get(WorkspaceMember, (workspace_id, alice_id)).role == "owner"


@requires_database
def test_deletion_does_not_affect_other_workspaces(workspace_client):
    client, _, alice_id, _ = workspace_client
    first = client.post("/workspaces", json={"name": "Remove"}).json()
    second = client.post("/workspaces", json={"name": "Keep"}).json()
    assert (
        client.delete(
            f"/workspaces/{first['id']}", headers={"Origin": "http://testserver"}
        ).status_code
        == 204
    )
    assert client.get("/workspaces").json() == [second]
    with Session(get_engine()) as session:
        assert (
            session.get(WorkspaceMember, (uuid.UUID(second["id"]), alice_id)).role
            == "owner"
        )


@requires_database
@pytest.mark.parametrize("method", ["patch", "delete"])
def test_former_creator_cannot_mutate_without_membership(workspace_client, method):
    client, _, alice_id, _ = workspace_client
    created = client.post("/workspaces", json={"name": "Original"}).json()
    with Session(get_engine()) as session:
        session.delete(
            session.get(WorkspaceMember, (uuid.UUID(created["id"]), alice_id))
        )
        session.commit()
    response = client.request(
        method,
        f"/workspaces/{created['id']}",
        json={"name": "Changed"},
        headers={"Origin": "http://testserver"},
    )
    assert response.status_code == 404


@pytest.mark.parametrize("method", ["patch", "delete"])
def test_revoked_session_cannot_mutate_workspace(profile_client, method):
    client = profile_client
    created = client.post("/workspaces", json={"name": "Keep"}).json()
    old_token = client.cookies.get("session")
    assert client.post("/auth/logout").status_code == 204
    client.cookies.set("session", old_token)
    response = client.request(
        method,
        f"/workspaces/{created['id']}",
        json={"name": "Changed"},
        headers={"Origin": "http://testserver"},
    )
    assert response.status_code == 401
    with Session(get_engine()) as session:
        assert session.get(Workspace, uuid.UUID(created["id"])).name == "Keep"
