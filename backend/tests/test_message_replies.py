import uuid
from unittest.mock import AsyncMock

import pytest
import test_messages
from test_messages import (  # noqa: F401
    ORIGIN,
    act_as,
    make_channel,
    path,
    requires_database,
)

channel_client = test_messages.channel_client


def send(client, endpoint, content="Text", key=None):
    return client.post(
        endpoint,
        json={"content": content, "client_request_id": key or str(uuid.uuid4())},
        headers=ORIGIN,
    )


@requires_database
def test_replies_history_retry_and_live_parent(channel_client):
    client, app, _, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    parent, other = [send(client, base).json() for _ in range(2)]
    endpoint = base + "/" + parent["id"] + "/replies"
    app.state.realtime.broadcast = AsyncMock()
    key = str(uuid.uuid4())
    reply = send(client, endpoint, "Reply", key)
    assert reply.status_code == 201
    assert reply.json()["parent_message_id"] == parent["id"]
    assert send(client, endpoint, "Reply", key).json() == reply.json()
    assert (
        send(client, base + "/" + other["id"] + "/replies", "Reply", key).status_code
        == 409
    )
    assert client.get(endpoint).json()["items"] == [reply.json()]
    assert client.get(endpoint).json()["parent"]["reply_count"] == 1
    roots = client.get(base).json()["items"]
    assert len(roots) == 2
    assert roots[0]["reply_count"] == 1
    assert app.state.realtime.broadcast.await_count == 2
    assert (
        app.state.realtime.broadcast.await_args_list[1].args[1]
        == "message.thread_updated"
    )
    assert send(client, base + "/" + reply.json()["id"] + "/replies").status_code == 404
    assert client.get(base, params={"before": reply.json()["id"]}).status_code == 404
    assert client.get(endpoint, params={"before": other["id"]}).status_code == 404


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
def test_replies_recheck_membership_origin_and_validation(channel_client, visibility):
    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace, visibility=visibility)["id"])
    endpoint = base + "/" + send(client, base).json()["id"] + "/replies"
    assert (
        client.post(
            endpoint, json={"content": "Text", "client_request_id": str(uuid.uuid4())}
        ).status_code
        == 403
    )
    assert send(client, endpoint, " ").status_code == 422
    assert send(client, endpoint, "x" * 5001).status_code == 422
    act_as(app, ids["carol"])
    assert client.get(endpoint).status_code == 404
    assert send(client, endpoint).status_code == 404


@requires_database
def test_reply_tied_pagination_foreign_parent_and_cursor(channel_client):
    from sqlalchemy import text

    from app.core.database import get_engine

    client, _, _, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    parent, other = [send(client, base).json() for _ in range(2)]
    endpoint = base + "/" + parent["id"] + "/replies"
    other_endpoint = base + "/" + other["id"] + "/replies"
    foreign_reply = send(client, other_endpoint).json()
    replies = [send(client, endpoint, str(i)).json() for i in range(4)]
    with get_engine().begin() as connection:
        connection.execute(
            text("UPDATE messages SET created_at='2026-10-20T00:00:00Z'")
        )
    expected = sorted(replies, key=lambda item: item["id"])
    latest = client.get(endpoint, params={"limit": 2}).json()
    assert [item["id"] for item in latest["items"]] == [
        item["id"] for item in expected[2:]
    ]
    older = client.get(
        endpoint, params={"limit": 2, "before": latest["next_before"]}
    ).json()
    assert [item["id"] for item in older["items"]] == [
        item["id"] for item in expected[:2]
    ]
    assert older["next_before"] is None
    assert (
        client.get(endpoint, params={"before": foreign_reply["id"]}).status_code == 404
    )
    other_channel = make_channel(client, workspace, name="Other")
    foreign_base = path(workspace, other_channel["id"])
    assert client.get(foreign_base + "/" + parent["id"] + "/replies").status_code == 404
    assert (
        send(client, foreign_base + "/" + parent["id"] + "/replies").status_code == 404
    )


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
def test_reply_revocation_after_access(channel_client, visibility):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace, visibility=visibility)
    base = path(workspace, channel["id"])
    endpoint = base + "/" + send(client, base).json()["id"] + "/replies"
    channel_path = base.removesuffix("/messages")
    assert (
        client.post(
            channel_path + "/members",
            json={"user_id": str(ids["carol"])},
            headers=ORIGIN,
        ).status_code
        == 201
    )
    act_as(app, ids["carol"])
    assert client.get(endpoint).status_code == 200
    assert send(client, endpoint).status_code == 201
    act_as(app, ids["alice"])
    assert (
        client.delete(
            channel_path + "/members/" + str(ids["carol"]), headers=ORIGIN
        ).status_code
        == 204
    )
    act_as(app, ids["carol"])
    assert client.get(endpoint).status_code == 404
    assert send(client, endpoint).status_code == 404
