import uuid
from unittest.mock import AsyncMock, call

import pytest
import test_messages
from sqlalchemy import text
from test_announcements import announcement, join
from test_message_replies import send
from test_messages import ORIGIN, act_as, make_channel, path, requires_database
from test_reactions import react, summaries

from app.core.database import get_engine
from app.features.messages import service as messages_service

channel_client = test_messages.channel_client


def edit(client, base, message_id, content="Edited", headers=ORIGIN):
    return client.patch(
        f"{base}/{message_id}", json={"content": content}, headers=headers
    )


def remove(client, base, message_id, headers=ORIGIN):
    return client.delete(f"{base}/{message_id}", headers=headers)


def setup(channel_client, visibility="public"):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace, visibility=visibility)
    base = path(workspace, channel["id"])
    return client, app, ids, workspace, channel, base


@requires_database
def test_author_edits_message_and_history_shows_the_edit(channel_client):
    client, app, _, _, channel, base = setup(channel_client)
    message = send(client, base, "Original").json()
    assert message["edited_at"] is None
    assert message["deleted_at"] is None
    app.state.realtime.broadcast = AsyncMock()
    response = edit(client, base, message["id"], "Edited\ntext 👋")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    edited = response.json()
    assert edited["id"] == message["id"]
    assert edited["content"] == "Edited\ntext 👋"
    assert edited["edited_at"] is not None
    assert edited["created_at"] == message["created_at"]
    app.state.realtime.broadcast.assert_awaited_once_with(
        uuid.UUID(channel["id"]), "message.updated", edited
    )
    assert client.get(base).json()["items"] == [edited]
    again = edit(client, base, message["id"], "Edited\ntext 👋")
    assert again.json() == edited
    app.state.realtime.broadcast.assert_awaited_once()
    hits = client.get(base + "/search", params={"q": "edited"}).json()["items"]
    assert [hit["id"] for hit in hits] == [message["id"]]
    assert client.get(base + "/search", params={"q": "original"}).json()["items"] == []


@requires_database
def test_author_edits_reply_and_thread_lists_it(channel_client):
    client, _, _, _, _, base = setup(channel_client)
    parent = send(client, base).json()
    replies = f"{base}/{parent['id']}/replies"
    reply = send(client, replies, "Reply").json()
    edited = edit(client, base, reply["id"], "Better reply").json()
    assert edited["parent_message_id"] == parent["id"]
    assert client.get(replies).json()["items"] == [edited]


@requires_database
@pytest.mark.parametrize(
    "content",
    ["", " \n\t", "x" * 5001, "a\x00b", 123, None],
    ids=["empty", "blank", "long", "control", "number", "null"],
)
def test_invalid_edit_is_rejected(channel_client, content):
    client, _, _, _, _, base = setup(channel_client)
    message = send(client, base).json()
    assert edit(client, base, message["id"], content).status_code == 422
    assert (
        client.patch(
            f"{base}/{message['id']}",
            json={"content": "Hi", "extra": True},
            headers=ORIGIN,
        ).status_code
        == 422
    )


@requires_database
def test_only_the_author_can_edit_or_delete(channel_client):
    client, app, ids, workspace, channel, base = setup(channel_client)
    message = send(client, base, "Mine").json()
    join(client, workspace, channel["id"], ids["bob"])
    join(client, workspace, channel["id"], ids["carol"])
    # Neither a channel member nor a workspace admin may change someone else's text.
    for actor in ("bob", "carol"):
        act_as(app, ids[actor])
        assert edit(client, base, message["id"]).status_code == 403
        assert remove(client, base, message["id"]).status_code == 403
    act_as(app, ids["dave"])
    assert edit(client, base, message["id"]).status_code == 404
    assert remove(client, base, message["id"]).status_code == 404
    act_as(app, ids["alice"])
    assert client.get(base).json()["items"][0]["content"] == "Mine"


@requires_database
def test_edit_and_delete_require_origin_access_and_existing_message(channel_client):
    client, _, _, workspace, channel, base = setup(channel_client)
    message = send(client, base).json()
    assert edit(client, base, message["id"], headers={}).status_code == 403
    assert remove(client, base, message["id"], headers={}).status_code == 403
    foreign = {"Origin": "https://foreign.example"}
    assert edit(client, base, message["id"], headers=foreign).status_code == 403
    assert remove(client, base, message["id"], headers=foreign).status_code == 403
    assert edit(client, base, uuid.uuid4()).status_code == 404
    assert remove(client, base, uuid.uuid4()).status_code == 404
    other = path(workspace, make_channel(client, workspace, name="Other")["id"])
    assert edit(client, other, message["id"]).status_code == 404
    assert remove(client, other, message["id"]).status_code == 404
    assert (
        client.post(
            f"/workspaces/{workspace}/channels/{channel['id']}/archive",
            headers=ORIGIN,
        ).status_code
        == 200
    )
    assert edit(client, base, message["id"]).status_code == 404
    assert remove(client, base, message["id"]).status_code == 404


@requires_database
def test_former_admin_cannot_edit_announcement_but_can_delete(channel_client):
    client, app, ids, workspace = channel_client
    channel = announcement(client, workspace)
    base = path(workspace, channel["id"])
    join(client, workspace, channel["id"], ids["bob"])
    act_as(app, ids["bob"])
    message = send(client, base).json()
    with get_engine().begin() as connection:
        connection.execute(
            text("UPDATE workspace_members SET role='member' WHERE user_id=:u"),
            {"u": ids["bob"]},
        )
    assert edit(client, base, message["id"]).status_code == 403
    assert remove(client, base, message["id"]).status_code == 204


@requires_database
def test_announcement_edit_uses_the_shared_manage_rule(channel_client, monkeypatch):
    client, app, ids, workspace = channel_client
    channel = announcement(client, workspace)
    base = path(workspace, channel["id"])
    join(client, workspace, channel["id"], ids["bob"])
    act_as(app, ids["bob"])
    admin_message = send(client, base).json()
    monkeypatch.setattr(messages_service, "can_manage", lambda role: role == "owner")
    assert edit(client, base, admin_message["id"]).status_code == 403
    act_as(app, ids["alice"])
    owner_message = send(client, base).json()
    assert edit(client, base, owner_message["id"]).status_code == 200


@requires_database
def test_deleted_message_disappears_with_its_reactions(channel_client):
    client, app, _, _, channel, base = setup(channel_client)
    first, second = send(client, base, "First").json(), send(client, base).json()
    assert react(client, base, first["id"]).status_code == 200
    app.state.realtime.broadcast = AsyncMock()
    response = remove(client, base, first["id"])
    assert response.status_code == 204
    assert response.headers["cache-control"] == "no-store"
    app.state.realtime.broadcast.assert_awaited_once_with(
        uuid.UUID(channel["id"]),
        "message.deleted",
        {"id": first["id"], "parent_message_id": None},
    )
    assert [item["id"] for item in client.get(base).json()["items"]] == [second["id"]]
    assert client.get(base + "/search", params={"q": "first"}).json()["items"] == []
    assert client.get(f"{base}/{first['id']}/context").status_code == 404
    assert remove(client, base, first["id"]).status_code == 404
    assert edit(client, base, first["id"]).status_code == 404
    assert react(client, base, first["id"]).status_code == 404
    assert summaries(client, base, first["id"]).status_code == 404
    with get_engine().connect() as connection:
        row = connection.execute(
            text("SELECT content, deleted_at FROM messages WHERE id=:m"),
            {"m": first["id"]},
        ).one()
        assert row.content == ""
        assert row.deleted_at is not None
        assert connection.scalar(text("SELECT count(*) FROM message_reactions")) == 0


@requires_database
def test_deleted_parent_keeps_a_placeholder_while_replies_remain(channel_client):
    client, app, _, _, channel, base = setup(channel_client)
    parent = send(client, base, "Parent").json()
    replies = f"{base}/{parent['id']}/replies"
    reply = send(client, replies, "Reply").json()
    assert remove(client, base, parent["id"]).status_code == 204
    [placeholder] = client.get(base).json()["items"]
    assert placeholder["id"] == parent["id"]
    assert placeholder["content"] == ""
    assert placeholder["deleted_at"] is not None
    assert placeholder["reply_count"] == 1
    page = client.get(replies).json()
    assert page["parent"] == placeholder
    assert [item["id"] for item in page["items"]] == [reply["id"]]
    assert send(client, replies).status_code == 404
    assert client.get(base + "/search", params={"q": "parent"}).json()["items"] == []
    app.state.realtime.broadcast = AsyncMock()
    assert remove(client, base, reply["id"]).status_code == 204
    channel_id = uuid.UUID(channel["id"])
    gone = client.get(f"{base}/{parent['id']}/replies")
    assert gone.status_code == 200
    assert gone.json()["items"] == []
    assert gone.json()["parent"]["reply_count"] == 0
    assert app.state.realtime.broadcast.await_args_list == [
        call(
            channel_id,
            "message.deleted",
            {"id": reply["id"], "parent_message_id": parent["id"]},
        ),
        call(channel_id, "message.thread_updated", gone.json()["parent"]),
    ]
    assert client.get(base).json()["items"] == []


@requires_database
def test_deleted_reply_lowers_the_reply_count(channel_client):
    client, _, _, _, _, base = setup(channel_client)
    parent = send(client, base).json()
    replies = f"{base}/{parent['id']}/replies"
    first, second = send(client, replies).json(), send(client, replies).json()
    assert remove(client, base, first["id"]).status_code == 204
    assert client.get(base).json()["items"][0]["reply_count"] == 1
    page = client.get(replies).json()
    assert page["parent"]["reply_count"] == 1
    assert [item["id"] for item in page["items"]] == [second["id"]]
    assert (
        client.get(
            f"{base}/{parent['id']}/replies/context", params={"target": first["id"]}
        ).status_code
        == 404
    )


@requires_database
def test_retry_of_a_deleted_message_does_not_restore_it(channel_client):
    client, _, _, _, _, base = setup(channel_client)
    key = str(uuid.uuid4())
    message = send(client, base, "Once", key).json()
    assert remove(client, base, message["id"]).status_code == 204
    assert send(client, base, "Once", key).status_code == 409
    assert client.get(base).json()["items"] == []


@requires_database
def test_edit_and_delete_notification_failure_keeps_the_write(channel_client):
    client, app, _, _, _, base = setup(channel_client)
    message = send(client, base).json()
    app.state.realtime.broadcast = AsyncMock(side_effect=RuntimeError("down"))
    assert edit(client, base, message["id"], "Saved").status_code == 200
    assert client.get(base).json()["items"][0]["content"] == "Saved"
    assert remove(client, base, message["id"]).status_code == 204
    assert client.get(base).json()["items"] == []


def test_edit_and_delete_require_identity():
    from fastapi.testclient import TestClient

    from app.core.database import get_session
    from app.main import create_app

    app = create_app()
    app.dependency_overrides[get_session] = lambda: None
    base = path(uuid.uuid4(), uuid.uuid4())
    with TestClient(app) as client:
        assert edit(client, base, uuid.uuid4()).status_code == 401
        assert remove(client, base, uuid.uuid4()).status_code == 401
