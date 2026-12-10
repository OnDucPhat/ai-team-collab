import uuid
from unittest.mock import AsyncMock

import pytest
import test_channels
from fastapi.testclient import TestClient
from sqlalchemy import text
from test_channels import (  # noqa: F401
    ORIGIN,
    act_as,
    make_channel,
    requires_database,
)

from app.core.database import get_engine, get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.main import create_app

channel_client = test_channels.channel_client


def path(workspace, channel):
    return f"/workspaces/{workspace}/channels/{channel}/messages"


@pytest.mark.parametrize("method", ["GET", "POST"])
def test_messages_require_authentication(method):
    app = create_app()
    app.dependency_overrides[get_session] = lambda: None
    with TestClient(app) as client:
        response = client.request(method, path(uuid.uuid4(), uuid.uuid4()))
    assert response.status_code == 401


@pytest.mark.parametrize("content", ["", " \n\t", "x" * 5001, "a\x00b", 123, None])
def test_invalid_message_is_rejected(content):
    app = create_app()
    app.dependency_overrides[get_session] = lambda: None
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(uuid.uuid4())
    with TestClient(app) as client:
        response = client.post(
            path(uuid.uuid4(), uuid.uuid4()),
            json={"content": content, "client_request_id": str(uuid.uuid4())},
            headers=ORIGIN,
        )
    assert response.status_code == 422


@requires_database
def test_send_persist_retry_and_history(channel_client):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    endpoint = path(workspace, channel["id"])
    app.state.realtime.broadcast = AsyncMock()
    body = {
        "content": "Hello\n<script>plain text</script> 👋",
        "client_request_id": str(uuid.uuid4()),
    }
    first = client.post(endpoint, json=body, headers=ORIGIN)
    assert first.status_code == 201
    message = first.json()
    assert message["author_id"] == str(ids["alice"])
    assert message["author_name"] == "Alice"
    assert message["content"] == body["content"]
    assert first.headers["cache-control"] == "no-store"
    assert client.post(endpoint, json=body, headers=ORIGIN).json() == message
    app.state.realtime.broadcast.assert_awaited_once()
    assert client.get(endpoint).json() == {"items": [message], "next_before": None}
    changed = {**body, "content": "Changed"}
    assert client.post(endpoint, json=changed, headers=ORIGIN).status_code == 409
    with get_engine().connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM messages")) == 1
        assert connection.scalar(
            text("SELECT relrowsecurity FROM pg_class WHERE relname='messages'")
        )


@requires_database
@pytest.mark.parametrize(
    "visibility,actor,allowed",
    [
        ("public", "carol", False),
        ("private", "bob", False),
        ("private", "alice", True),
        ("public", "dave", False),
        ("public", "bob", False),
        ("public", "alice", True),
    ],
)
def test_message_visibility_and_room_access(channel_client, visibility, actor, allowed):
    from app.features.channels.service import can_access_channel

    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace, visibility=visibility)
    act_as(app, ids[actor])
    endpoint = path(workspace, channel["id"])
    assert can_access_channel(ids[actor], uuid.UUID(channel["id"])) is allowed
    assert client.get(endpoint).status_code == (200 if allowed else 404)
    response = client.post(
        endpoint,
        json={"content": "Hi", "client_request_id": str(uuid.uuid4())},
        headers=ORIGIN,
    )
    assert response.status_code == (201 if allowed else 404)


@requires_database
def test_history_pagination_archive_and_origin(channel_client):
    from app.features.channels.service import can_access_channel

    client, _, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    endpoint = path(workspace, channel["id"])
    messages = []
    for content in ["first", "second", "third"]:
        body = {"content": content, "client_request_id": str(uuid.uuid4())}
        assert client.post(endpoint, json=body).status_code == 403
        messages.append(client.post(endpoint, json=body, headers=ORIGIN).json())
    latest = client.get(endpoint, params={"limit": 2}).json()
    assert latest == {"items": messages[1:], "next_before": messages[1]["id"]}
    older = client.get(
        endpoint, params={"limit": 2, "before": latest["next_before"]}
    ).json()
    assert older == {"items": messages[:1], "next_before": None}
    assert client.get(endpoint, params={"before": str(uuid.uuid4())}).status_code == 404
    client.post(endpoint.removesuffix("/messages") + "/archive", headers=ORIGIN)
    assert not can_access_channel(ids["alice"], uuid.UUID(channel["id"]))
    assert client.get(endpoint).status_code == 404
    assert client.post(endpoint, json=body, headers=ORIGIN).status_code == 404


@requires_database
def test_publish_failure_keeps_committed_message(channel_client):
    client, app, _, workspace = channel_client
    channel = make_channel(client, workspace)
    app.state.realtime.broadcast = AsyncMock(side_effect=RuntimeError("offline"))
    endpoint = path(workspace, channel["id"])
    response = client.post(
        endpoint,
        json={"content": "Saved", "client_request_id": str(uuid.uuid4())},
        headers=ORIGIN,
    )
    assert response.status_code == 201
    assert client.get(endpoint).json()["items"] == [response.json()]


@requires_database
def test_live_delivery_and_revoked_private_membership(channel_client, monkeypatch):
    from app.features.auth.session import create_session_token

    client, _, ids, workspace = channel_client
    monkeypatch.setenv("SESSION_SECRET", "messages-test-secret-at-least-32-bytes")
    channel = make_channel(client, workspace, visibility="private")
    endpoint = path(workspace, channel["id"])
    with get_engine().begin() as connection:
        connection.execute(
            text(
                "INSERT INTO channel_members (channel_id, workspace_id, user_id) "
                "VALUES (:c, :w, :u)"
            ),
            {"c": uuid.UUID(channel["id"]), "w": workspace, "u": ids["carol"]},
        )
    client.cookies.set("session", create_session_token(ids["carol"], 1))
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        assert socket.receive_json()["type"] == "connection.ready"
        socket.send_json(
            {"type": "channel.join", "payload": {"channel_id": channel["id"]}}
        )
        assert socket.receive_json()["type"] == "channel.joined"
        sent = client.post(
            endpoint,
            json={"content": "For members", "client_request_id": str(uuid.uuid4())},
            headers=ORIGIN,
        )
        assert sent.status_code == 201
        assert socket.receive_json() == {
            "type": "message.created",
            "payload": sent.json(),
        }
        with get_engine().begin() as connection:
            connection.execute(
                text("DELETE FROM channel_members WHERE user_id=:u"),
                {"u": ids["carol"]},
            )
        assert (
            client.post(
                endpoint,
                json={
                    "content": "After removal",
                    "client_request_id": str(uuid.uuid4()),
                },
                headers=ORIGIN,
            ).status_code
            == 201
        )
        assert socket.receive_json()["type"] == "channel.left"
        socket.send_json({"type": "ping", "payload": {}})
        assert socket.receive_json()["type"] == "pong"


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
def test_member_removal_api_revokes_message_and_room_access(
    channel_client, monkeypatch, visibility
):
    from app.features.auth.session import create_session_token

    client, app, ids, workspace = channel_client
    monkeypatch.setenv("SESSION_SECRET", "messages-test-secret-at-least-32-bytes")
    channel = make_channel(client, workspace, visibility=visibility)
    channel_path = f"/workspaces/{workspace}/channels/{channel['id']}"
    assert (
        client.post(
            channel_path + "/members",
            json={"user_id": str(ids["carol"])},
            headers=ORIGIN,
        ).status_code
        == 201
    )
    client.cookies.set("session", create_session_token(ids["carol"], 1))
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        assert socket.receive_json()["type"] == "connection.ready"
        socket.send_json(
            {"type": "channel.join", "payload": {"channel_id": channel["id"]}}
        )
        assert socket.receive_json()["type"] == "channel.joined"
        assert (
            client.delete(
                channel_path + f"/members/{ids['carol']}", headers=ORIGIN
            ).status_code
            == 204
        )
        assert socket.receive_json()["type"] == "channel.left"
        assert socket.receive_json() == {
            "type": "channel.list_changed",
            "payload": {"workspace_id": str(workspace)},
        }
        assert (
            client.post(
                path(workspace, channel["id"]),
                json={
                    "content": "After removal",
                    "client_request_id": str(uuid.uuid4()),
                },
                headers=ORIGIN,
            ).status_code
            == 201
        )
        socket.send_json({"type": "ping", "payload": {}})
        assert socket.receive_json()["type"] == "pong"
    act_as(app, ids["carol"])
    assert client.get(path(workspace, channel["id"])).status_code == 404
    assert (
        client.post(
            path(workspace, channel["id"]),
            json={"content": "No access", "client_request_id": str(uuid.uuid4())},
            headers=ORIGIN,
        ).status_code
        == 404
    )


@requires_database
def test_concurrent_retry_creates_one_message(channel_client):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from sqlalchemy.orm import Session

    from app.features.messages.schemas import SendMessageRequest
    from app.features.messages.service import send_message

    client, _, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    body = SendMessageRequest(content="Only once", client_request_id=uuid.uuid4())
    barrier = Barrier(2)

    def send():
        with Session(get_engine()) as session:
            barrier.wait(timeout=5)
            return send_message(
                session, workspace, uuid.UUID(channel["id"]), ids["alice"], body
            )

    with ThreadPoolExecutor(max_workers=2) as executor:
        first, second = list(executor.map(lambda _: send(), range(2)))
    assert first[0] == second[0]
    assert sorted([first[1], second[1]]) == [False, True]


@requires_database
def test_additive_migration_preserves_old_channel_writes(channel_client):
    from alembic import command
    from alembic.config import Config
    from test_channels import BACKEND_DIR

    client, _, ids, workspace = channel_client
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    channel = make_channel(client, workspace)
    command.downgrade(config, "0008")
    old_channel_id = uuid.uuid4()
    with get_engine().begin() as connection:
        connection.execute(
            text(
                "INSERT INTO channels (id, workspace_id, name, visibility, created_by) "
                "VALUES (:c, :w, 'Before upgrade', 'public', :u)"
            ),
            {"c": old_channel_id, "w": workspace, "u": ids["alice"]},
        )
    command.upgrade(config, "head")
    assert (
        client.patch(
            f"/workspaces/{workspace}/channels/{old_channel_id}",
            json={"name": "Old API still works"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    assert client.get(path(workspace, channel["id"])).json()["items"] == []


@requires_database
def test_public_join_and_leave_control_message_and_socket_access(
    channel_client, monkeypatch
):
    from app.features.auth.session import create_session_token
    from app.features.channels.service import can_access_channel

    client, app, ids, workspace = channel_client
    monkeypatch.setenv("SESSION_SECRET", "messages-test-secret-at-least-32-bytes")
    channel = make_channel(client, workspace)
    endpoint = path(workspace, channel["id"])
    base = endpoint.removesuffix("/messages")
    act_as(app, ids["carol"])
    client.cookies.set("session", create_session_token(ids["carol"], 1))
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        assert socket.receive_json()["type"] == "connection.ready"
        join = {"type": "channel.join", "payload": {"channel_id": channel["id"]}}
        socket.send_json(join)
        assert socket.receive_json()["payload"]["code"] == "channel_unavailable"
        assert client.get(base).status_code == 200
        assert client.get(endpoint).status_code == 404
        assert client.post(base + "/join", headers=ORIGIN).status_code == 201
        assert socket.receive_json() == {
            "type": "channel.list_changed",
            "payload": {"workspace_id": str(workspace)},
        }
        socket.send_json(join)
        assert socket.receive_json()["type"] == "channel.joined"
        body = {"content": "Joined", "client_request_id": str(uuid.uuid4())}
        assert client.post(endpoint, json=body, headers=ORIGIN).status_code == 201
        assert socket.receive_json()["type"] == "message.created"
        assert client.delete(base + "/members/me", headers=ORIGIN).status_code == 204
        assert socket.receive_json()["type"] == "channel.left"
        assert socket.receive_json() == {
            "type": "channel.list_changed",
            "payload": {"workspace_id": str(workspace)},
        }
        assert client.get(base).status_code == 200
        assert client.get(endpoint).status_code == 404
        assert client.post(endpoint, json=body, headers=ORIGIN).status_code == 404
        assert not can_access_channel(ids["carol"], uuid.UUID(channel["id"]))
        act_as(app, ids["alice"])
        assert (
            client.post(
                endpoint,
                json={**body, "client_request_id": str(uuid.uuid4())},
                headers=ORIGIN,
            ).status_code
            == 201
        )
        socket.send_json({"type": "ping", "payload": {}})
        assert socket.receive_json()["type"] == "pong"
        socket.send_json(join)
        assert socket.receive_json()["payload"]["code"] == "channel_unavailable"


@requires_database
@pytest.mark.parametrize("character", ["x", "👋"])
def test_message_length_boundary_persists_and_broadcasts(
    channel_client, monkeypatch, character
):
    from app.features.auth.session import create_session_token

    client, _, ids, workspace = channel_client
    monkeypatch.setenv("SESSION_SECRET", "messages-test-secret-at-least-32-bytes")
    channel = make_channel(client, workspace)
    client.cookies.set("session", create_session_token(ids["alice"], 1))
    endpoint = path(workspace, channel["id"])
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        socket.receive_json()
        socket.send_json(
            {"type": "channel.join", "payload": {"channel_id": channel["id"]}}
        )
        assert socket.receive_json()["type"] == "channel.joined"
        content = character * 5000
        sent = client.post(
            endpoint,
            json={"content": content, "client_request_id": str(uuid.uuid4())},
            headers=ORIGIN,
        )
        assert sent.status_code == 201
        assert socket.receive_json()["payload"]["content"] == content
        assert client.get(endpoint).json()["items"][0]["content"] == content
        assert (
            client.post(
                endpoint,
                json={
                    "content": content + character,
                    "client_request_id": str(uuid.uuid4()),
                },
                headers=ORIGIN,
            ).status_code
            == 422
        )


@requires_database
def test_initial_schema_has_nullable_parent_message_link(channel_client):
    from sqlalchemy import inspect
    from sqlalchemy.exc import IntegrityError
    from sqlalchemy.orm import Session

    from app.features.messages.models import Message

    client, _, _, workspace = channel_client
    channel = make_channel(client, workspace)
    endpoint = path(workspace, channel["id"])
    parent, child = [
        client.post(
            endpoint,
            json={"content": content, "client_request_id": str(uuid.uuid4())},
            headers=ORIGIN,
        ).json()
        for content in ["Parent", "Child"]
    ]
    columns = {
        column["name"]: column
        for column in inspect(get_engine()).get_columns("messages")
    }
    assert columns["parent_message_id"]["nullable"]
    with Session(get_engine()) as session:
        message = session.get(Message, uuid.UUID(child["id"]))
        assert message.parent_message_id is None
        message.parent_message_id = uuid.UUID(parent["id"])
        session.commit()
        session.expire_all()
        assert session.get(
            Message, uuid.UUID(child["id"])
        ).parent_message_id == uuid.UUID(parent["id"])
        message.parent_message_id = uuid.uuid4()
        with pytest.raises(IntegrityError):
            session.commit()
        session.rollback()
