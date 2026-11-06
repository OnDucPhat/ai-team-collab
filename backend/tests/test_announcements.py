import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import AsyncMock

import pytest
import test_messages
from fastapi.testclient import TestClient
from sqlalchemy import event, text
from test_message_replies import send
from test_messages import ORIGIN, act_as, make_channel, path, requires_database

from app.core.database import get_engine

channel_client = test_messages.channel_client


def announcement(client, workspace, visibility="public"):
    response = client.post(
        f"/workspaces/{workspace}/channels",
        json={"name": "News", "visibility": visibility, "type": "announcement"},
        headers=ORIGIN,
    )
    assert response.status_code == 201
    return response.json()


def join(client, workspace, channel, user):
    response = client.post(
        f"/workspaces/{workspace}/channels/{channel}/members",
        json={"user_id": str(user)},
        headers=ORIGIN,
    )
    assert response.status_code == 201


@requires_database
@pytest.mark.parametrize(
    "actor,status", [("alice", 201), ("bob", 201), ("carol", 403), ("dave", 404)]
)
@pytest.mark.parametrize("visibility", ["public", "private"])
def test_announcement_creation_uses_workspace_authority(
    channel_client, actor, status, visibility
):
    client, app, ids, workspace = channel_client
    act_as(app, ids[actor])
    app.state.realtime.broadcast_channel_list = AsyncMock()
    response = client.post(
        f"/workspaces/{workspace}/channels",
        json={"name": "News", "visibility": visibility, "type": "announcement"},
        headers=ORIGIN,
    )
    assert response.status_code == status
    assert response.headers["cache-control"] == "no-store"
    with get_engine().connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM channels")) == (
            1 if status == 201 else 0
        )
        assert connection.scalar(text("SELECT count(*) FROM channel_members")) == (
            1 if status == 201 else 0
        )
    if status == 201:
        channel = response.json()
        assert channel["type"] == "announcement"
        assert channel["visibility"] == visibility
        assert channel["created_by"] == str(ids[actor])
        assert channel["can_post"] is True
        assert channel["is_member"] is True
        app.state.realtime.broadcast_channel_list.assert_awaited_once()
    else:
        app.state.realtime.broadcast_channel_list.assert_not_awaited()


@requires_database
def test_default_type_and_membership_capability(channel_client):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace)
    assert channel["type"] == "text"
    assert channel["can_post"] is True
    base = f"/workspaces/{workspace}/channels"
    act_as(app, ids["carol"])
    assert client.get(base).json()[0]["can_post"] is False
    assert client.get(base + "/discover").json()[0]["can_post"] is False
    assert (
        client.post(base + f"/{channel['id']}/join", headers=ORIGIN).status_code == 201
    )
    assert client.get(base + f"/{channel['id']}").json()["can_post"] is True
    assert client.get(base + "/discover").json()[0]["can_post"] is True


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
@pytest.mark.parametrize("actor,status", [("alice", 201), ("bob", 201), ("carol", 403)])
def test_announcement_root_reply_permissions_and_no_side_effects(
    channel_client, visibility, actor, status
):
    client, app, ids, workspace = channel_client
    channel = announcement(client, workspace, visibility)
    join(client, workspace, channel["id"], ids["bob"])
    join(client, workspace, channel["id"], ids["carol"])
    endpoint = path(workspace, channel["id"])
    root = send(client, endpoint, "Announcement").json()
    act_as(app, ids[actor])
    app.state.realtime.broadcast = AsyncMock()
    assert client.get(endpoint).status_code == 200
    metadata = client.get(endpoint.removesuffix("/messages")).json()
    assert metadata["type"] == "announcement"
    assert metadata["can_post"] is (status == 201)
    for target in [endpoint, endpoint + f"/{root['id']}/replies"]:
        response = send(client, target, "Attempt")
        assert response.status_code == status
        assert response.headers["cache-control"] == "no-store"
        assert client.get(target).status_code == 200
    with get_engine().connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM messages")) == (
            3 if status == 201 else 1
        )
    assert app.state.realtime.broadcast.await_count == (3 if status == 201 else 0)


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
def test_api_created_announcement_keeps_member_reactions_independent_of_posting(
    channel_client, visibility
):
    client, app, ids, workspace = channel_client
    channel = announcement(client, workspace, visibility)
    join(client, workspace, channel["id"], ids["carol"])
    endpoint = path(workspace, channel["id"])
    root = send(client, endpoint, "Announcement").json()
    reply = send(client, endpoint + f"/{root['id']}/replies", "Reply").json()
    act_as(app, ids["carol"])
    metadata = client.get(endpoint.removesuffix("/messages")).json()
    assert metadata["is_member"] is True
    assert metadata["can_post"] is False
    app.state.realtime.broadcast = AsyncMock()
    for message in (root, reply):
        reaction = f"{endpoint}/{message['id']}/reactions"
        expected = {
            "message_id": message["id"],
            "reactions": [{"emoji": "👍", "count": 1, "reacted_by_me": True}],
        }
        for _ in range(2):
            response = client.put(
                reaction, json={"emoji": "👍", "active": True}, headers=ORIGIN
            )
            assert response.status_code == 200
            assert response.json() == expected
        assert client.get(
            endpoint + "/reactions", params={"message_ids": message["id"]}
        ).json() == {"items": [expected]}
        app.state.realtime.broadcast.assert_awaited_with(
            uuid.UUID(channel["id"]),
            "message.reactions_updated",
            {"message_id": message["id"]},
        )
        assert client.put(
            reaction, json={"emoji": "👍", "active": False}, headers=ORIGIN
        ).json() == {"message_id": message["id"], "reactions": []}
    assert app.state.realtime.broadcast.await_count == 4
    assert send(client, endpoint).status_code == 403
    assert send(client, endpoint + f"/{root['id']}/replies").status_code == 403
    with get_engine().connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM messages")) == 2
        assert connection.scalar(text("SELECT count(*) FROM message_reactions")) == 0


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
@pytest.mark.parametrize("actor", ["bob", "carol", "dave"])
def test_announcement_never_bypasses_channel_access(channel_client, visibility, actor):
    client, app, ids, workspace = channel_client
    channel = announcement(client, workspace, visibility)
    endpoint = path(workspace, channel["id"])
    root = send(client, endpoint).json()
    act_as(app, ids[actor])
    assert send(client, endpoint).status_code == 404
    assert send(client, endpoint + f"/{root['id']}/replies").status_code == 404
    if visibility == "public" and actor != "dave":
        assert (
            client.get(endpoint.removesuffix("/messages")).json()["can_post"] is False
        )


@requires_database
def test_demoted_creator_cannot_retry_committed_message_or_reply(channel_client):
    client, app, ids, workspace = channel_client
    channel = announcement(client, workspace)
    endpoint = path(workspace, channel["id"])
    key = str(uuid.uuid4())
    root = send(client, endpoint, "Before demotion", key).json()
    replies = endpoint + f"/{root['id']}/replies"
    reply_key = str(uuid.uuid4())
    assert send(client, replies, "Before demotion", reply_key).status_code == 201
    with get_engine().begin() as connection:
        connection.execute(
            text("UPDATE workspace_members SET role='member' WHERE user_id=:u"),
            {"u": ids["alice"]},
        )
    app.state.realtime.broadcast = AsyncMock()
    assert send(client, endpoint, "Before demotion", key).status_code == 403
    assert send(client, replies, "Before demotion", reply_key).status_code == 403
    assert client.get(endpoint).status_code == 200
    assert client.get(endpoint.removesuffix("/messages")).json()["can_post"] is False
    app.state.realtime.broadcast.assert_not_awaited()


@requires_database
def test_archive_and_type_are_not_permission_bypasses(channel_client):
    client, _, _, workspace = channel_client
    channel = announcement(client, workspace)
    base = path(workspace, channel["id"]).removesuffix("/messages")
    assert (
        client.patch(
            base, json={"name": "News", "type": "text"}, headers=ORIGIN
        ).status_code
        == 422
    )
    archived = client.post(base + "/archive", headers=ORIGIN)
    assert archived.json()["can_post"] is False
    assert send(client, base + "/messages").status_code == 404


@requires_database
def test_role_change_invalidates_only_after_commit_and_notification_failure_is_safe(
    channel_client,
):
    client, app, ids, workspace = channel_client
    app.state.realtime.invalidate_channel_permissions = AsyncMock()
    response = client.patch(
        f"/workspaces/{workspace}/members/{ids['bob']}",
        json={"role": "member"},
        headers=ORIGIN,
    )
    assert response.status_code == 200
    app.state.realtime.invalidate_channel_permissions.assert_awaited_once_with(
        workspace, ids["bob"]
    )
    app.state.realtime.invalidate_channel_permissions.side_effect = RuntimeError(
        "offline"
    )
    assert (
        client.patch(
            f"/workspaces/{workspace}/members/{ids['bob']}",
            json={"role": "admin"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    act_as(app, ids["carol"])
    app.state.realtime.invalidate_channel_permissions.reset_mock()
    assert (
        client.patch(
            f"/workspaces/{workspace}/members/{ids['bob']}",
            json={"role": "member"},
            headers=ORIGIN,
        ).status_code
        == 403
    )
    app.state.realtime.invalidate_channel_permissions.assert_not_awaited()


@requires_database
@pytest.mark.parametrize("reply", [False, True])
@pytest.mark.parametrize(
    "change,status",
    [("demote", 403), ("remove", 404), ("archive", 404), ("leave", 404)],
)
def test_queued_announcement_send_rechecks_authority(
    channel_client, reply, change, status
):
    client, app, ids, workspace = channel_client
    channel = announcement(client, workspace)
    join(client, workspace, channel["id"], ids["bob"])
    endpoint = path(workspace, channel["id"])
    parent = send(client, endpoint).json()
    if reply:
        endpoint += f"/{parent['id']}/replies"
    act_as(app, ids["bob"])
    app.state.realtime.broadcast = AsyncMock()
    attempted = Event()
    engine = get_engine()
    with engine.connect() as blocker:
        transaction = blocker.begin()
        blocker.execute(
            text("SELECT id FROM workspaces WHERE id=:w FOR UPDATE"), {"w": workspace}
        )

        def signal_attempt(conn, cursor, statement, parameters, context, executemany):
            if "FROM workspaces" in statement and "FOR UPDATE" in statement:
                attempted.set()

        def post():
            with TestClient(app) as concurrent:
                return send(concurrent, endpoint)

        event.listen(engine, "before_cursor_execute", signal_attempt)
        try:
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(post)
                try:
                    assert attempted.wait(5)
                    sql = {
                        "demote": (
                            "UPDATE workspace_members SET role='member' "
                            "WHERE workspace_id=:w AND user_id=:u"
                        ),
                        "remove": (
                            "DELETE FROM workspace_members "
                            "WHERE workspace_id=:w AND user_id=:u"
                        ),
                        "leave": (
                            "DELETE FROM channel_members "
                            "WHERE workspace_id=:w AND user_id=:u"
                        ),
                        "archive": "UPDATE channels SET archived_at=now() WHERE id=:c",
                    }[change]
                    blocker.execute(
                        text(sql), {"w": workspace, "u": ids["bob"], "c": channel["id"]}
                    )
                finally:
                    transaction.commit()
                assert pending.result(timeout=10).status_code == status
        finally:
            event.remove(engine, "before_cursor_execute", signal_attempt)
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM messages")) == 1
    app.state.realtime.broadcast.assert_not_awaited()
