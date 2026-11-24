import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier, Event

import pytest
from alembic import command
from alembic.config import Config
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import dispose_engine, get_engine, get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.auth.models import User
from app.features.channels import service as channel_service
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


@pytest.mark.parametrize(
    "role,expected",
    [("member", False), ("admin", True), ("owner", True), ("unknown", False)],
)
def test_can_manage_uses_only_workspace_role(role, expected):
    assert channel_service.can_manage(role) is expected


def organization_url(workspace_id, channel_id):
    return f"/workspaces/{workspace_id}/channels/{channel_id}/organization"


@requires_database
def test_organization_persists_clears_and_projects_into_all_channel_responses(
    channel_client,
):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    assert channel["category"] is None
    assert channel["sort"] == 0
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    url = organization_url(workspace_id, channel["id"])
    response = client.patch(
        url, json={"category": "  Projects  ", "sort": 7}, headers=ORIGIN
    )
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    renamed = client.patch(path, json={"name": "Renamed"}, headers=ORIGIN)
    for item in [
        response.json(),
        client.get(path).json(),
        client.get(f"/workspaces/{workspace_id}/channels").json()[0],
        client.get(discover_url(workspace_id)).json()[0],
        renamed.json(),
    ]:
        assert (item["category"], item["sort"]) == ("Projects", 7)
    with Session(get_engine()) as session:
        stored = session.get(Channel, uuid.UUID(channel["id"]))
        assert (stored.category, stored.sort) == ("Projects", 7)
    for empty in ["   ", None]:
        cleared = client.patch(url, json={"category": empty, "sort": 0}, headers=ORIGIN)
        assert cleared.status_code == 200
        assert cleared.json()["category"] is None


@requires_database
@pytest.mark.parametrize(
    "actor,expected", [("alice", 200), ("bob", 200), ("carol", 403), ("dave", 404)]
)
@pytest.mark.parametrize("visibility", ["public", "private"])
def test_organization_reuses_role_and_visibility(
    channel_client, actor, expected, visibility
):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, visibility=visibility)
    act_as(app, ids[actor])
    if visibility == "private" and actor != "alice":
        expected = 404
    response = client.patch(
        organization_url(workspace_id, channel["id"]),
        json={"category": "Project", "sort": 3},
        headers=ORIGIN,
    )
    assert response.status_code == expected
    with Session(get_engine()) as session:
        stored = session.get(Channel, uuid.UUID(channel["id"]))
        assert (stored.category, stored.sort) == (
            ("Project", 3) if expected == 200 else (None, 0)
        )


@requires_database
@pytest.mark.parametrize(
    "body",
    [
        {},
        {"category": "Work"},
        {"sort": 1},
        {"category": "x" * 101, "sort": 0},
        {"category": "x\ny", "sort": 0},
        {"category": "\tWork", "sort": 0},
        {"category": 1, "sort": 0},
        {"category": [], "sort": 0},
        {"category": None, "sort": -1},
        {"category": None, "sort": True},
        {"category": None, "sort": 1.5},
        {"category": None, "sort": "1"},
        {"category": None, "sort": 2147483648},
        {"category": "Work", "sort": 0, "name": "Other"},
    ],
)
def test_organization_rejects_invalid_atomic_payload(channel_client, body):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    response = client.patch(
        organization_url(workspace_id, channel["id"]), json=body, headers=ORIGIN
    )
    assert response.status_code == 422
    with Session(get_engine()) as session:
        stored = session.get(Channel, uuid.UUID(channel["id"]))
        assert (stored.category, stored.sort) == (None, 0)


@requires_database
def test_organization_creator_demotion_archive_origin_and_unknown_targets(
    channel_client,
):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    url = organization_url(workspace_id, channel["id"])
    body = {"category": "Work", "sort": 2}
    assert (
        client.patch(
            url, json=body, headers={"Origin": "https://foreign.example"}
        ).status_code
        == 403
    )
    assert (
        client.patch(
            organization_url(workspace_id, uuid.uuid4()), json=body, headers=ORIGIN
        ).status_code
        == 404
    )
    assert (
        client.patch(
            organization_url(uuid.uuid4(), channel["id"]), json=body, headers=ORIGIN
        ).status_code
        == 404
    )
    with get_engine().begin() as connection:
        connection.execute(
            text(
                "UPDATE workspace_members SET role='member' "
                "WHERE workspace_id=:w AND user_id=:u"
            ),
            {"w": workspace_id, "u": ids["alice"]},
        )
    assert client.patch(url, json=body, headers=ORIGIN).status_code == 403
    act_as(app, ids["bob"])
    archive_channel_api(client, workspace_id, channel["id"])
    assert client.patch(url, json=body, headers=ORIGIN).status_code == 409
    with Session(get_engine()) as session:
        stored = session.get(Channel, uuid.UUID(channel["id"]))
        assert (stored.category, stored.sort) == (None, 0)


@requires_database
def test_organization_orders_visible_channels_without_private_groups_or_ranks(
    channel_client,
):
    client, app, ids, workspace_id = channel_client
    rows = []
    for name, category, sort, visibility in [
        ("Legacy", None, 0, "public"),
        ("Zulu", "Zoo", 0, "public"),
        ("Later", "Work", 8, "public"),
        ("Earlier", "Work", 2, "public"),
        ("Tie", "Work", 2, "public"),
        ("Hidden", "Confidential", 1, "private"),
        ("Shared hidden", "Work", 1, "private"),
        ("Unicode", "Straße", 0, "public"),
        ("Unicode tie", "STRASSE", 0, "public"),
    ]:
        channel = make_channel(client, workspace_id, name, visibility)
        saved = client.patch(
            organization_url(workspace_id, channel["id"]),
            json={"category": category, "sort": sort},
            headers=ORIGIN,
        )
        assert saved.status_code == 200
        rows.append(saved.json())
    act_as(app, ids["carol"])
    base = f"/workspaces/{workspace_id}/channels"
    expected = ["Unicode tie", "Unicode", "Tie", "Earlier", "Later", "Zulu", "Legacy"]
    for _ in range(2):
        items = client.get(base).json()
        assert [item["name"] for item in items] == expected
        assert [item["sort"] for item in items if item["category"] == "Work"] == [
            2,
            2,
            8,
        ]
    assert "Confidential" not in client.get(base).text
    assert "Confidential" not in client.get(discover_url(workspace_id)).text


@requires_database
def test_organization_notification_reads_committed_metadata_and_failure_preserves_write(
    channel_client, monkeypatch
):
    client, app, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    calls = []

    async def notify(workspace, channel_id):
        with Session(get_engine()) as session:
            stored = session.get(Channel, channel_id)
            assert (stored.category, stored.sort) == ("Work", 9)
        calls.append(channel_id)
        raise RuntimeError("Synthetic notification outage")

    monkeypatch.setattr(app.state.realtime, "broadcast_channel_list", notify)
    url = organization_url(workspace_id, channel["id"])
    assert (
        client.patch(
            url, json={"category": "Work", "sort": 9}, headers=ORIGIN
        ).status_code
        == 200
    )
    assert calls == [uuid.UUID(channel["id"])]
    assert (
        client.patch(
            url, json={"category": "Invalid", "sort": -1}, headers=ORIGIN
        ).status_code
        == 422
    )
    assert len(calls) == 1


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
    [("alice", 201), ("bob", 201), ("carol", 201), ("dave", 404)],
)
def test_create_requires_workspace_membership(channel_client, actor, expected):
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


def make_channel(client, workspace_id, name="General", visibility="public"):
    response = client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": name, "visibility": visibility},
        headers=ORIGIN,
    )
    assert response.status_code == 201
    return response.json()


@requires_database
def test_member_can_create_public_but_cannot_manage_own_channel(channel_client):
    client, app, ids, workspace_id = channel_client
    act_as(app, ids["carol"])
    base = f"/workspaces/{workspace_id}/channels"
    created = client.post(base, json={"name": "Team"}, headers=ORIGIN)
    assert created.status_code == 201
    channel = created.json()
    assert channel["visibility"] == "public"
    assert channel["can_manage"] is False
    path = f"{base}/{channel['id']}"
    assert client.get(path).json() == channel
    renamed = client.patch(path, json={"name": "  Planning  "}, headers=ORIGIN)
    assert renamed.status_code == 403
    assert renamed.headers["cache-control"] == "no-store"
    assert client.post(f"{path}/archive", headers=ORIGIN).status_code == 403
    assert client.get(path).json() == channel
    assert client.get(base).json() == [channel]


@requires_database
@pytest.mark.parametrize(
    "actor,expected", [("alice", 201), ("bob", 201), ("carol", 403), ("dave", 404)]
)
def test_private_creation_requires_workspace_admin(channel_client, actor, expected):
    client, app, ids, workspace_id = channel_client
    act_as(app, ids[actor])
    response = client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": "Secret", "visibility": "private"},
        headers=ORIGIN,
    )
    assert response.status_code == expected
    assert response.headers["cache-control"] == "no-store"
    with Session(get_engine()) as session:
        expected_count = int(expected == 201)
        assert (
            session.scalar(select(func.count()).select_from(Channel)) == expected_count
        )
        assert (
            session.scalar(select(func.count()).select_from(ChannelMember))
            == expected_count
        )


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
def test_demoted_creator_has_no_management_privilege(channel_client, visibility):
    client, app, ids, workspace_id = channel_client
    act_as(app, ids["bob"])
    channel = make_channel(client, workspace_id, visibility=visibility)
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    assert channel["can_manage"] is True
    with get_engine().begin() as connection:
        connection.execute(
            text(
                "UPDATE workspace_members SET role='member' "
                "WHERE workspace_id=:w AND user_id=:u"
            ),
            {"w": workspace_id, "u": ids["bob"]},
        )
    assert client.get(path).json()["can_manage"] is False
    assert client.patch(path, json={"name": "New"}, headers=ORIGIN).status_code == 403
    assert client.post(f"{path}/archive", headers=ORIGIN).status_code == 403
    assert client.get(path).json()["created_by"] == str(ids["bob"])


@requires_database
@pytest.mark.parametrize("actor,expected", [("bob", 200), ("carol", 403)])
@pytest.mark.parametrize("action", ["rename", "archive"])
def test_private_management_requires_role_and_visibility(
    channel_client, actor, expected, action
):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, visibility="private")
    with Session(get_engine()) as session:
        session.add(
            ChannelMember(
                channel_id=uuid.UUID(channel["id"]),
                workspace_id=workspace_id,
                user_id=ids[actor],
            )
        )
        session.commit()
    act_as(app, ids[actor])
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    assert client.get(path).json()["can_manage"] is (expected == 200)
    response = (
        client.patch(path, json={"name": "Renamed"}, headers=ORIGIN)
        if action == "rename"
        else client.post(f"{path}/archive", headers=ORIGIN)
    )
    assert response.status_code == expected


@requires_database
def test_shared_channel_guard_excludes_archived_channels_by_default(
    channel_client,
):
    client, _, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, visibility="private")
    channel_id = uuid.UUID(channel["id"])
    client.post(
        f"/workspaces/{workspace_id}/channels/{channel_id}/archive", headers=ORIGIN
    )
    with Session(get_engine()) as session:
        with pytest.raises(HTTPException) as rejected:
            with channel_service.transaction(session):
                channel_service.require_channel(
                    session, workspace_id, channel_id, ids["alice"], manage=True
                )
        assert rejected.value.status_code == 404
        assert (
            session.get(ChannelMember, (channel_id, workspace_id, ids["alice"]))
            is not None
        )


@requires_database
@pytest.mark.parametrize(
    "actor,expected", [("alice", 200), ("bob", 200), ("carol", 403), ("dave", 404)]
)
@pytest.mark.parametrize("action", ["rename", "archive"])
def test_management_permissions(channel_client, actor, expected, action):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    act_as(app, ids[actor])
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    response = (
        client.patch(path, json={"name": "Renamed"}, headers=ORIGIN)
        if action == "rename"
        else client.post(f"{path}/archive", headers=ORIGIN)
    )
    assert response.status_code == expected
    assert response.headers["cache-control"] == "no-store"


@requires_database
def test_archive_preserves_data_is_idempotent_and_reserves_name(channel_client):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    base = f"/workspaces/{workspace_id}/channels"
    path = f"{base}/{channel['id']}"
    archived = client.post(f"{path}/archive", headers=ORIGIN)
    assert archived.status_code == 200
    assert archived.json()["archived_at"]
    assert client.post(f"{path}/archive", headers=ORIGIN).json() == archived.json()
    assert client.get(base).json() == []
    assert client.get(path).status_code == 404
    assert (
        client.patch(path, json={"name": "Renamed"}, headers=ORIGIN).status_code == 409
    )
    duplicate = client.post(base, json={"name": " gEnErAl "}, headers=ORIGIN)
    assert duplicate.status_code == 409
    with Session(get_engine()) as session:
        assert session.scalar(select(func.count()).select_from(Channel)) == 1
        assert session.scalar(select(func.count()).select_from(ChannelMember)) == 1


@requires_database
def test_private_channel_cannot_be_read_or_managed_by_nonmember_owner(channel_client):
    client, app, ids, workspace_id = channel_client
    act_as(app, ids["bob"])
    channel = make_channel(client, workspace_id, visibility="private")
    act_as(app, ids["alice"])
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    assert client.get(path).status_code == 404
    assert client.patch(path, json={"name": "Leak"}, headers=ORIGIN).status_code == 404
    assert client.post(f"{path}/archive", headers=ORIGIN).status_code == 404
    assert client.get(f"/workspaces/{workspace_id}/channels").json() == []


@requires_database
def test_name_collision_is_casefolded_private_and_workspace_scoped(channel_client):
    client, app, ids, workspace_id = channel_client
    secret = make_channel(client, workspace_id, "Straße", "private")
    act_as(app, ids["carol"])
    base = f"/workspaces/{workspace_id}/channels"
    duplicate = client.post(base, json={"name": " STRASSE "}, headers=ORIGIN)
    assert duplicate.status_code == 409
    assert secret["id"] not in duplicate.text
    other = make_channel(client, workspace_id, "Other")
    act_as(app, ids["bob"])
    path = f"{base}/{other['id']}"
    assert (
        client.patch(path, json={"name": "strasse"}, headers=ORIGIN).status_code == 409
    )
    assert client.get(path).json()["name"] == "Other"
    workspace2 = client.post("/workspaces", json={"name": "Second"}).json()["id"]
    assert make_channel(client, workspace2, "STRASSE")["workspace_id"] == workspace2
    wrong_path = f"/workspaces/{workspace2}/channels/{other['id']}"
    assert client.get(wrong_path).status_code == 404
    assert (
        client.patch(wrong_path, json={"name": "Wrong"}, headers=ORIGIN).status_code
        == 404
    )
    assert client.post(f"{wrong_path}/archive", headers=ORIGIN).status_code == 404


@requires_database
@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": ""},
        {"name": "x" * 101},
        {"name": "a\nb"},
        {"name": "Team", "visibility": "private"},
        {"name": None},
    ],
)
def test_invalid_rename_does_not_change_channel(channel_client, body):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    assert client.patch(path, json=body, headers=ORIGIN).status_code == 422
    assert client.get(path).json()["name"] == "General"


@requires_database
@pytest.mark.parametrize("origin", [None, "null", "https://foreign.invalid"])
def test_rename_and_archive_require_same_origin(channel_client, origin):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    headers = {"Origin": origin} if origin else {}
    assert client.patch(path, json={"name": "New"}, headers=headers).status_code == 403
    assert client.post(f"{path}/archive", headers=headers).status_code == 403
    assert client.get(path).json() == channel


@requires_database
def test_legacy_duplicates_survive_and_unchanged_rename_is_allowed(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    with Session(get_engine()) as session:
        session.add(
            Channel(
                workspace_id=workspace_id,
                name="GENERAL",
                visibility="public",
                created_by=ids["alice"],
            )
        )
        session.commit()
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    assert (
        client.patch(path, json={"name": "General"}, headers=ORIGIN).status_code == 200
    )
    assert len(client.get(f"/workspaces/{workspace_id}/channels").json()) == 2
    assert (
        client.patch(path, json={"name": "Different"}, headers=ORIGIN).status_code
        == 200
    )


@requires_database
@pytest.mark.parametrize(
    "operations", [("create", "create"), ("create", "rename"), ("rename", "rename")]
)
def test_concurrent_names_are_serialized(channel_client, operations):
    client, app, _, workspace_id = channel_client
    first = make_channel(client, workspace_id, "First")
    second = make_channel(client, workspace_id, "Second")
    barrier = Barrier(2)

    def write(index):
        barrier.wait(timeout=5)
        with TestClient(app) as concurrent:
            if operations[index] == "create":
                return concurrent.post(
                    f"/workspaces/{workspace_id}/channels",
                    json={"name": "Shared"},
                    headers=ORIGIN,
                ).status_code
            target = first if index == 0 else second
            return concurrent.patch(
                f"/workspaces/{workspace_id}/channels/{target['id']}",
                json={"name": "SHARED"},
                headers=ORIGIN,
            ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(write, [0, 1]))
    assert statuses.count(409) == 1
    assert sum(status in (200, 201) for status in statuses) == 1
    with Session(get_engine()) as session:
        assert (
            sum(
                name.casefold() == "shared"
                for name in session.scalars(select(Channel.name))
            )
            == 1
        )


@requires_database
def test_archive_and_rename_are_serialized(channel_client):
    client, app, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    barrier = Barrier(2)

    def write(action):
        barrier.wait(timeout=5)
        with TestClient(app) as concurrent:
            if action == "rename":
                return concurrent.patch(
                    path, json={"name": "Renamed"}, headers=ORIGIN
                ).status_code
            return concurrent.post(f"{path}/archive", headers=ORIGIN).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        renamed, archived = list(pool.map(write, ["rename", "archive"]))
    assert renamed in (200, 409)
    assert archived == 200
    assert client.get(path).status_code == 404


@requires_database
@pytest.mark.parametrize(
    "change,expected", [("demote", 403), ("remove", 404), ("delete", 404)]
)
@pytest.mark.parametrize("action", ["rename", "create_private", "organize", "topic"])
def test_queued_mutation_rechecks_membership_after_workspace_lock(
    channel_client, change, expected, action
):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    act_as(app, ids["bob"])
    attempted = Event()
    engine = get_engine()
    with engine.connect() as blocker:
        transaction = blocker.begin()
        blocker.execute(
            text("SELECT id FROM workspaces WHERE id=:w FOR UPDATE"),
            {"w": workspace_id},
        )

        def signal_attempt(conn, cursor, statement, parameters, context, executemany):
            if "FROM workspaces" in statement and "FOR UPDATE" in statement:
                attempted.set()

        def rename():
            with TestClient(app) as concurrent:
                if action == "create_private":
                    return concurrent.post(
                        f"/workspaces/{workspace_id}/channels",
                        json={"name": "Unauthorized", "visibility": "private"},
                        headers=ORIGIN,
                    )
                if action == "topic":
                    return concurrent.patch(
                        f"/workspaces/{workspace_id}/channels/{channel['id']}/topic",
                        json={"topic": "Unauthorized"},
                        headers=ORIGIN,
                    )
                if action == "organize":
                    return concurrent.patch(
                        f"/workspaces/{workspace_id}/channels/{channel['id']}/organization",
                        json={"category": "Unauthorized", "sort": 1},
                        headers=ORIGIN,
                    )
                return concurrent.patch(
                    f"/workspaces/{workspace_id}/channels/{channel['id']}",
                    json={"name": "Unauthorized"},
                    headers=ORIGIN,
                )

        event.listen(engine, "before_cursor_execute", signal_attempt)
        try:
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(rename)
                try:
                    assert attempted.wait(5)
                    if change == "delete":
                        blocker.execute(
                            text("DELETE FROM workspaces WHERE id=:w"),
                            {"w": workspace_id},
                        )
                    else:
                        sql = (
                            "UPDATE workspace_members SET role='member' "
                            "WHERE workspace_id=:w AND user_id=:u"
                            if change == "demote"
                            else "DELETE FROM workspace_members "
                            "WHERE workspace_id=:w AND user_id=:u"
                        )
                        blocker.execute(text(sql), {"w": workspace_id, "u": ids["bob"]})
                finally:
                    transaction.commit()
                assert pending.result(timeout=10).status_code == expected
        finally:
            event.remove(engine, "before_cursor_execute", signal_attempt)


@requires_database
def test_notification_access_matches_visibility_and_current_memberships(channel_client):
    client, _, ids, workspace_id = channel_client
    public = make_channel(client, workspace_id)
    private = make_channel(client, workspace_id, "Secret", "private")
    public_id, private_id = uuid.UUID(public["id"]), uuid.UUID(private["id"])
    allowed = channel_service.can_receive_channel_update
    assert allowed(ids["carol"], workspace_id, public_id)
    assert not allowed(ids["dave"], workspace_id, public_id)
    assert not allowed(ids["bob"], workspace_id, private_id)
    assert allowed(ids["alice"], workspace_id, private_id)
    assert not allowed(ids["alice"], uuid.uuid4(), private_id)
    assert not allowed(ids["alice"], workspace_id, uuid.uuid4())
    client.post(
        f"/workspaces/{workspace_id}/channels/{private_id}/archive", headers=ORIGIN
    )
    assert allowed(ids["alice"], workspace_id, private_id)
    with get_engine().begin() as connection:
        connection.execute(
            text("DELETE FROM workspace_members WHERE workspace_id=:w AND user_id=:u"),
            {"w": workspace_id, "u": ids["alice"]},
        )
    assert not allowed(ids["alice"], workspace_id, private_id)
    assert not allowed(ids["alice"], workspace_id, public_id)


@requires_database
def test_notifications_happen_after_commit_and_failures_do_not_undo_writes(
    channel_client, monkeypatch
):
    client, app, _, workspace_id = channel_client
    notified = []

    async def notify(workspace, channel):
        with Session(get_engine()) as session:
            assert session.get(Channel, channel) is not None
        notified.append(channel)
        raise RuntimeError("Simulated socket failure")

    monkeypatch.setattr(app.state.realtime, "broadcast_channel_list", notify)
    created = make_channel(client, workspace_id)
    assert notified == [uuid.UUID(created["id"])]
    response = client.post(
        f"/workspaces/{workspace_id}/channels", json={"name": "General"}, headers=ORIGIN
    )
    assert response.status_code == 409
    assert len(notified) == 1


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"topic": 123},
        {"topic": []},
        {"topic": "x" * 251},
        {"topic": "line\nbreak"},
        {"topic": "\ttrimmed"},
        {"topic": "\u0000"},
        {"topic": "a\u2028b"},
        {"topic": "a\u2029b"},
        {"topic": "valid", "description": "not this story"},
    ],
)
def test_invalid_topic_payload_is_rejected_before_database_access(body):
    app = create_app()
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(uuid.uuid4())
    app.dependency_overrides[get_session] = lambda: None
    with TestClient(app) as client:
        response = client.patch(
            f"/workspaces/{uuid.uuid4()}/channels/{uuid.uuid4()}/topic",
            json=body,
            headers=ORIGIN,
        )
    assert response.status_code == 422
    assert response.headers["cache-control"] == "no-store"


def test_topic_requires_authentication_before_database_access():
    app = create_app()

    def unexpected_session():
        pytest.fail("Unauthenticated requests must not access the database")

    app.dependency_overrides[get_session] = unexpected_session
    with TestClient(app) as client:
        response = client.patch(
            f"/workspaces/{uuid.uuid4()}/channels/{uuid.uuid4()}/topic",
            json={"topic": "private data"},
            headers=ORIGIN,
        )
    assert response.status_code == 401


@requires_database
@pytest.mark.parametrize("topic", ["  Kế hoạch 🚀  ", "🚀" * 250, "", "   ", None])
def test_topic_roundtrip_is_independent_of_name(channel_client, topic):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    assert channel["topic"] is None
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    response = client.patch(f"{path}/topic", json={"topic": topic}, headers=ORIGIN)
    assert response.status_code == 200
    expected = (topic.strip() or None) if topic is not None else None
    assert response.json()["topic"] == expected
    assert response.json()["name"] == "General"
    assert client.get(path).json()["topic"] == expected
    assert (
        client.get(f"/workspaces/{workspace_id}/channels").json()[0]["topic"]
        == expected
    )
    renamed = client.patch(path, json={"name": "Renamed"}, headers=ORIGIN)
    assert renamed.json()["topic"] == expected
    archived = client.post(f"{path}/archive", headers=ORIGIN)
    assert archived.json()["topic"] == expected
    assert (
        client.patch(
            f"{path}/topic", json={"topic": "late"}, headers=ORIGIN
        ).status_code
        == 409
    )


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
@pytest.mark.parametrize(
    "actor,expected", [("alice", 200), ("bob", 200), ("carol", 403), ("dave", 404)]
)
def test_topic_uses_workspace_role_and_visibility(
    channel_client, visibility, actor, expected
):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, visibility=visibility)
    if visibility == "private" and actor != "alice":
        expected = 404
    act_as(app, ids[actor])
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}/topic"
    assert (
        client.patch(path, json={"topic": "changed"}, headers=ORIGIN).status_code
        == expected
    )
    with Session(get_engine()) as session:
        assert session.get(Channel, uuid.UUID(channel["id"])).topic == (
            "changed" if expected == 200 else None
        )


@requires_database
def test_demoted_creator_cannot_update_topic(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, visibility="private")
    with get_engine().begin() as connection:
        connection.execute(
            text(
                "UPDATE workspace_members SET role='member' "
                "WHERE workspace_id=:w AND user_id=:u"
            ),
            {"w": workspace_id, "u": ids["alice"]},
        )
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}/topic"
    assert (
        client.patch(path, json={"topic": "changed"}, headers=ORIGIN).status_code == 403
    )


@requires_database
def test_topic_rejects_invalid_writes_without_changing_saved_data(channel_client):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    assert (
        client.patch(
            f"{path}/topic", json={"topic": "Saved"}, headers=ORIGIN
        ).status_code
        == 200
    )
    for body, headers, expected in [
        ({"topic": "x" * 251}, ORIGIN, 422),
        ({"topic": "Other"}, {"Origin": "https://untrusted.example"}, 403),
        ({"topic": "Other"}, {}, 403),
    ]:
        assert (
            client.patch(f"{path}/topic", json=body, headers=headers).status_code
            == expected
        )
        assert client.get(path).json()["topic"] == "Saved"
    assert (
        client.patch(path, json={"topic": "wrong endpoint"}, headers=ORIGIN).status_code
        == 422
    )
    assert (
        client.patch(
            f"/workspaces/{uuid.uuid4()}/channels/{channel['id']}/topic",
            json={"topic": "cross workspace"},
            headers=ORIGIN,
        ).status_code
        == 404
    )


@requires_database
def test_topic_notification_observes_commit_and_failure_keeps_saved_topic(
    channel_client, monkeypatch
):
    client, app, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    notified = []

    async def notify(workspace, channel_id):
        with Session(get_engine()) as session:
            assert session.get(Channel, channel_id).topic == "Committed"
        notified.append((workspace, channel_id))
        raise RuntimeError("Simulated notification outage")

    monkeypatch.setattr(app.state.realtime, "broadcast_channel_list", notify)
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    assert (
        client.patch(
            f"{path}/topic", json={"topic": "Committed"}, headers=ORIGIN
        ).status_code
        == 200
    )
    assert notified == [(workspace_id, uuid.UUID(channel["id"]))]
    assert client.get(path).json()["topic"] == "Committed"


@requires_database
@pytest.mark.parametrize("other", ["rename", "archive"])
def test_topic_changes_are_serialized_with_other_channel_writes(channel_client, other):
    client, app, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    path = f"/workspaces/{workspace_id}/channels/{channel['id']}"
    barrier = Barrier(2)

    def write(action):
        barrier.wait(timeout=5)
        with TestClient(app) as concurrent:
            if action == "topic":
                return concurrent.patch(
                    f"{path}/topic", json={"topic": "Saved"}, headers=ORIGIN
                ).status_code
            if action == "rename":
                return concurrent.patch(
                    path, json={"name": "Renamed"}, headers=ORIGIN
                ).status_code
            return concurrent.post(f"{path}/archive", headers=ORIGIN).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        topic_status, other_status = list(pool.map(write, ["topic", other]))
    assert other_status == 200
    assert topic_status in ([200] if other == "rename" else [200, 409])
    with Session(get_engine()) as session:
        saved = session.get(Channel, uuid.UUID(channel["id"]))
        assert saved.name == ("Renamed" if other == "rename" else "General")
        assert saved.topic == ("Saved" if topic_status == 200 else None)


def members_url(workspace_id, channel_id):
    return f"/workspaces/{workspace_id}/channels/{channel_id}/members"


@requires_database
def test_discovery_returns_current_topic(channel_client):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    assert (
        client.patch(
            f"/workspaces/{workspace_id}/channels/{channel['id']}/topic",
            json={"topic": "Current topic"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    response = client.get(discover_url(workspace_id))
    assert response.status_code == 200
    assert response.json()[0]["topic"] == "Current topic"


def discover_url(workspace_id):
    return f"/workspaces/{workspace_id}/channels/discover"


def join_url(workspace_id, channel_id):
    return f"/workspaces/{workspace_id}/channels/{channel_id}/join"


def archive_channel_api(client, workspace_id, channel_id):
    response = client.post(
        f"/workspaces/{workspace_id}/channels/{channel_id}/archive", headers=ORIGIN
    )
    assert response.status_code == 200
    return response.json()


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
def test_list_members_of_public_channel_visible_to_workspace_members(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    url = members_url(workspace_id, channel["id"])

    body = client.get(url).json()
    assert body["channel"]["id"] == channel["id"]
    assert body["channel"]["visibility"] == "public"
    assert body["current_user_id"] == str(ids["alice"])
    assert [m["user_id"] for m in body["members"]] == [str(ids["alice"])]
    assert body["members"][0]["role"] == "owner"
    assert body["members"][0]["avatar_url"] is None

    act_as(app, ids["carol"])
    response = client.get(url)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"


@requires_database
def test_list_members_of_private_channel_hidden_from_non_members(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "secret", "private")
    url = members_url(workspace_id, channel["id"])

    assert client.get(url).status_code == 200
    act_as(app, ids["carol"])
    assert client.get(url).status_code == 404
    act_as(app, ids["bob"])
    assert client.get(url).status_code == 404


@requires_database
def test_list_members_unknown_channel_or_workspace_returns_404(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    assert client.get(members_url(workspace_id, uuid.uuid4())).status_code == 404
    act_as(app, ids["dave"])
    assert client.get(members_url(workspace_id, channel["id"])).status_code == 404


@requires_database
@pytest.mark.parametrize(
    "actor,expected",
    [("alice", 201), ("bob", 201), ("carol", 403), ("dave", 404)],
)
def test_add_member_requires_admin_or_owner(channel_client, actor, expected):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    act_as(app, ids[actor])
    response = client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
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
    channel = make_channel(client, workspace_id, "general", "public")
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
    channel = make_channel(client, workspace_id, "general", "public")
    response = client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["dave"])},
        headers=ORIGIN,
    )
    assert response.status_code == 404


@requires_database
def test_add_existing_member_conflicts(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    response = client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["alice"])},
        headers=ORIGIN,
    )
    assert response.status_code == 409


@requires_database
def test_add_member_to_private_channel_requires_visibility(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "secret", "private")
    url = members_url(workspace_id, channel["id"])

    act_as(app, ids["bob"])
    assert (
        client.post(
            url, json={"user_id": str(ids["carol"])}, headers=ORIGIN
        ).status_code
        == 404
    )

    act_as(app, ids["alice"])
    assert (
        client.post(
            url, json={"user_id": str(ids["carol"])}, headers=ORIGIN
        ).status_code
        == 201
    )


@requires_database
def test_cannot_add_member_to_archived_channel(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    archive_channel_api(client, workspace_id, channel["id"])
    response = client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
    )
    assert response.status_code == 409


@requires_database
def test_cannot_remove_member_from_archived_channel(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
    )
    archive_channel_api(client, workspace_id, channel["id"])
    response = client.delete(
        f"{members_url(workspace_id, channel['id'])}/{ids['carol']}", headers=ORIGIN
    )
    assert response.status_code == 409


@requires_database
@pytest.mark.parametrize("origin", [None, "https://foreign.invalid", "null"])
def test_add_member_rejects_untrusted_origin(channel_client, origin):
    client, _, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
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
    channel = make_channel(client, workspace_id, "general", "public")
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
    channel = make_channel(client, workspace_id, "general", "public")
    response = client.delete(
        f"{members_url(workspace_id, channel['id'])}/{ids['carol']}", headers=ORIGIN
    )
    assert response.status_code == 404


@requires_database
def test_leave_channel_removes_self(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    url = members_url(workspace_id, channel["id"])
    client.post(url, json={"user_id": str(ids["carol"])}, headers=ORIGIN)

    act_as(app, ids["carol"])
    response = client.delete(f"{url}/me", headers=ORIGIN)
    assert response.status_code == 204
    with Session(get_engine()) as session:
        assert (
            session.get(
                ChannelMember, (uuid.UUID(channel["id"]), workspace_id, ids["carol"])
            )
            is None
        )


@requires_database
def test_leave_when_not_a_member_returns_404(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    act_as(app, ids["carol"])
    response = client.delete(
        f"{members_url(workspace_id, channel['id'])}/me", headers=ORIGIN
    )
    assert response.status_code == 404


@requires_database
def test_last_member_cannot_leave_private_channel(channel_client):
    # Non-creator last member of a private channel cannot leave (409).
    # Setup: Alice (creator/owner) creates channel, adds Bob (admin).
    # Bob removes Alice, then Bob tries to leave as the sole remaining member.
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "secret", "private")
    client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["bob"])},
        headers=ORIGIN,
    )
    act_as(app, ids["bob"])
    client.delete(
        f"{members_url(workspace_id, channel['id'])}/{ids['alice']}", headers=ORIGIN
    )
    response = client.delete(
        f"{members_url(workspace_id, channel['id'])}/me", headers=ORIGIN
    )
    assert response.status_code == 409
    with Session(get_engine()) as session:
        assert session.get(Channel, uuid.UUID(channel["id"])) is not None


@requires_database
def test_creator_leaving_private_channel_deletes_it(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "secret", "private")
    channel_id = uuid.UUID(channel["id"])
    client.post(
        members_url(workspace_id, channel_id),
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
    )
    response = client.delete(f"{members_url(workspace_id, channel_id)}/me", headers=ORIGIN)
    assert response.status_code == 204
    with Session(get_engine()) as session:
        assert session.get(Channel, channel_id) is None
        assert session.get(ChannelMember, (channel_id, workspace_id, ids["alice"])) is None
        assert session.get(ChannelMember, (channel_id, workspace_id, ids["carol"])) is None


@requires_database
def test_creator_leaving_as_sole_member_deletes_private_channel(channel_client):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "secret", "private")
    channel_id = uuid.UUID(channel["id"])
    response = client.delete(f"{members_url(workspace_id, channel_id)}/me", headers=ORIGIN)
    assert response.status_code == 204
    with Session(get_engine()) as session:
        assert session.get(Channel, channel_id) is None


@requires_database
def test_creator_leaving_public_channel_does_not_delete_it(channel_client):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    channel_id = uuid.UUID(channel["id"])
    response = client.delete(f"{members_url(workspace_id, channel_id)}/me", headers=ORIGIN)
    assert response.status_code == 204
    with Session(get_engine()) as session:
        assert session.get(Channel, channel_id) is not None


@requires_database
def test_member_can_leave_private_channel_when_not_last(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "secret", "private")
    client.post(
        members_url(workspace_id, channel["id"]),
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
    )
    act_as(app, ids["carol"])
    response = client.delete(
        f"{members_url(workspace_id, channel['id'])}/me", headers=ORIGIN
    )
    assert response.status_code == 204


@requires_database
def test_last_member_can_leave_public_channel(channel_client):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id, "general", "public")
    response = client.delete(
        f"{members_url(workspace_id, channel['id'])}/me", headers=ORIGIN
    )
    assert response.status_code == 204


@requires_database
def test_discover_lists_public_channels_hiding_private(channel_client):
    client, app, ids, workspace_id = channel_client
    general = make_channel(client, workspace_id, "general", "public")
    random_channel = make_channel(client, workspace_id, "random", "public")
    make_channel(client, workspace_id, "secret", "private")

    act_as(app, ids["carol"])
    response = client.get(discover_url(workspace_id))
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert [c["id"] for c in body] == [random_channel["id"], general["id"]]
    assert all(c["visibility"] == "public" for c in body)
    assert all(c["is_member"] is False for c in body)


@requires_database
def test_discover_marks_channels_the_caller_joined(channel_client):
    client, app, ids, workspace_id = channel_client
    general = make_channel(client, workspace_id, "general", "public")
    make_channel(client, workspace_id, "random", "public")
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
    make_channel(client, workspace_id, "general", "public")
    make_channel(client, workspace_id, "random", "public")
    make_channel(client, workspace_id, "General-Announcements", "public")

    body = client.get(discover_url(workspace_id), params={"q": "gen"}).json()
    assert {c["name"] for c in body} == {"general", "General-Announcements"}

    body = client.get(discover_url(workspace_id), params={"q": "RANDOM"}).json()
    assert {c["name"] for c in body} == {"random"}


@requires_database
@pytest.mark.parametrize("wildcard", ["%", "_"])
def test_discover_treats_like_wildcards_literally(channel_client, wildcard):
    client, _, _, workspace_id = channel_client
    make_channel(client, workspace_id, "general", "public")
    body = client.get(discover_url(workspace_id), params={"q": wildcard}).json()
    assert body == []


@requires_database
def test_discover_excludes_archived_channels(channel_client):
    client, _, _, workspace_id = channel_client
    general = make_channel(client, workspace_id, "general", "public")
    make_channel(client, workspace_id, "random", "public")
    archive_channel_api(client, workspace_id, general["id"])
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
    general = make_channel(client, workspace_id, "general", "public")

    act_as(app, ids["carol"])
    response = client.post(join_url(workspace_id, general["id"]), headers=ORIGIN)
    assert response.status_code == 201
    assert response.json()["user_id"] == str(ids["carol"])
    with Session(get_engine()) as session:
        assert (
            session.get(
                ChannelMember, (uuid.UUID(general["id"]), workspace_id, ids["carol"])
            )
            is not None
        )


@requires_database
def test_join_private_channel_returns_404(channel_client):
    client, app, ids, workspace_id = channel_client
    secret = make_channel(client, workspace_id, "secret", "private")
    act_as(app, ids["carol"])
    response = client.post(join_url(workspace_id, secret["id"]), headers=ORIGIN)
    assert response.status_code == 404
    with Session(get_engine()) as session:
        assert (
            session.get(
                ChannelMember, (uuid.UUID(secret["id"]), workspace_id, ids["carol"])
            )
            is None
        )


@requires_database
def test_join_when_already_member_conflicts(channel_client):
    client, app, ids, workspace_id = channel_client
    general = make_channel(client, workspace_id, "general", "public")
    act_as(app, ids["carol"])
    assert (
        client.post(join_url(workspace_id, general["id"]), headers=ORIGIN).status_code
        == 201
    )
    assert (
        client.post(join_url(workspace_id, general["id"]), headers=ORIGIN).status_code
        == 409
    )


@requires_database
def test_join_requires_workspace_membership(channel_client):
    client, app, ids, workspace_id = channel_client
    general = make_channel(client, workspace_id, "general", "public")
    act_as(app, ids["dave"])
    assert (
        client.post(join_url(workspace_id, general["id"]), headers=ORIGIN).status_code
        == 404
    )


@requires_database
def test_join_unknown_channel_returns_404(channel_client):
    client, _, _, workspace_id = channel_client
    assert (
        client.post(join_url(workspace_id, uuid.uuid4()), headers=ORIGIN).status_code
        == 404
    )


@requires_database
@pytest.mark.parametrize("origin", [None, "https://foreign.invalid", "null"])
def test_join_rejects_untrusted_origin(channel_client, origin):
    client, app, ids, workspace_id = channel_client
    general = make_channel(client, workspace_id, "general", "public")
    act_as(app, ids["carol"])
    response = client.post(
        join_url(workspace_id, general["id"]),
        headers={} if origin is None else {"Origin": origin},
    )
    assert response.status_code == 403
    with Session(get_engine()) as session:
        assert (
            session.get(
                ChannelMember, (uuid.UUID(general["id"]), workspace_id, ids["carol"])
            )
            is None
        )


@requires_database
def test_remove_member_rejects_self_removal(channel_client):
    client, _, ids, workspace_id = channel_client
    # Self-removal uses the dedicated leave contract for every workspace role.
    secret = make_channel(client, workspace_id, "secret", "private")
    response = client.delete(
        f"{members_url(workspace_id, secret['id'])}/{ids['alice']}", headers=ORIGIN
    )
    assert response.status_code == 403
    with Session(get_engine()) as session:
        assert (
            session.get(
                ChannelMember, (uuid.UUID(secret["id"]), workspace_id, ids["alice"])
            )
            is not None
        )


@requires_database
def test_remove_non_last_member_of_private_channel_succeeds(channel_client):
    client, _, ids, workspace_id = channel_client
    secret = make_channel(client, workspace_id, "secret", "private")
    client.post(
        members_url(workspace_id, secret["id"]),
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
    )
    response = client.delete(
        f"{members_url(workspace_id, secret['id'])}/{ids['carol']}", headers=ORIGIN
    )
    assert response.status_code == 204


@requires_database
def test_organization_preserves_topic_members_and_messages(channel_client):
    client, _, _, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    root = f"/workspaces/{workspace_id}/channels"
    path = f"{root}/{channel['id']}"
    members = client.get(f"{path}/members").json()
    sent = client.post(
        f"{path}/messages",
        json={
            "content": "Keep this conversation",
            "client_request_id": str(uuid.uuid4()),
        },
        headers=ORIGIN,
    )
    assert sent.status_code == 201
    assert (
        client.patch(
            f"{path}/topic", json={"topic": "Release topic"}, headers=ORIGIN
        ).status_code
        == 200
    )
    organized = client.patch(
        f"{path}/organization", json={"category": "Releases", "sort": 3}, headers=ORIGIN
    )
    assert organized.status_code == 200
    assert organized.json()["topic"] == "Release topic"
    updated = client.patch(
        f"{path}/topic", json={"topic": "Updated topic"}, headers=ORIGIN
    )
    assert updated.status_code == 200
    assert (updated.json()["category"], updated.json()["sort"]) == ("Releases", 3)
    for response in [
        client.get(path).json(),
        client.get(root).json()[0],
        client.get(f"{root}/discover").json()[0],
    ]:
        assert (response["topic"], response["category"], response["sort"]) == (
            "Updated topic",
            "Releases",
            3,
        )
    assert client.get(f"{path}/members").json() == members
    assert client.get(f"{path}/messages").json()["items"][0]["id"] == sent.json()["id"]


@requires_database
def test_channel_responses_report_caller_membership_until_joined(channel_client):
    client, app, ids, workspace_id = channel_client
    general = make_channel(client, workspace_id, "general", "public")
    channel_url = f"/workspaces/{workspace_id}/channels/{general['id']}"
    assert client.get(channel_url).json()["is_member"] is True

    # A public channel is listed to every workspace member, but only the creator
    # starts as a member, so the others must be told they still need to join.
    act_as(app, ids["carol"])
    listed = client.get(f"/workspaces/{workspace_id}/channels").json()
    assert [(c["name"], c["is_member"], c["can_post"]) for c in listed] == [
        ("general", False, False)
    ]
    assert client.get(channel_url).json()["is_member"] is False

    client.post(join_url(workspace_id, general["id"]), headers=ORIGIN)
    listed = client.get(f"/workspaces/{workspace_id}/channels").json()
    assert [(c["is_member"], c["can_post"]) for c in listed] == [(True, True)]
    assert client.get(channel_url).json()["is_member"] is True


@requires_database
def test_membership_notifications_follow_commit_and_failures_do_not_undo_writes(
    channel_client, monkeypatch
):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id, visibility="private")
    channel_id = uuid.UUID(channel["id"])
    events = []

    async def changed(workspace, room, user, removed=False):
        with Session(get_engine()) as session:
            member = session.get(ChannelMember, (room, workspace, user))
            assert (member is None) is removed
        events.append((workspace, room, user, removed))
        raise RuntimeError("Notification unavailable")

    monkeypatch.setattr(app.state.realtime, "channel_membership_changed", changed)
    url = members_url(workspace_id, channel_id)
    added = client.post(url, json={"user_id": str(ids["carol"])}, headers=ORIGIN)
    assert added.status_code == 201
    assert added.json()["role"] == "member"
    assert added.json()["avatar_url"] is None
    assert (
        client.post(url, json={"user_id": str(ids["bob"])}, headers=ORIGIN).status_code
        == 201
    )
    assert (
        client.post(
            url, json={"user_id": str(ids["carol"])}, headers=ORIGIN
        ).status_code
        == 409
    )
    assert len(events) == 2
    assert client.delete(f"{url}/{ids['carol']}", headers=ORIGIN).status_code == 204
    # Alice's leave as creator deletes the private channel and kicks Bob too.
    assert client.delete(f"{url}/me", headers=ORIGIN).status_code == 204
    with Session(get_engine()) as session:
        assert session.get(Channel, channel_id) is None
    assert events == [
        (workspace_id, channel_id, ids["carol"], False),
        (workspace_id, channel_id, ids["bob"], False),
        (workspace_id, channel_id, ids["carol"], True),
        (workspace_id, channel_id, ids["alice"], True),
        (workspace_id, channel_id, ids["bob"], True),
    ]


@requires_database
def test_member_list_uses_current_workspace_roles_and_profile_avatar(channel_client):
    client, _, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    url = members_url(workspace_id, channel["id"])
    client.post(url, json={"user_id": str(ids["bob"])}, headers=ORIGIN)
    with Session(get_engine()) as session:
        session.get(User, ids["bob"]).avatar_url = "https://example.com/bob.png"
        session.get(WorkspaceMember, (workspace_id, ids["bob"])).role = "member"
        session.commit()
    member = next(
        m for m in client.get(url).json()["members"] if m["user_id"] == str(ids["bob"])
    )
    assert member["role"] == "member"
    assert member["avatar_url"] == "https://example.com/bob.png"
