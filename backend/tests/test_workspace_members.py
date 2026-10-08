import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.database import get_engine
from app.features.auth.models import User
from app.features.auth.session import create_session_token
from app.features.workspaces.models import Workspace, WorkspaceMember
from app.main import create_app

ORIGIN = {"Origin": "http://testserver"}


@pytest.fixture
def team(profile_client):
    owner = uuid.UUID(profile_client.get("/auth/session").json()["id"])
    workspace = profile_client.post("/workspaces", json={"name": "Design team"}).json()
    workspace_id = uuid.UUID(workspace["id"])
    people = {"owner": owner}
    with Session(get_engine()) as session:
        for name, role in [("admin", "admin"), ("member", "member"), ("outside", None)]:
            user = User(
                email=f"{name}@example.com",
                display_name=name.title(),
                password_hash="unused",
            )
            session.add(user)
            session.flush()
            people[name] = user.id
            if role:
                session.add(
                    WorkspaceMember(
                        workspace_id=workspace_id, user_id=user.id, role=role
                    )
                )
        session.commit()
    return profile_client, workspace_id, people


def as_user(client, user_id):
    client.cookies.clear()
    with Session(get_engine()) as session:
        version = session.get(User, user_id).session_version
    client.cookies.set("session", create_session_token(user_id, version))


def path(workspace_id, user_id=None):
    base = f"/workspaces/{workspace_id}/members"
    return f"{base}/{user_id}" if user_id else base


def test_list_exposes_membership_context_without_private_account_fields(team):
    client, workspace_id, people = team
    response = client.get(path(workspace_id))
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    payload = response.json()
    assert payload["workspace"] == {"id": str(workspace_id), "name": "Design team"}
    assert payload["current_user_id"] == str(people["owner"])
    members = payload["members"]
    assert len(members) == 3
    assert {row["role"] for row in members} == {"owner", "admin", "member"}
    assert all(
        set(row) == {"user_id", "display_name", "role", "joined_at"} for row in members
    )
    assert members == sorted(
        members, key=lambda row: (row["joined_at"], row["user_id"])
    )


@pytest.mark.parametrize("role", ["owner", "admin", "member"])
def test_all_members_can_read_but_outsiders_cannot(team, role):
    client, workspace_id, people = team
    as_user(client, people[role])
    assert client.get(path(workspace_id)).status_code == 200
    as_user(client, people["outside"])
    assert client.get(path(workspace_id)).status_code == 404
    assert client.get(path(uuid.uuid4())).status_code == 404


@pytest.mark.parametrize("new_role", ["owner", "admin", "member"])
def test_owner_changes_another_members_role_and_preserves_audit_fields(team, new_role):
    client, workspace_id, people = team
    response = client.patch(
        path(workspace_id, people["member"]), json={"role": new_role}, headers=ORIGIN
    )
    assert response.status_code == 200
    assert response.json()["role"] == new_role
    assert response.json()["user_id"] == str(people["member"])
    with Session(get_engine()) as session:
        assert (
            session.get(WorkspaceMember, (workspace_id, people["member"])).role
            == new_role
        )
        assert session.get(Workspace, workspace_id).created_by == people["owner"]


@pytest.mark.parametrize(
    "actor,expected", [("admin", 403), ("member", 403), ("outside", 404)]
)
def test_role_change_requires_current_owner_membership(team, actor, expected):
    client, workspace_id, people = team
    as_user(client, people[actor])
    response = client.patch(
        path(workspace_id, people["member"]), json={"role": "owner"}, headers=ORIGIN
    )
    assert response.status_code == expected
    assert response.headers["cache-control"] == "no-store"
    with Session(get_engine()) as session:
        assert (
            session.get(WorkspaceMember, (workspace_id, people["member"])).role
            == "member"
        )


def test_owner_cannot_change_own_role_or_add_an_outsider(team):
    client, workspace_id, people = team
    assert (
        client.patch(
            path(workspace_id, people["owner"]), json={"role": "member"}, headers=ORIGIN
        ).status_code
        == 403
    )
    assert (
        client.patch(
            path(workspace_id, people["outside"]),
            json={"role": "member"},
            headers=ORIGIN,
        ).status_code
        == 404
    )


@pytest.mark.parametrize(
    "payload",
    [{}, {"role": "superadmin"}, {"role": None}, {"role": "admin", "user_id": "spoof"}],
)
def test_role_payload_is_closed(team, payload):
    client, workspace_id, people = team
    response = client.patch(
        path(workspace_id, people["member"]), json=payload, headers=ORIGIN
    )
    assert response.status_code == 422
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("origin", [None, "https://foreign.invalid", "null"])
def test_role_writes_require_same_origin(team, origin):
    client, workspace_id, people = team
    response = client.patch(
        path(workspace_id, people["member"]),
        json={"role": "admin"},
        headers={"Origin": origin} if origin else {},
    )
    assert response.status_code == 403


@pytest.mark.parametrize("method,suffix", [("get", ""), ("patch", f"/{uuid.uuid4()}")])
def test_member_routes_reject_missing_session_before_database(method, suffix):
    with TestClient(create_app()) as client:
        response = client.request(
            method, path(uuid.uuid4()) + suffix, json={"role": "admin"}, headers=ORIGIN
        )
    assert response.status_code == 401
    assert response.headers["cache-control"] == "no-store"


def test_demoted_creator_loses_role_authority_immediately(team):
    client, workspace_id, people = team
    target = path(workspace_id, people["admin"])
    assert (
        client.patch(target, json={"role": "owner"}, headers=ORIGIN).status_code == 200
    )
    as_user(client, people["admin"])
    assert (
        client.patch(
            path(workspace_id, people["owner"]), json={"role": "member"}, headers=ORIGIN
        ).status_code
        == 200
    )
    as_user(client, people["owner"])
    assert (
        client.patch(target, json={"role": "member"}, headers=ORIGIN).status_code == 403
    )


def test_role_change_rolls_back_if_commit_fails(team, monkeypatch):
    from app.features.workspaces import members_service

    _, workspace_id, people = team
    with Session(get_engine()) as session:

        def fail_commit():
            raise RuntimeError("Commit unavailable")

        monkeypatch.setattr(session, "commit", fail_commit)
        with pytest.raises(RuntimeError, match="Commit unavailable"):
            members_service.change_role(
                session, workspace_id, people["owner"], people["member"], "admin"
            )
        assert not session.in_transaction()
    with Session(get_engine()) as session:
        assert (
            session.get(WorkspaceMember, (workspace_id, people["member"])).role
            == "member"
        )


def test_revoked_session_cannot_read_members(team):
    client, workspace_id, _ = team
    assert client.post("/auth/logout").status_code == 204
    assert client.get(path(workspace_id)).status_code == 401
