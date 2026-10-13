import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.database import get_engine, get_session
from app.main import create_app

ORIGIN = {"Origin": "http://testserver"}
PATH = "/workspaces/default"


def put(client, workspace_id):
    return client.put(PATH, json={"workspace_id": workspace_id}, headers=ORIGIN)


def test_default_requires_session_before_database():
    app = create_app()

    def forbidden_database():
        pytest.fail("Unauthenticated request accessed database")

    app.dependency_overrides[get_session] = forbidden_database
    with TestClient(app) as client:
        for method in ("get", "put"):
            response = client.request(
                method, PATH, json={"workspace_id": None}, headers=ORIGIN
            )
            assert response.status_code == 401
            assert response.headers["Cache-Control"] == "no-store"


def test_default_is_persisted_per_account_and_can_be_cleared(profile_client):
    client = profile_client
    assert client.get(PATH).json() == {"workspace_id": None}
    workspace = client.post("/workspaces", json={"name": "Team"}).json()
    assert put(client, workspace["id"]).json() == {"workspace_id": workspace["id"]}
    assert client.get(PATH).json() == {"workspace_id": workspace["id"]}
    client.post("/auth/logout")
    client.post(
        "/auth/login", json={"email": "ada@example.com", "password": "correct horse 1"}
    )
    assert client.get(PATH).json() == {"workspace_id": workspace["id"]}
    assert put(client, None).json() == {"workspace_id": None}
    assert client.get(PATH).json() == {"workspace_id": None}


@pytest.mark.parametrize("origin", [None, "https://foreign.invalid", "null"])
def test_default_write_rejects_untrusted_origin(profile_client, origin):
    response = profile_client.put(
        PATH,
        json={"workspace_id": None},
        headers={} if origin is None else {"Origin": origin},
    )
    assert response.status_code == 403


@pytest.mark.parametrize(
    "body",
    [{}, {"workspace_id": "bad"}, {"workspace_id": None, "user_id": str(uuid.uuid4())}],
)
def test_default_rejects_invalid_payload(profile_client, body):
    assert profile_client.put(PATH, json=body, headers=ORIGIN).status_code == 422


def test_default_rejects_missing_and_nonmember_workspace(profile_client):
    client = profile_client
    workspace = client.post("/workspaces", json={"name": "Private"}).json()
    client.post(
        "/auth/register",
        json={
            "email": "bob@example.com",
            "password": "correct horse 2",
            "display_name": "Bob",
        },
    )
    client.post(
        "/auth/login", json={"email": "bob@example.com", "password": "correct horse 2"}
    )
    assert client.get(PATH).json() == {"workspace_id": None}
    assert put(client, workspace["id"]).status_code == 404
    assert put(client, str(uuid.uuid4())).status_code == 404
    assert client.get(PATH).json() == {"workspace_id": None}


@pytest.mark.parametrize("operation", ["workspace", "membership"])
def test_default_disappears_atomically_after_access_is_removed(
    profile_client, operation
):
    client = profile_client
    workspace = client.post("/workspaces", json={"name": "Team"}).json()
    assert put(client, workspace["id"]).status_code == 200
    with get_engine().begin() as connection:
        if operation == "membership":
            connection.execute(
                text("DELETE FROM workspace_members WHERE workspace_id=:id"),
                {"id": workspace["id"]},
            )
        else:
            connection.execute(
                text("DELETE FROM workspaces WHERE id=:id"), {"id": workspace["id"]}
            )
        assert (
            connection.scalar(text("SELECT count(*) FROM workspace_preferences")) == 0
        )
    assert client.get(PATH).json() == {"workspace_id": None}
    assert put(client, workspace["id"]).status_code == 404


def test_concurrent_default_selection_keeps_one_confirmed_workspace(profile_client):
    client = profile_client
    ids = [
        client.post("/workspaces", json={"name": name}).json()["id"]
        for name in ("First", "Second")
    ]
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda workspace_id: put(client, workspace_id), ids))
    assert [response.status_code for response in responses] == [200, 200]
    assert client.get(PATH).json()["workspace_id"] in ids
    with get_engine().connect() as connection:
        assert (
            connection.scalar(text("SELECT count(*) FROM workspace_preferences")) == 1
        )
        assert (
            connection.scalar(
                text(
                    "SELECT relrowsecurity FROM pg_class "
                    "WHERE relname='workspace_preferences'"
                )
            )
            is True
        )


def test_member_removal_waits_for_default_selection_and_cascades(
    profile_client, monkeypatch
):
    from threading import Event

    from sqlalchemy.orm import Session

    from app.features.workspaces import members_service, preferences_service
    from app.features.workspaces.models import WorkspaceMember

    alice = profile_client
    workspace = alice.post("/workspaces", json={"name": "Shared"}).json()
    put(alice, workspace["id"])
    bob = alice.post(
        "/auth/register",
        json={
            "email": "bob@example.com",
            "password": "correct horse 2",
            "display_name": "Bob",
        },
    ).json()
    with Session(get_engine()) as session:
        session.add(
            WorkspaceMember(
                workspace_id=uuid.UUID(workspace["id"]),
                user_id=uuid.UUID(bob["id"]),
                role="member",
            )
        )
        session.commit()
    selected_lock = Event()
    removing = Event()
    release = Event()
    select_role = preferences_service.require_workspace_role
    remove_role = members_service.require_workspace_role

    def hold_selection(*args):
        result = select_role(*args)
        selected_lock.set()
        assert release.wait(5)
        return result

    def start_removal(*args):
        removing.set()
        return remove_role(*args)

    monkeypatch.setattr(preferences_service, "require_workspace_role", hold_selection)
    monkeypatch.setattr(members_service, "require_workspace_role", start_removal)
    with TestClient(create_app()) as bob_client:
        assert (
            bob_client.post(
                "/auth/login",
                json={"email": "bob@example.com", "password": "correct horse 2"},
            ).status_code
            == 200
        )
        with ThreadPoolExecutor(max_workers=2) as pool:
            selection = pool.submit(put, bob_client, workspace["id"])
            assert selected_lock.wait(5)
            removal = pool.submit(
                alice.delete,
                f"/workspaces/{workspace['id']}/members/{bob['id']}",
                headers=ORIGIN,
            )
            assert removing.wait(5)
            release.set()
            assert selection.result().status_code == 200
            assert removal.result().status_code == 204
        assert bob_client.get(PATH).json() == {"workspace_id": None}
    assert alice.get(PATH).json() == {"workspace_id": workspace["id"]}


def test_leave_clears_default_without_logging_out(profile_client):
    from sqlalchemy.orm import Session

    from app.features.workspaces.models import WorkspaceMember

    client = profile_client
    workspace = client.post("/workspaces", json={"name": "Shared"}).json()
    put(client, workspace["id"])
    bob = client.post(
        "/auth/register",
        json={
            "email": "bob@example.com",
            "password": "correct horse 2",
            "display_name": "Bob",
        },
    ).json()
    with Session(get_engine()) as session:
        session.add(
            WorkspaceMember(
                workspace_id=uuid.UUID(workspace["id"]),
                user_id=uuid.UUID(bob["id"]),
                role="owner",
            )
        )
        session.commit()
    assert (
        client.delete(
            f"/workspaces/{workspace['id']}/members/me", headers=ORIGIN
        ).status_code
        == 204
    )
    assert client.get(PATH).json() == {"workspace_id": None}
    assert client.get("/auth/session").status_code == 200
