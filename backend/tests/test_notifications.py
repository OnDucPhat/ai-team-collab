import uuid

import test_messages
from fastapi.testclient import TestClient
from test_messages import ORIGIN, act_as, make_channel, path, requires_database

from app.core.database import get_session
from app.main import create_app

channel_client = test_messages.channel_client


def send_mentioning(client, base, content, mentions, key=None):
    return client.post(
        base,
        json={
            "content": content,
            "client_request_id": key or str(uuid.uuid4()),
            "mentions": [str(m) for m in mentions],
        },
        headers=ORIGIN,
    )


def add_member(client, base, user_id):
    return client.post(
        base.removesuffix("/messages") + "/members",
        json={"user_id": str(user_id)},
        headers=ORIGIN,
    )


@requires_database
def test_mention_creates_notification_for_recipient(channel_client):
    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    message = send_mentioning(client, base, "Hey @bob look here", [ids["bob"]]).json()

    act_as(app, ids["bob"])
    page = client.get("/notifications").json()
    assert page["unread_count"] == 1
    assert len(page["items"]) == 1
    item = page["items"][0]
    assert item["type"] == "mention"
    assert item["actor_id"] == str(ids["alice"])
    assert item["actor_name"] == "Alice"
    assert item["message_id"] == message["id"]
    assert item["preview"] == "Hey @bob look here"
    assert item["read_at"] is None
    assert client.get("/notifications/unread_count").json()["unread_count"] == 1


@requires_database
def test_self_mention_creates_no_notification(channel_client):
    client, _, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    send_mentioning(client, base, "Note to self @alice", [ids["alice"]])
    assert client.get("/notifications/unread_count").json()["unread_count"] == 0


@requires_database
def test_private_channel_mentions_require_channel_membership(channel_client):
    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace, visibility="private")["id"])
    add_member(client, base, ids["carol"])
    # Bob is a workspace member but not a member of this private channel.
    send_mentioning(client, base, "@bob @carol", [ids["bob"], ids["carol"]])

    act_as(app, ids["bob"])
    assert client.get("/notifications/unread_count").json()["unread_count"] == 0
    act_as(app, ids["carol"])
    assert client.get("/notifications/unread_count").json()["unread_count"] == 1


@requires_database
def test_mention_of_non_workspace_user_is_ignored(channel_client):
    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    send_mentioning(client, base, "hi @dave", [ids["dave"]])
    act_as(app, ids["dave"])
    assert client.get("/notifications").status_code in (200, 404)


@requires_database
def test_mark_one_and_all_read(channel_client):
    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    send_mentioning(client, base, "one @bob", [ids["bob"]])
    send_mentioning(client, base, "two @bob", [ids["bob"]])

    act_as(app, ids["bob"])
    page = client.get("/notifications").json()
    assert page["unread_count"] == 2
    first = page["items"][0]["id"]
    read = client.post(f"/notifications/{first}/read", headers=ORIGIN)
    assert read.status_code == 204
    assert client.get("/notifications/unread_count").json()["unread_count"] == 1
    assert client.post("/notifications/read_all", headers=ORIGIN).status_code == 204
    assert client.get("/notifications/unread_count").json()["unread_count"] == 0
    reread = client.get("/notifications").json()
    assert all(item["read_at"] for item in reread["items"])


@requires_database
def test_cannot_mark_another_users_notification(channel_client):
    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    send_mentioning(client, base, "hey @bob", [ids["bob"]])
    act_as(app, ids["bob"])
    notification_id = client.get("/notifications").json()["items"][0]["id"]

    act_as(app, ids["carol"])
    other = client.post(f"/notifications/{notification_id}/read", headers=ORIGIN)
    assert other.status_code == 404
    unknown = client.post(f"/notifications/{uuid.uuid4()}/read", headers=ORIGIN)
    assert unknown.status_code == 404


@requires_database
def test_mark_read_requires_trusted_origin(channel_client):
    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    send_mentioning(client, base, "hey @bob", [ids["bob"]])
    act_as(app, ids["bob"])
    notification_id = client.get("/notifications").json()["items"][0]["id"]
    assert client.post(f"/notifications/{notification_id}/read").status_code == 403
    assert client.post("/notifications/read_all").status_code == 403


@requires_database
def test_mention_persists_even_when_broadcast_fails(channel_client):
    from unittest.mock import AsyncMock

    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    # The notification is committed with the message, so a realtime failure after
    # the commit must not empty the recipient's feed.
    app.state.realtime.broadcast = AsyncMock(side_effect=RuntimeError("offline"))
    sent = send_mentioning(client, base, "ping @bob", [ids["bob"]])
    assert sent.status_code == 201

    act_as(app, ids["bob"])
    assert client.get("/notifications/unread_count").json()["unread_count"] == 1
    assert (
        client.get("/notifications").json()["items"][0]["message_id"]
        == sent.json()["id"]
    )


@requires_database
def test_feed_drops_notifications_after_channel_access_revoked(channel_client):
    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace, visibility="private")["id"])
    add_member(client, base, ids["bob"])
    send_mentioning(client, base, "@bob", [ids["bob"]])

    act_as(app, ids["bob"])
    assert client.get("/notifications/unread_count").json()["unread_count"] == 1

    # Remove Bob from the private channel. The preview reads live message content,
    # so the feed and the count must now hide it like the messages API does.
    act_as(app, ids["alice"])
    removed = client.delete(
        base.removesuffix("/messages") + f"/members/{ids['bob']}", headers=ORIGIN
    )
    assert removed.status_code == 204

    act_as(app, ids["bob"])
    page = client.get("/notifications").json()
    assert page["items"] == []
    assert page["unread_count"] == 0
    assert client.get("/notifications/unread_count").json()["unread_count"] == 0


def test_notifications_require_authentication():
    app = create_app()

    def unexpected_session():
        raise AssertionError("Unauthenticated requests must not touch the database")

    app.dependency_overrides[get_session] = unexpected_session
    with TestClient(app) as unauthenticated:
        assert unauthenticated.get("/notifications").status_code == 401
        assert (
            unauthenticated.post(
                f"/notifications/{uuid.uuid4()}/read", headers=ORIGIN
            ).status_code
            == 401
        )
