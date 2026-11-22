import uuid
from unittest.mock import AsyncMock

import pytest
import test_channels
from sqlalchemy import text
from test_channels import ORIGIN, act_as, make_channel, requires_database
from test_messages import path

from app.core.database import get_engine

channel_client = test_channels.channel_client


def join(client, workspace, channel, user):
    base = f"/workspaces/{workspace}/channels/{channel}"
    assert (
        client.post(
            base + "/members", json={"user_id": str(user)}, headers=ORIGIN
        ).status_code
        == 201
    )


def mention_body(user, content="Hi @Carol", start=3, end=9):
    return {
        "content": content,
        "client_request_id": str(uuid.uuid4()),
        "mentions": [{"user_id": str(user), "start": start, "end": end}],
    }


@requires_database
def test_mentions_persist_notify_once_and_read_only_for_recipient(channel_client):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    join(client, workspace, channel["id"], ids["carol"])
    endpoint = path(workspace, channel["id"])
    inbox = f"/workspaces/{workspace}/notifications"
    app.state.realtime.notify_mentions = AsyncMock()
    body = mention_body(ids["carol"])
    sent = client.post(endpoint, json=body, headers=ORIGIN)
    assert sent.status_code == 201
    assert sent.json()["mentions"] == body["mentions"]
    assert client.post(endpoint, json=body, headers=ORIGIN).json() == sent.json()
    assert client.get(endpoint).json()["items"][0]["mentions"] == body["mentions"]
    app.state.realtime.notify_mentions.assert_awaited_once()
    assert client.get(inbox).json()["items"] == []
    act_as(app, ids["carol"])
    page = client.get(inbox).json()
    assert page["unread_count"] == 1
    item = page["items"][0]
    assert item["message_id"] == sent.json()["id"]
    assert item["content"] == body["content"]
    assert item["channel_name"] == channel["name"]
    assert item["read_at"] is None
    read = inbox + f"/{item['id']}/read"
    assert client.put(read).status_code == 403
    first = client.put(read, headers=ORIGIN)
    assert first.status_code == 200
    assert client.put(read, headers=ORIGIN).json() == first.json()
    assert client.get(inbox).json()["unread_count"] == 0
    act_as(app, ids["alice"])
    assert client.put(read, headers=ORIGIN).status_code == 404
    changed = {**body, "mentions": []}
    assert client.post(endpoint, json=changed, headers=ORIGIN).status_code == 409
    with get_engine().connect() as connection:
        assert (
            connection.scalar(text("SELECT count(*) FROM mention_notifications")) == 1
        )
        assert connection.scalar(
            text(
                "SELECT relrowsecurity FROM pg_class "
                "WHERE relname='mention_notifications'"
            )
        )


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
def test_mentions_require_current_channel_members_and_atomic_validation(
    channel_client, visibility
):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace, visibility=visibility)
    endpoint = path(workspace, channel["id"])
    candidates = endpoint + "/mention-members"
    assert client.get(candidates).json() == [
        {"id": str(ids["alice"]), "display_name": "Alice"}
    ]
    for user in [ids["carol"], ids["dave"], uuid.uuid4()]:
        assert (
            client.post(endpoint, json=mention_body(user), headers=ORIGIN).status_code
            == 422
        )
    assert client.get(endpoint).json()["items"] == []
    join(client, workspace, channel["id"], ids["carol"])
    assert client.get(candidates, params={"q": "car"}).json() == [
        {"id": str(ids["carol"]), "display_name": "Carol"}
    ]
    assert (
        client.post(
            endpoint, json=mention_body(ids["carol"]), headers=ORIGIN
        ).status_code
        == 201
    )
    act_as(app, ids["carol"])
    inbox = f"/workspaces/{workspace}/notifications"
    item = client.get(inbox).json()["items"][0]
    act_as(app, ids["alice"])
    client.delete(
        endpoint.removesuffix("/messages") + f"/members/{ids['carol']}", headers=ORIGIN
    )
    act_as(app, ids["carol"])
    assert client.get(candidates).status_code == 404
    assert client.get(inbox).json() == {
        "items": [],
        "next_before": None,
        "unread_count": 0,
    }
    assert client.put(inbox + f"/{item['id']}/read", headers=ORIGIN).status_code == 404


@requires_database
def test_replies_deduplicate_mentions_skip_self_and_survive_delivery_failure(
    channel_client,
):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    join(client, workspace, channel["id"], ids["carol"])
    endpoint = path(workspace, channel["id"])
    root = client.post(
        endpoint,
        json={"content": "Root", "client_request_id": str(uuid.uuid4())},
        headers=ORIGIN,
    ).json()
    app.state.realtime.notify_mentions = AsyncMock(side_effect=RuntimeError("offline"))
    body = mention_body(ids["carol"], "@Carol @Carol @Alice", 0, 6)
    body["mentions"] += [
        {"user_id": str(ids["carol"]), "start": 7, "end": 13},
        {"user_id": str(ids["alice"]), "start": 14, "end": 20},
    ]
    sent = client.post(endpoint + f"/{root['id']}/replies", json=body, headers=ORIGIN)
    assert sent.status_code == 201
    inbox = f"/workspaces/{workspace}/notifications"
    assert client.get(inbox).json()["unread_count"] == 0
    act_as(app, ids["carol"])
    page = client.get(inbox).json()
    assert len(page["items"]) == page["unread_count"] == 1
    assert page["items"][0]["parent_message_id"] == root["id"]


@requires_database
@pytest.mark.parametrize("start,end", [(3, 8), (0, 6), (-1, 9), (3, 99), (True, 9)])
def test_invalid_mention_offsets_or_labels_never_send(channel_client, start, end):
    client, _, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    join(client, workspace, channel["id"], ids["carol"])
    endpoint = path(workspace, channel["id"])
    assert (
        client.post(
            endpoint,
            json=mention_body(ids["carol"], start=start, end=end),
            headers=ORIGIN,
        ).status_code
        == 422
    )
    assert client.get(endpoint).json()["items"] == []


@requires_database
def test_notification_pagination_archive_and_unicode_offsets(channel_client):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    join(client, workspace, channel["id"], ids["carol"])
    endpoint = path(workspace, channel["id"])
    for _ in range(3):
        assert (
            client.post(
                endpoint,
                json=mention_body(ids["carol"], "👋 @Carol", 2, 8),
                headers=ORIGIN,
            ).status_code
            == 201
        )
    act_as(app, ids["carol"])
    inbox = f"/workspaces/{workspace}/notifications"
    first = client.get(inbox, params={"limit": 2}).json()
    assert len(first["items"]) == 2
    assert first["unread_count"] == 3
    second = client.get(inbox, params={"before": first["next_before"]}).json()
    assert len(second["items"]) == 1
    assert second["next_before"] is None
    assert second["items"][0]["id"] not in [i["id"] for i in first["items"]]
    act_as(app, ids["alice"])
    assert (
        client.post(
            endpoint.removesuffix("/messages") + "/archive", headers=ORIGIN
        ).status_code
        == 200
    )
    act_as(app, ids["carol"])
    assert client.get(inbox).json()["unread_count"] == 0


@requires_database
def test_live_mentions_are_targeted_without_a_room_and_recheck_revocation(
    channel_client, monkeypatch
):
    from app.features.auth.session import create_session_token

    client, _, ids, workspace = channel_client
    monkeypatch.setenv("SESSION_SECRET", "mention-test-secret-with-at-least-32-bytes")
    channel = make_channel(client, workspace, visibility="private")
    join(client, workspace, channel["id"], ids["carol"])
    client.cookies.set("session", create_session_token(ids["alice"], 1))
    with client.websocket_connect("/ws", headers=ORIGIN) as sender:
        assert sender.receive_json()["type"] == "connection.ready"
        client.cookies.set("session", create_session_token(ids["carol"], 1))
        with client.websocket_connect("/ws", headers=ORIGIN) as recipient:
            assert recipient.receive_json()["type"] == "connection.ready"
            assert (
                client.post(
                    path(workspace, channel["id"]),
                    json=mention_body(ids["carol"]),
                    headers=ORIGIN,
                ).status_code
                == 201
            )
            assert recipient.receive_json() == {
                "type": "notification.changed",
                "payload": {"workspace_id": str(workspace)},
            }
            sender.send_json({"type": "ping", "payload": {}})
            assert sender.receive_json()["type"] == "pong"
            with get_engine().begin() as connection:
                connection.execute(
                    text("DELETE FROM channel_members WHERE user_id=:u"),
                    {"u": ids["carol"]},
                )
            client.portal.call(
                client.app.state.realtime.notify_mentions,
                workspace,
                uuid.UUID(channel["id"]),
                {ids["carol"]},
            )
            recipient.send_json({"type": "ping", "payload": {}})
            assert recipient.receive_json()["type"] == "pong"


@requires_database
def test_concurrent_mention_retries_make_one_notification(channel_client):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from sqlalchemy.orm import Session

    from app.features.messages.schemas import SendMessageRequest
    from app.features.messages.service import send_message

    client, _, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    join(client, workspace, channel["id"], ids["carol"])
    body = SendMessageRequest(**mention_body(ids["carol"]))
    barrier = Barrier(2)

    def send():
        with Session(get_engine()) as session:
            barrier.wait(timeout=5)
            return send_message(
                session, workspace, uuid.UUID(channel["id"]), ids["alice"], body
            )

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(lambda _: send(), range(2)))
    assert sorted(result[1] for result in results) == [False, True]
    with get_engine().connect() as connection:
        assert (
            connection.scalar(text("SELECT count(*) FROM mention_notifications")) == 1
        )


@requires_database
def test_mentions_expand_without_breaking_legacy_message_writes(channel_client):
    from alembic import command
    from alembic.config import Config
    from test_channels import BACKEND_DIR

    client, _, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    command.downgrade(config, "a79e0044c001")
    old_insert = text(
        "INSERT INTO messages (channel_id, author_id, client_request_id, content) "
        "VALUES (:c, :u, :r, :content)"
    )
    values = {
        "c": uuid.UUID(channel["id"]),
        "u": ids["alice"],
        "r": uuid.uuid4(),
        "content": "Before",
    }
    with get_engine().begin() as connection:
        connection.execute(old_insert, values)
    command.upgrade(config, "head")
    with get_engine().begin() as connection:
        assert connection.scalar(text("SELECT mentions FROM messages")) == []
        connection.execute(
            old_insert, {**values, "r": uuid.uuid4(), "content": "After"}
        )
        connection.execute(text("UPDATE messages SET content=content || ' old writer'"))
        assert (
            connection.scalar(
                text("SELECT count(*) FROM messages WHERE mentions='[]'::jsonb")
            )
            == 2
        )


@requires_database
def test_deleting_a_mentioned_message_clears_the_inbox(channel_client):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    join(client, workspace, channel["id"], ids["carol"])
    endpoint = path(workspace, channel["id"])
    inbox = f"/workspaces/{workspace}/notifications"
    sent = client.post(endpoint, json=mention_body(ids["carol"]), headers=ORIGIN)
    assert sent.status_code == 201
    act_as(app, ids["carol"])
    assert client.get(inbox).json()["unread_count"] == 1
    act_as(app, ids["alice"])
    assert (
        client.delete(f"{endpoint}/{sent.json()['id']}", headers=ORIGIN).status_code
        == 204
    )
    act_as(app, ids["carol"])
    assert client.get(inbox).json() == {
        "items": [],
        "next_before": None,
        "unread_count": 0,
    }
    with get_engine().connect() as connection:
        assert (
            connection.scalar(text("SELECT count(*) FROM mention_notifications")) == 0
        )
        assert connection.scalar(text("SELECT mentions FROM messages")) == []
        assert connection.scalar(text("SELECT content FROM messages")) == ""


@requires_database
def test_edit_drops_stale_mention_ranges_without_new_notifications(channel_client):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    join(client, workspace, channel["id"], ids["carol"])
    endpoint = path(workspace, channel["id"])
    inbox = f"/workspaces/{workspace}/notifications"
    body = mention_body(ids["carol"])
    sent = client.post(endpoint, json=body, headers=ORIGIN).json()
    kept = client.patch(
        f"{endpoint}/{sent['id']}", json={"content": "Hi @Carol!"}, headers=ORIGIN
    )
    assert kept.status_code == 200
    assert kept.json()["mentions"] == body["mentions"]
    stale = client.patch(
        f"{endpoint}/{sent['id']}", json={"content": "Hello Carol"}, headers=ORIGIN
    )
    assert stale.status_code == 200
    assert stale.json()["mentions"] == []
    assert stale.json()["content"] == "Hello Carol"
    act_as(app, ids["carol"])
    page = client.get(inbox).json()
    assert page["unread_count"] == 1
    assert page["items"][0]["content"] == "Hello Carol"
    assert page["items"][0]["conversation_type"] is None
    with get_engine().connect() as connection:
        assert (
            connection.scalar(text("SELECT count(*) FROM mention_notifications")) == 1
        )
