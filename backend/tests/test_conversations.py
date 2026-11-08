import uuid
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
import test_channels
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.websockets import WebSocketDisconnect
from test_channels import (  # noqa: F401
    ORIGIN,
    act_as,
    make_channel,
    requires_database,
)

from app.core.database import get_engine, get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.core.realtime import deny_channel_access
from app.features.auth import session as auth_session
from app.features.channels.models import Channel, ChannelMember
from app.features.workspaces.models import WorkspaceMember
from app.main import create_app

channel_client = test_channels.channel_client


def base(workspace_id):
    return f"/workspaces/{workspace_id}/conversations"


def start(client, workspace_id, *user_ids, status=None):
    response = client.post(
        base(workspace_id),
        json={"user_ids": [str(user_id) for user_id in user_ids]},
        headers=ORIGIN,
    )
    if status is not None:
        assert response.status_code == status, response.text
    return response


def member_ids(conversation):
    return {member["user_id"] for member in conversation["members"]}


def send(client, workspace_id, conversation_id, content="Hello"):
    response = client.post(
        f"/workspaces/{workspace_id}/channels/{conversation_id}/messages",
        json={"content": content, "client_request_id": str(uuid.uuid4())},
        headers=ORIGIN,
    )
    return response


@pytest.mark.parametrize("method", ["GET", "POST"])
def test_conversations_require_authentication(method):
    app = create_app()
    app.dependency_overrides[get_session] = lambda: None
    with TestClient(app) as client:
        response = client.request(method, base(uuid.uuid4()))
    assert response.status_code == 401


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"user_ids": []},
        {"user_ids": ["not-a-uuid"]},
        {"user_ids": "abc"},
        {"user_ids": [str(uuid.uuid4()) for _ in range(9)]},
        {"user_ids": [str(uuid.uuid4())], "name": "Extra"},
    ],
)
def test_invalid_conversation_request_is_rejected(body):
    app = create_app()
    app.dependency_overrides[get_session] = lambda: None
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(uuid.uuid4())
    with TestClient(app) as client:
        response = client.post(base(uuid.uuid4()), json=body, headers=ORIGIN)
    assert response.status_code == 422


def test_starting_a_conversation_requires_same_origin():
    app = create_app()
    app.dependency_overrides[get_session] = lambda: None
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(uuid.uuid4())
    with TestClient(app) as client:
        response = client.post(
            base(uuid.uuid4()),
            json={"user_ids": [str(uuid.uuid4())]},
            headers={"Origin": "https://evil.example"},
        )
    assert response.status_code == 403


@requires_database
def test_direct_message_is_created_once_for_both_participants(channel_client):
    client, app, ids, workspace_id = channel_client
    app.state.realtime.broadcast_channel_list = AsyncMock()
    created = start(client, workspace_id, ids["bob"], status=201).json()
    assert created["type"] == "direct"
    assert created["workspace_id"] == str(workspace_id)
    assert member_ids(created) == {str(ids["alice"]), str(ids["bob"])}
    assert {member["display_name"] for member in created["members"]} == {
        "Alice",
        "Bob",
    }
    assert created["last_message_at"] is None
    app.state.realtime.broadcast_channel_list.assert_awaited_once_with(
        workspace_id, uuid.UUID(created["id"])
    )

    again = start(client, workspace_id, ids["bob"], ids["bob"], status=200).json()
    assert again["id"] == created["id"]
    act_as(app, ids["bob"])
    reverse = start(client, workspace_id, ids["alice"], status=200).json()
    assert reverse["id"] == created["id"]
    assert app.state.realtime.broadcast_channel_list.await_count == 1


@requires_database
def test_group_conversation_is_reused_for_the_same_member_set(channel_client):
    client, app, ids, workspace_id = channel_client
    group = start(client, workspace_id, ids["bob"], ids["carol"], status=201).json()
    assert group["type"] == "group"
    assert member_ids(group) == {str(ids[name]) for name in ("alice", "bob", "carol")}
    act_as(app, ids["carol"])
    same = start(client, workspace_id, ids["alice"], ids["bob"], status=200).json()
    assert same["id"] == group["id"]
    direct = start(client, workspace_id, ids["bob"], status=201).json()
    assert direct["type"] == "direct"
    assert direct["id"] != group["id"]


@requires_database
def test_self_and_outsiders_cannot_be_conversation_members(channel_client):
    client, app, ids, workspace_id = channel_client
    alone = start(client, workspace_id, ids["alice"], status=422)
    assert alone.json()["detail"] == "Choose at least one other workspace member."
    outsider = start(client, workspace_id, ids["dave"], status=404)
    assert outsider.json()["detail"] == "User is not a workspace member."
    start(client, workspace_id, ids["bob"], uuid.uuid4(), status=404)
    act_as(app, ids["dave"])
    start(client, workspace_id, ids["alice"], status=404)
    assert client.get(base(workspace_id)).status_code == 404
    with Session(get_engine()) as session:
        assert session.scalar(select(Channel.id)) is None


@requires_database
def test_only_participants_can_list_read_and_post(channel_client):
    client, app, ids, workspace_id = channel_client
    direct = start(client, workspace_id, ids["bob"], status=201).json()
    detail_url = f"{base(workspace_id)}/{direct['id']}"
    assert send(client, workspace_id, direct["id"]).status_code == 201

    act_as(app, ids["bob"])
    assert [item["id"] for item in client.get(base(workspace_id)).json()] == [
        direct["id"]
    ]
    assert client.get(detail_url).json()["id"] == direct["id"]
    history = client.get(f"/workspaces/{workspace_id}/channels/{direct['id']}/messages")
    assert [message["content"] for message in history.json()["items"]] == ["Hello"]
    assert send(client, workspace_id, direct["id"], "Hi Alice").status_code == 201

    act_as(app, ids["carol"])
    assert client.get(base(workspace_id)).json() == []
    assert client.get(detail_url).status_code == 404
    assert send(client, workspace_id, direct["id"]).status_code == 404
    assert (
        client.get(
            f"/workspaces/{workspace_id}/channels/{direct['id']}/messages"
        ).status_code
        == 404
    )


@requires_database
def test_conversations_never_appear_or_act_as_channels(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    direct = start(client, workspace_id, ids["bob"], status=201).json()
    group = start(client, workspace_id, ids["bob"], ids["carol"], status=201).json()
    channels = f"/workspaces/{workspace_id}/channels"
    assert [item["id"] for item in client.get(channels).json()] == [channel["id"]]
    assert [item["id"] for item in client.get(f"{channels}/discover").json()] == [
        channel["id"]
    ]
    for conversation in (direct, group):
        url = f"{channels}/{conversation['id']}"
        assert client.get(url).status_code == 404
        assert client.get(f"{url}/members").status_code == 404
        responses = [
            client.patch(url, json={"name": "Renamed"}, headers=ORIGIN),
            client.patch(f"{url}/topic", json={"topic": "x"}, headers=ORIGIN),
            client.patch(
                f"{url}/organization",
                json={"category": None, "sort": 1},
                headers=ORIGIN,
            ),
            client.post(f"{url}/archive", headers=ORIGIN),
            client.post(
                f"{url}/members",
                json={"user_id": str(ids["carol"])},
                headers=ORIGIN,
            ),
            client.post(f"{url}/join", headers=ORIGIN),
            client.delete(f"{url}/members/me", headers=ORIGIN),
            client.delete(f"{url}/members/{ids['bob']}", headers=ORIGIN),
        ]
        assert [response.status_code for response in responses] == [404] * 8
    with Session(get_engine()) as session:
        assert (
            session.scalar(
                select(Channel.archived_at).where(Channel.id == uuid.UUID(direct["id"]))
            )
            is None
        )
        members = session.scalars(
            select(ChannelMember.user_id).where(
                ChannelMember.channel_id == uuid.UUID(group["id"])
            )
        ).all()
        assert len(members) == 3


@requires_database
def test_internal_conversation_keys_do_not_reserve_channel_names(channel_client):
    client, _, ids, workspace_id = channel_client
    start(client, workspace_id, ids["bob"], status=201)
    with Session(get_engine()) as session:
        key = session.scalar(
            select(Channel.name).where(Channel.conversation_type == "direct")
        )
    make_channel(client, workspace_id, name=key)


@requires_database
def test_list_orders_by_latest_activity(channel_client):
    client, _, ids, workspace_id = channel_client
    first = start(client, workspace_id, ids["bob"], status=201).json()
    second = start(client, workspace_id, ids["carol"], status=201).json()
    listed = client.get(base(workspace_id))
    assert listed.headers["cache-control"] == "no-store"
    assert [item["id"] for item in listed.json()] == [second["id"], first["id"]]
    assert send(client, workspace_id, first["id"]).status_code == 201
    items = client.get(base(workspace_id)).json()
    assert [item["id"] for item in items] == [first["id"], second["id"]]
    assert items[0]["last_message_at"] is not None


@requires_database
def test_returning_member_rejoins_their_direct_conversation(channel_client):
    client, app, ids, workspace_id = channel_client
    direct = start(client, workspace_id, ids["carol"], status=201).json()
    assert send(client, workspace_id, direct["id"]).status_code == 201
    with Session(get_engine()) as session:
        session.execute(
            delete(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == ids["carol"],
            )
        )
        session.commit()
    remaining = client.get(base(workspace_id)).json()
    assert member_ids(remaining[0]) == {str(ids["alice"])}
    start(client, workspace_id, ids["carol"], status=404)
    with Session(get_engine()) as session:
        session.add(
            WorkspaceMember(
                workspace_id=workspace_id, user_id=ids["carol"], role="member"
            )
        )
        session.commit()
    act_as(app, ids["carol"])
    rejoined = start(client, workspace_id, ids["alice"], status=200).json()
    assert rejoined["id"] == direct["id"]
    assert member_ids(rejoined) == {str(ids["alice"]), str(ids["carol"])}
    history = client.get(
        f"/workspaces/{workspace_id}/channels/{direct['id']}/messages"
    ).json()
    assert len(history["items"]) == 1


@requires_database
def test_database_allows_one_direct_conversation_per_pair(channel_client):
    client, _, ids, workspace_id = channel_client
    start(client, workspace_id, ids["bob"], status=201)
    with Session(get_engine()) as session:
        existing = session.scalar(
            select(Channel).where(Channel.conversation_type == "direct")
        )
        with pytest.raises(IntegrityError):
            session.execute(
                text(
                    "INSERT INTO channels "
                    "(workspace_id, name, visibility, type, created_by, "
                    "conversation_type) "
                    "VALUES (:w, :n, 'private', 'text', :u, 'direct')"
                ),
                {"w": workspace_id, "n": existing.name, "u": ids["bob"]},
            )


def conversation_state(conversation_id):
    with get_engine().connect() as connection:
        row = connection.execute(
            text(
                "SELECT name, type, visibility, conversation_type, "
                "archived_at IS NULL, topic FROM channels WHERE id = :c"
            ),
            {"c": uuid.UUID(conversation_id)},
        ).one()
        members = sorted(
            str(user_id)
            for user_id in connection.scalars(
                text("SELECT user_id FROM channel_members WHERE channel_id = :c"),
                {"c": uuid.UUID(conversation_id)},
            )
        )
    return tuple(row), members


@requires_database
def test_conversation_rows_are_private_text_channels_for_the_previous_app(
    channel_client,
):
    client, _, ids, workspace_id = channel_client
    direct = start(client, workspace_id, ids["bob"], status=201).json()
    state, _ = conversation_state(direct["id"])
    assert state[1:4] == ("text", "private", "direct")


@requires_database
@pytest.mark.parametrize(
    "statement",
    [
        "UPDATE channels SET name = 'Renamed' WHERE id = :c",
        "UPDATE channels SET topic = 'Topic' WHERE id = :c",
        "UPDATE channels SET archived_at = now() WHERE id = :c",
        "UPDATE channels SET category = 'Teams', sort = 1 WHERE id = :c",
        "INSERT INTO channel_members (channel_id, workspace_id, user_id) "
        "VALUES (:c, :w, :carol)",
        "DELETE FROM channel_members WHERE channel_id = :c AND user_id = :bob",
    ],
)
def test_previous_app_writes_cannot_change_a_conversation(channel_client, statement):
    client, _, ids, workspace_id = channel_client
    direct = start(client, workspace_id, ids["bob"], status=201).json()
    before = conversation_state(direct["id"])
    with pytest.raises(IntegrityError):
        with get_engine().begin() as connection:
            connection.execute(
                text(statement),
                {
                    "c": uuid.UUID(direct["id"]),
                    "w": workspace_id,
                    "bob": ids["bob"],
                    "carol": ids["carol"],
                },
            )
    assert conversation_state(direct["id"]) == before


@requires_database
def test_removing_a_workspace_member_removes_only_their_conversation_seat(
    channel_client,
):
    client, _, ids, workspace_id = channel_client
    group = start(client, workspace_id, ids["bob"], ids["carol"], status=201).json()
    response = client.delete(
        f"/workspaces/{workspace_id}/members/{ids['carol']}", headers=ORIGIN
    )
    assert response.status_code == 204
    _, members = conversation_state(group["id"])
    assert members == sorted({str(ids["alice"]), str(ids["bob"])})


@requires_database
def test_deleting_the_workspace_removes_its_conversations(channel_client):
    client, _, ids, workspace_id = channel_client
    start(client, workspace_id, ids["bob"], status=201)
    start(client, workspace_id, ids["bob"], ids["carol"], status=201)
    response = client.delete(f"/workspaces/{workspace_id}", headers=ORIGIN)
    assert response.status_code == 204
    with Session(get_engine()) as session:
        remaining = session.scalar(
            select(func.count())
            .select_from(Channel)
            .where(Channel.workspace_id == workspace_id)
        )
    assert remaining == 0


WS_ORIGIN = {"origin": "http://testserver"}


@pytest.fixture
def activity_client(monkeypatch):
    user_id = uuid4()
    monkeypatch.setenv("SESSION_SECRET", "websocket-test-secret-at-least-32-bytes")
    monkeypatch.setattr(
        auth_session, "_verified_identity", lambda *_: AuthenticatedUser(user_id)
    )
    app = create_app(channel_access=deny_channel_access)
    with TestClient(app) as client:
        client.cookies.set("session", auth_session.create_session_token(user_id, 0))
        yield client, app, user_id


def assert_no_event(socket):
    socket.send_json({"type": "ping", "payload": {}})
    assert socket.receive_json()["type"] == "pong"


def test_new_conversation_message_reaches_participants_outside_the_room(
    activity_client,
):
    client, app, user_id = activity_client
    workspace_id, conversation_id, channel_id = uuid4(), uuid4(), uuid4()
    other = uuid4()
    participants = {user_id, other}
    app.state.realtime.conversation_members = lambda target: (
        (workspace_id, participants) if target == conversation_id else None
    )
    manager = app.state.realtime
    with client.websocket_connect("/ws", headers=WS_ORIGIN) as socket:
        socket.receive_json()
        client.portal.call(
            manager.broadcast,
            conversation_id,
            "message.created",
            {"author_id": str(other), "content": "secret"},
        )
        assert socket.receive_json() == {
            "type": "conversation.activity",
            "payload": {
                "workspace_id": str(workspace_id),
                "conversation_id": str(conversation_id),
                "from_me": False,
            },
        }
        client.portal.call(
            manager.broadcast,
            conversation_id,
            "message.created",
            {"author_id": str(user_id)},
        )
        assert socket.receive_json()["payload"]["from_me"] is True
        # Regular channels, other event types and removed participants get nothing.
        client.portal.call(
            manager.broadcast,
            channel_id,
            "message.created",
            {"author_id": str(other)},
        )
        client.portal.call(
            manager.broadcast,
            conversation_id,
            "message.reactions_updated",
            {"message_id": str(uuid4())},
        )
        participants.discard(user_id)
        client.portal.call(
            manager.broadcast,
            conversation_id,
            "message.created",
            {"author_id": str(other)},
        )
        assert_no_event(socket)


def test_revoked_session_never_receives_conversation_activity(
    activity_client, monkeypatch
):
    client, app, user_id = activity_client
    conversation_id = uuid4()
    app.state.realtime.conversation_members = lambda _: (uuid4(), {user_id})
    with client.websocket_connect("/ws", headers=WS_ORIGIN) as socket:
        socket.receive_json()
        monkeypatch.setattr(auth_session, "_verified_identity", lambda *_: None)
        client.portal.call(
            app.state.realtime.broadcast,
            conversation_id,
            "message.created",
            {"author_id": str(uuid4())},
        )
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()
        assert closed.value.code == 4401


def test_activity_lookup_failure_does_not_break_room_delivery(activity_client):
    client, app, _ = activity_client

    def broken(_):
        raise RuntimeError("database unavailable")

    app.state.realtime.conversation_members = broken
    with client.websocket_connect("/ws", headers=WS_ORIGIN) as socket:
        socket.receive_json()
        client.portal.call(
            app.state.realtime.broadcast,
            uuid4(),
            "message.created",
            {"author_id": str(uuid4())},
        )
        assert_no_event(socket)


@requires_database
def test_app_resolves_current_conversation_participants(channel_client):
    client, app, ids, workspace_id = channel_client
    channel = make_channel(client, workspace_id)
    group = start(client, workspace_id, ids["bob"], ids["carol"], status=201).json()
    lookup = app.state.realtime.conversation_members
    assert lookup(uuid.UUID(group["id"])) == (
        workspace_id,
        {ids["alice"], ids["bob"], ids["carol"]},
    )
    assert lookup(uuid.UUID(channel["id"])) is None
    assert lookup(uuid4()) is None


@requires_database
def test_sending_to_a_conversation_announces_activity(channel_client):
    client, app, ids, workspace_id = channel_client
    direct = start(client, workspace_id, ids["bob"], status=201).json()
    app.state.realtime.notify_conversation = AsyncMock()
    assert send(client, workspace_id, direct["id"]).status_code == 201
    app.state.realtime.notify_conversation.assert_awaited_once()
    assert app.state.realtime.notify_conversation.await_args.args[0] == uuid.UUID(
        direct["id"]
    )
