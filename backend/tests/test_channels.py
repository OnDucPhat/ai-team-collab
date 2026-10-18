import os
import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import dispose_engine, get_engine, get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.auth.models import User
from app.features.channels.models import Channel, ChannelMember
from app.features.channels.service import create_channel
from app.features.workspaces.models import Workspace, WorkspaceMember
from app.main import create_app

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
requires_database = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="TEST_DATABASE_URL is not set"
)
BACKEND_DIR = Path(__file__).resolve().parents[1]
ORIGIN = {"Origin": "http://testserver"}


@pytest.mark.parametrize("method", ["get", "post"])
def test_unauthenticated_request_fails_before_database_access(method):
    app = create_app()

    def unexpected_session():
        pytest.fail("Unauthenticated requests must not access the database")

    app.dependency_overrides[get_session] = unexpected_session
    with TestClient(app) as client:
        response = client.request(
            method,
            f"/workspaces/{uuid.uuid4()}/channels",
            json={"name": "general", "visibility": "public"},
            headers=ORIGIN,
        )
    assert response.status_code == 401


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": "general"},
        {"visibility": "public"},
        {"name": "", "visibility": "public"},
        {"name": " \t\n ", "visibility": "public"},
        {"name": "x" * 101, "visibility": "public"},
        pytest.param({"name": "a\u0000b", "visibility": "public"}, id="nul-character"),
        {"name": "a\nb", "visibility": "public"},
        {"name": "a\tb", "visibility": "public"},
        {"name": "general", "visibility": "secret"},
        {"name": "general", "visibility": None},
        {"name": "general", "visibility": "public", "created_by": str(uuid.uuid4())},
    ],
)
def test_invalid_create_payload_is_rejected(body):
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(uuid.uuid4())
    app.dependency_overrides[get_session] = lambda: None
    with TestClient(app) as client:
        response = client.post(
            f"/workspaces/{uuid.uuid4()}/channels", json=body, headers=ORIGIN
        )
    assert response.status_code == 422


@pytest.fixture
def channel_client(monkeypatch):
    dispose_engine()
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    command.upgrade(config, "head")
    app = create_app()
    try:
        with Session(get_engine()) as session:
            users = {
                name: User(
                    email=f"{name}@example.com",
                    password_hash="unused",
                    display_name=name.capitalize(),
                )
                for name in ("alice", "bob", "carol", "dave")
            }
            session.add_all(users.values())
            session.flush()
            workspace = Workspace(name="Workspace", created_by=users["alice"].id)
            session.add(workspace)
            session.flush()
            session.add_all(
                [
                    WorkspaceMember(
                        workspace_id=workspace.id,
                        user_id=users["alice"].id,
                        role="owner",
                    ),
                    WorkspaceMember(
                        workspace_id=workspace.id,
                        user_id=users["bob"].id,
                        role="admin",
                    ),
                    WorkspaceMember(
                        workspace_id=workspace.id,
                        user_id=users["carol"].id,
                        role="member",
                    ),
                ]
            )
            session.commit()
            ids = {name: user.id for name, user in users.items()}
            workspace_id = workspace.id
        app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
            ids["alice"]
        )
        with TestClient(app) as client:
            yield client, app, ids, workspace_id
    finally:
        dispose_engine()
        command.downgrade(config, "base")


def act_as(app, user_id):
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(user_id)


@requires_database
def test_create_persists_channel_and_creator_membership(channel_client):
    client, _, ids, workspace_id = channel_client
    response = client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": "  General  ", "visibility": "private"},
        headers=ORIGIN,
    )
    assert response.status_code == 201
    assert response.headers["cache-control"] == "no-store"
    channel = response.json()
    assert channel["name"] == "General"
    assert channel["visibility"] == "private"
    assert channel["workspace_id"] == str(workspace_id)
    assert channel["created_by"] == str(ids["alice"])
    assert channel["created_at"]
    assert channel["archived_at"] is None
    with Session(get_engine()) as session:
        membership = session.get(
            ChannelMember,
            (uuid.UUID(channel["id"]), workspace_id, ids["alice"]),
        )
        assert membership is not None


@requires_database
@pytest.mark.parametrize(
    "actor,expected",
    [("alice", 201), ("bob", 201), ("carol", 403), ("dave", 404)],
)
def test_create_requires_admin_or_owner(channel_client, actor, expected):
    client, app, ids, workspace_id = channel_client
    act_as(app, ids[actor])
    response = client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": "general", "visibility": "public"},
        headers=ORIGIN,
    )
    assert response.status_code == expected
    with Session(get_engine()) as session:
        count = session.scalar(select(func.count()).select_from(Channel))
        assert count == (1 if expected == 201 else 0)


@requires_database
def test_list_applies_visibility_and_membership(channel_client):
    client, app, ids, workspace_id = channel_client
    base = f"/workspaces/{workspace_id}/channels"
    public = client.post(
        base, json={"name": "general", "visibility": "public"}, headers=ORIGIN
    ).json()
    private = client.post(
        base, json={"name": "secret", "visibility": "private"}, headers=ORIGIN
    ).json()

    # Alice created both, so she is a member of the private channel and sees both.
    assert [c["id"] for c in client.get(base).json()] == [private["id"], public["id"]]

    # Carol is a workspace member but not a member of the private channel.
    act_as(app, ids["carol"])
    assert [c["id"] for c in client.get(base).json()] == [public["id"]]

    # Bob is an admin but still not a member of the private channel.
    act_as(app, ids["bob"])
    assert [c["id"] for c in client.get(base).json()] == [public["id"]]


@requires_database
def test_list_is_scoped_to_workspace_membership(channel_client):
    client, app, ids, workspace_id = channel_client
    act_as(app, ids["dave"])
    assert client.get(f"/workspaces/{workspace_id}/channels").status_code == 404


@requires_database
def test_list_unknown_workspace_returns_404(channel_client):
    client, _, _, _ = channel_client
    assert client.get(f"/workspaces/{uuid.uuid4()}/channels").status_code == 404


@requires_database
@pytest.mark.parametrize("origin", [None, "https://foreign.invalid", "null"])
def test_create_rejects_untrusted_origin(channel_client, origin):
    client, _, _, workspace_id = channel_client
    response = client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": "general", "visibility": "public"},
        headers={} if origin is None else {"Origin": origin},
    )
    assert response.status_code == 403
    with Session(get_engine()) as session:
        assert session.scalar(select(Channel.id)) is None


@requires_database
def test_membership_failure_rolls_back_channel(channel_client):
    _, _, ids, workspace_id = channel_client

    def fail_membership_insert(mapper, connection, target):
        raise RuntimeError("Simulated membership failure")

    event.listen(ChannelMember, "before_insert", fail_membership_insert)
    try:
        with Session(get_engine()) as session:
            with pytest.raises(RuntimeError, match="Simulated"):
                create_channel(
                    session, workspace_id, ids["alice"], "Must roll back", "public"
                )
            assert session.scalar(select(Channel.id)) is None
    finally:
        event.remove(ChannelMember, "before_insert", fail_membership_insert)


@requires_database
def test_database_rejects_invalid_visibility(channel_client):
    _, _, ids, workspace_id = channel_client
    with pytest.raises(IntegrityError) as caught, get_engine().begin() as connection:
        connection.execute(
            text(
                "INSERT INTO channels (workspace_id, name, visibility, created_by) "
                "VALUES (:w, 'general', 'secret', :u)"
            ),
            {"w": workspace_id, "u": ids["alice"]},
        )
    assert caught.value.orig.diag.constraint_name == "ck_channels_visibility_valid"


@requires_database
def test_database_rejects_blank_channel_name(channel_client):
    _, _, ids, workspace_id = channel_client
    with pytest.raises(IntegrityError) as caught, get_engine().begin() as connection:
        connection.execute(
            text(
                "INSERT INTO channels (workspace_id, name, visibility, created_by) "
                "VALUES (:w, '   ', 'public', :u)"
            ),
            {"w": workspace_id, "u": ids["alice"]},
        )
    assert caught.value.orig.diag.constraint_name == "ck_channels_name_not_blank"


@requires_database
def test_database_rejects_channel_member_outside_workspace(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": "general", "visibility": "public"},
        headers=ORIGIN,
    ).json()
    # Dave is not a workspace member, so the composite foreign key must reject him.
    with pytest.raises(IntegrityError) as caught, get_engine().begin() as connection:
        connection.execute(
            text(
                "INSERT INTO channel_members (channel_id, workspace_id, user_id) "
                "VALUES (:c, :w, :u)"
            ),
            {"c": uuid.UUID(channel["id"]), "w": workspace_id, "u": ids["dave"]},
        )
    assert (
        caught.value.orig.diag.constraint_name
        == "fk_channel_members_workspace_id_workspace_members"
    )


@requires_database
def test_deleting_workspace_cascades_channels(channel_client):
    client, _, _, workspace_id = channel_client
    client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": "general", "visibility": "public"},
        headers=ORIGIN,
    )
    with get_engine().begin() as connection:
        connection.execute(
            text("DELETE FROM workspaces WHERE id = :id"), {"id": workspace_id}
        )
        assert connection.scalar(text("SELECT count(*) FROM channels")) == 0
        assert connection.scalar(text("SELECT count(*) FROM channel_members")) == 0
        assert connection.scalar(text("SELECT count(*) FROM users")) == 4


@requires_database
def test_channel_tables_have_rls_and_downgrade_preserves_workspaces(channel_client):
    client, _, _, workspace_id = channel_client
    client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": "general", "visibility": "public"},
        headers=ORIGIN,
    )
    with get_engine().connect() as connection:
        rows = connection.execute(
            text(
                "SELECT relname, relrowsecurity FROM pg_class "
                "WHERE relname IN ('channels', 'channel_members')"
            )
        )
        assert dict(rows.all()) == {"channels": True, "channel_members": True}
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    command.downgrade(config, "0006")
    with get_engine().connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM workspaces")) == 1
        assert connection.scalar(text("SELECT count(*) FROM users")) == 4
        for relation in ("channels", "channel_members"):
            assert (
                connection.scalar(
                    text("SELECT to_regclass(:relation)"), {"relation": relation}
                )
                is None
            )
    command.upgrade(config, "head")


def create_channel_via_api(client, workspace_id, name, visibility):
    return client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": name, "visibility": visibility},
        headers=ORIGIN,
    ).json()


def members_url(workspace_id, channel_id):
    return f"/workspaces/{workspace_id}/channels/{channel_id}/members"


@pytest.mark.parametrize("method", ["get", "post"])
def test_unauthenticated_member_request_fails_before_database(method):
    app = create_app()

    def unexpected_session():
        pytest.fail("Unauthenticated requests must not access the database")

    app.dependency_overrides[get_session] = unexpected_session
    with TestClient(app) as client:
        response = client.request(
            method,
            members_url(uuid.uuid4(), uuid.uuid4()),
            json={"user_id": str(uuid.uuid4())},
            headers=ORIGIN,
        )
    assert response.status_code == 401


@requires_database
def test_list_members_of_public_channel_visible_to_workspace_members(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    url = members_url(workspace_id, channel["id"])

    body = client.get(url).json()
    assert body["channel"]["id"] == channel["id"]
    assert body["channel"]["name"] == "general"
    assert body["channel"]["visibility"] == "public"
    assert body["current_user_id"] == str(ids["alice"])
    assert [m["user_id"] for m in body["members"]] == [str(ids["alice"])]

    # A workspace member who is not a channel member can still view a public roster.
    act_as(app, ids["carol"])
    response = client.get(url)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"


@requires_database
def test_list_members_of_private_channel_hidden_from_non_members(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "secret", "private")
    url = members_url(workspace_id, channel["id"])

    # The creator is a member and sees the roster.
    assert client.get(url).status_code == 200

    # Carol (member) and Bob (admin) are not channel members: the channel is hidden.
    act_as(app, ids["carol"])
    assert client.get(url).status_code == 404
    act_as(app, ids["bob"])
    assert client.get(url).status_code == 404


@requires_database
def test_list_members_unknown_channel_or_workspace_returns_404(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    assert client.get(members_url(workspace_id, uuid.uuid4())).status_code == 404
    # Dave is not a workspace member.
    act_as(app, ids["dave"])
    assert client.get(members_url(workspace_id, channel["id"])).status_code == 404


@requires_database
@pytest.mark.parametrize(
    "actor,expected",
    [("alice", 201), ("bob", 201), ("carol", 403), ("dave", 404)],
)
def test_add_member_requires_admin_or_owner(channel_client, actor, expected):
    client, app, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    url = members_url(workspace_id, channel["id"])
    act_as(app, ids[actor])
    response = client.post(
        url, json={"user_id": str(ids["carol"])}, headers=ORIGIN
    )
    assert response.status_code == expected
    with Session(get_engine()) as session:
        count = session.scalar(
            select(func.count())
            .select_from(ChannelMember)
            .where(ChannelMember.user_id == ids["carol"])
        )
        assert count == (1 if expected == 201 else 0)


@requires_database
def test_add_member_persists_and_returns_member(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    response = client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
    )
    assert response.status_code == 201
    member = response.json()
    assert member["user_id"] == str(ids["carol"])
    assert member["display_name"] == "Carol"
    assert member["joined_at"]


@requires_database
def test_add_member_rejects_non_workspace_user(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    response = client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["dave"])},
        headers=ORIGIN,
    )
    assert response.status_code == 404


@requires_database
def test_add_existing_member_conflicts(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    response = client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["alice"])},
        headers=ORIGIN,
    )
    assert response.status_code == 409


@requires_database
def test_add_member_to_private_channel_requires_visibility(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "secret", "private")
    url = members_url(workspace_id, channel["id"])

    # Bob is a workspace admin but not a member of this private channel.
    act_as(app, ids["bob"])
    assert client.post(
        url, json={"user_id": str(ids["carol"])}, headers=ORIGIN
    ).status_code == 404

    # Alice created it, so she can add members.
    act_as(app, ids["alice"])
    assert client.post(
        url, json={"user_id": str(ids["carol"])}, headers=ORIGIN
    ).status_code == 201


@requires_database
def test_add_member_unknown_channel_returns_404(channel_client):
    client, _, ids, workspace_id = channel_client
    response = client.post(
        members_url(workspace_id, uuid.uuid4()),
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
    )
    assert response.status_code == 404


@requires_database
@pytest.mark.parametrize("origin", [None, "https://foreign.invalid", "null"])
def test_add_member_rejects_untrusted_origin(channel_client, origin):
    client, _, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    response = client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["carol"])},
        headers={} if origin is None else {"Origin": origin},
    )
    assert response.status_code == 403


@requires_database
@pytest.mark.parametrize(
    "actor,expected",
    [("alice", 204), ("bob", 204), ("carol", 403)],
)
def test_remove_member_requires_admin_or_owner(channel_client, actor, expected):
    client, app, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    url = members_url(workspace_id, channel["id"])
    client.post(url, json={"user_id": str(ids["carol"])}, headers=ORIGIN)

    act_as(app, ids[actor])
    response = client.delete(f"{url}/{ids['carol']}", headers=ORIGIN)
    assert response.status_code == expected
    with Session(get_engine()) as session:
        membership = session.get(
            ChannelMember, (uuid.UUID(channel["id"]), workspace_id, ids["carol"])
        )
        assert (membership is None) == (expected == 204)


@requires_database
def test_remove_non_member_returns_404(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    response = client.delete(
        f"{members_url(workspace_id, channel['id'])}/{ids['carol']}", headers=ORIGIN
    )
    assert response.status_code == 404


@requires_database
@pytest.mark.parametrize("origin", [None, "https://foreign.invalid", "null"])
def test_remove_member_rejects_untrusted_origin(channel_client, origin):
    client, _, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    url = members_url(workspace_id, channel["id"])
    client.post(url, json={"user_id": str(ids["carol"])}, headers=ORIGIN)
    response = client.delete(
        f"{url}/{ids['carol']}",
        headers={} if origin is None else {"Origin": origin},
    )
    assert response.status_code == 403
    with Session(get_engine()) as session:
        assert session.get(
            ChannelMember, (uuid.UUID(channel["id"]), workspace_id, ids["carol"])
        ) is not None


@requires_database
def test_leave_channel_removes_self(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    url = members_url(workspace_id, channel["id"])
    client.post(url, json={"user_id": str(ids["carol"])}, headers=ORIGIN)

    act_as(app, ids["carol"])
    response = client.delete(f"{url}/me", headers=ORIGIN)
    assert response.status_code == 204
    with Session(get_engine()) as session:
        assert session.get(
            ChannelMember, (uuid.UUID(channel["id"]), workspace_id, ids["carol"])
        ) is None


@requires_database
def test_leave_when_not_a_member_returns_404(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    act_as(app, ids["carol"])
    response = client.delete(
        f"{members_url(workspace_id, channel['id'])}/me", headers=ORIGIN
    )
    assert response.status_code == 404


@requires_database
@pytest.mark.parametrize("origin", [None, "https://foreign.invalid", "null"])
def test_leave_rejects_untrusted_origin(channel_client, origin):
    client, _, ids, workspace_id = channel_client
    channel = create_channel_via_api(client, workspace_id, "general", "public")
    response = client.delete(
        f"{members_url(workspace_id, channel['id'])}/me",
        headers={} if origin is None else {"Origin": origin},
    )
    assert response.status_code == 403


def discover_url(workspace_id):
    return f"/workspaces/{workspace_id}/channels/discover"


def join_url(workspace_id, channel_id):
    return f"/workspaces/{workspace_id}/channels/{channel_id}/join"


def test_unauthenticated_discover_fails_before_database():
    app = create_app()

    def unexpected_session():
        pytest.fail("Unauthenticated requests must not access the database")

    app.dependency_overrides[get_session] = unexpected_session
    with TestClient(app) as client:
        get = client.get(discover_url(uuid.uuid4()))
        post = client.post(join_url(uuid.uuid4(), uuid.uuid4()), headers=ORIGIN)
    assert get.status_code == 401
    assert post.status_code == 401


@requires_database
def test_discover_lists_public_channels_hiding_private(channel_client):
    client, app, ids, workspace_id = channel_client
    general = create_channel_via_api(client, workspace_id, "general", "public")
    random_channel = create_channel_via_api(client, workspace_id, "random", "public")
    create_channel_via_api(client, workspace_id, "secret", "private")

    act_as(app, ids["carol"])
    response = client.get(discover_url(workspace_id))
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    # Newest first, private channel excluded, and Carol is a member of none.
    assert [c["id"] for c in body] == [random_channel["id"], general["id"]]
    assert all(c["visibility"] == "public" for c in body)
    assert all(c["is_member"] is False for c in body)


@requires_database
def test_discover_marks_channels_the_caller_joined(channel_client):
    client, app, ids, workspace_id = channel_client
    general = create_channel_via_api(client, workspace_id, "general", "public")
    create_channel_via_api(client, workspace_id, "random", "public")
    client.post(
        members_url(workspace_id, general["id"]),
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
    )

    act_as(app, ids["carol"])
    body = client.get(discover_url(workspace_id)).json()
    flags = {c["name"]: c["is_member"] for c in body}
    assert flags == {"general": True, "random": False}


@requires_database
def test_discover_filters_by_name_case_insensitively(channel_client):
    client, _, _, workspace_id = channel_client
    create_channel_via_api(client, workspace_id, "general", "public")
    create_channel_via_api(client, workspace_id, "random", "public")
    create_channel_via_api(client, workspace_id, "General-Announcements", "public")

    body = client.get(discover_url(workspace_id), params={"q": "gen"}).json()
    assert {c["name"] for c in body} == {"general", "General-Announcements"}

    body = client.get(discover_url(workspace_id), params={"q": "RANDOM"}).json()
    assert {c["name"] for c in body} == {"random"}


@requires_database
@pytest.mark.parametrize("wildcard", ["%", "_"])
def test_discover_treats_like_wildcards_literally(channel_client, wildcard):
    client, _, _, workspace_id = channel_client
    create_channel_via_api(client, workspace_id, "general", "public")
    body = client.get(discover_url(workspace_id), params={"q": wildcard}).json()
    assert body == []


@requires_database
def test_discover_excludes_archived_channels(channel_client):
    client, _, _, workspace_id = channel_client
    general = create_channel_via_api(client, workspace_id, "general", "public")
    create_channel_via_api(client, workspace_id, "random", "public")
    with get_engine().begin() as connection:
        connection.execute(
            text("UPDATE channels SET archived_at = now() WHERE id = :id"),
            {"id": general["id"]},
        )
    body = client.get(discover_url(workspace_id)).json()
    assert [c["name"] for c in body] == ["random"]


@requires_database
def test_discover_requires_workspace_membership(channel_client):
    client, app, ids, workspace_id = channel_client
    act_as(app, ids["dave"])
    assert client.get(discover_url(workspace_id)).status_code == 404


@requires_database
def test_discover_unknown_workspace_returns_404(channel_client):
    client, _, _, _ = channel_client
    assert client.get(discover_url(uuid.uuid4())).status_code == 404


@requires_database
def test_join_public_channel_adds_membership(channel_client):
    client, app, ids, workspace_id = channel_client
    general = create_channel_via_api(client, workspace_id, "general", "public")

    act_as(app, ids["carol"])
    response = client.post(join_url(workspace_id, general["id"]), headers=ORIGIN)
    assert response.status_code == 201
    assert response.json()["user_id"] == str(ids["carol"])
    with Session(get_engine()) as session:
        membership = session.get(
            ChannelMember,
            (uuid.UUID(general["id"]), workspace_id, ids["carol"]),
        )
        assert membership is not None


@requires_database
def test_join_private_channel_returns_404(channel_client):
    client, app, ids, workspace_id = channel_client
    secret = create_channel_via_api(client, workspace_id, "secret", "private")
    act_as(app, ids["carol"])
    response = client.post(join_url(workspace_id, secret["id"]), headers=ORIGIN)
    assert response.status_code == 404
    with Session(get_engine()) as session:
        assert session.get(
            ChannelMember, (uuid.UUID(secret["id"]), workspace_id, ids["carol"])
        ) is None


@requires_database
def test_join_when_already_member_conflicts(channel_client):
    client, app, ids, workspace_id = channel_client
    general = create_channel_via_api(client, workspace_id, "general", "public")
    act_as(app, ids["carol"])
    assert client.post(
        join_url(workspace_id, general["id"]), headers=ORIGIN
    ).status_code == 201
    assert client.post(
        join_url(workspace_id, general["id"]), headers=ORIGIN
    ).status_code == 409


@requires_database
def test_join_requires_workspace_membership(channel_client):
    client, app, ids, workspace_id = channel_client
    general = create_channel_via_api(client, workspace_id, "general", "public")
    act_as(app, ids["dave"])
    assert client.post(
        join_url(workspace_id, general["id"]), headers=ORIGIN
    ).status_code == 404


@requires_database
def test_join_unknown_channel_returns_404(channel_client):
    client, _, _, workspace_id = channel_client
    assert client.post(
        join_url(workspace_id, uuid.uuid4()), headers=ORIGIN
    ).status_code == 404


@requires_database
@pytest.mark.parametrize("origin", [None, "https://foreign.invalid", "null"])
def test_join_rejects_untrusted_origin(channel_client, origin):
    client, app, ids, workspace_id = channel_client
    general = create_channel_via_api(client, workspace_id, "general", "public")
    act_as(app, ids["carol"])
    response = client.post(
        join_url(workspace_id, general["id"]),
        headers={} if origin is None else {"Origin": origin},
    )
    assert response.status_code == 403
    with Session(get_engine()) as session:
        assert session.get(
            ChannelMember, (uuid.UUID(general["id"]), workspace_id, ids["carol"])
        ) is None
