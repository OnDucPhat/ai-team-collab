import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import AsyncMock

import pytest
import test_messages
from sqlalchemy import text
from test_message_replies import send
from test_messages import ORIGIN, act_as, make_channel, path, requires_database

from app.core.database import get_engine

channel_client = test_messages.channel_client


def setup_message(channel_client, visibility="public"):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace, visibility=visibility)
    base = path(workspace, channel["id"])
    message = send(client, base).json()
    return client, app, ids, workspace, channel, base, message


def react(client, base, message, emoji="👍", active=True, **extra):
    return client.put(
        f"{base}/{message}/reactions",
        json={"emoji": emoji, "active": active, **extra},
        headers=ORIGIN,
    )


def summaries(client, base, *messages):
    return client.get(
        base + "/reactions", params=[("message_ids", m) for m in messages]
    )


@requires_database
def test_reactions_toggle_multiple_emoji_retry_and_replies(channel_client):
    client, app, _, _, _, base, message = setup_message(channel_client)
    mid = message["id"]
    reply = send(client, f"{base}/{mid}/replies").json()
    app.state.realtime.broadcast = AsyncMock()
    empty = {"message_id": mid, "reactions": []}
    assert summaries(client, base, mid).json() == {"items": [empty]}
    result = react(client, base, mid)
    assert result.status_code == 200
    assert result.headers["cache-control"] == "no-store"
    assert result.json() == {
        "message_id": mid,
        "reactions": [{"emoji": "👍", "count": 1, "reacted_by_me": True}],
    }
    assert react(client, base, mid).json() == result.json()
    app.state.realtime.broadcast.assert_awaited_once_with(
        uuid.UUID(message["channel_id"]),
        "message.reactions_updated",
        {"message_id": mid},
    )
    assert react(client, base, mid, "🎉").status_code == 200
    assert react(client, base, reply["id"], "👩🏽‍💻").status_code == 200
    assert len(summaries(client, base, mid, reply["id"]).json()["items"]) == 2
    assert react(client, base, mid, active=False).status_code == 200
    assert react(client, base, mid, "🎉", False).json() == empty
    assert react(client, base, mid, "🎉", False).json() == empty


@requires_database
@pytest.mark.parametrize("value", ["❤️", "❤", "🇻🇳", "1️⃣", "👨‍👩‍👧‍👦", "👍🏽", "🫩"])
def test_unicode_sequences_are_valid_and_canonical(channel_client, value):
    client, _, _, _, _, base, message = setup_message(channel_client)
    response = react(client, base, message["id"], value)
    assert response.status_code == 200, response.text
    assert response.json()["reactions"][0]["count"] == 1
    if value in ("❤", "❤️"):
        assert react(client, base, message["id"], "❤").json() == response.json()
        assert response.json()["reactions"][0]["emoji"] == "❤️"


@requires_database
@pytest.mark.parametrize(
    "body",
    [
        {"emoji": "text", "active": True},
        {"emoji": "👍👍", "active": True},
        {"emoji": " 👍", "active": True},
        {"emoji": "🏽", "active": True},
        {"emoji": "", "active": True},
        {"emoji": "\x00", "active": True},
        {"emoji": "👍\x00", "active": True},
        {"emoji": "👍", "active": "true"},
        {"emoji": "👍", "active": 1},
        {"emoji": "👍", "active": True, "user_id": str(uuid.uuid4())},
    ],
)
def test_reactions_reject_invalid_payload(channel_client, body):
    client, _, _, _, _, base, message = setup_message(channel_client)
    assert (
        client.put(
            f"{base}/{message['id']}/reactions", json=body, headers=ORIGIN
        ).status_code
        == 422
    )
    assert summaries(client, base, message["id"]).json()["items"][0]["reactions"] == []


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
@pytest.mark.parametrize("removal", ["channel", "workspace"])
def test_access_membership_announcement_and_former_reactors(
    channel_client, visibility, removal
):
    client, app, ids, workspace, channel, base, message = setup_message(
        channel_client, visibility
    )
    channel_path = f"/workspaces/{workspace}/channels/{channel['id']}"
    assert (
        client.post(
            channel_path + "/members",
            json={"user_id": str(ids["carol"])},
            headers=ORIGIN,
        ).status_code
        == 201
    )
    with get_engine().begin() as db:
        db.execute(
            text("UPDATE channels SET type='announcement' WHERE id=:c"),
            {"c": channel["id"]},
        )
    act_as(app, ids["carol"])
    assert send(client, base).status_code == 403
    assert send(client, base + "/" + message["id"] + "/replies").status_code == 403
    assert react(client, base, message["id"]).status_code == 200
    assert react(client, base, message["id"], active=False).json()["reactions"] == []
    assert react(client, base, message["id"]).status_code == 200
    assert summaries(client, base, message["id"]).status_code == 200
    act_as(app, ids["alice"])
    removal_path = (
        channel_path + f"/members/{ids['carol']}"
        if removal == "channel"
        else f"/workspaces/{workspace}/members/{ids['carol']}"
    )
    assert client.delete(removal_path, headers=ORIGIN).status_code == 204
    snapshot = summaries(client, base, message["id"]).json()["items"][0]
    assert snapshot["reactions"] == [
        {"emoji": "👍", "count": 1, "reacted_by_me": False}
    ]
    users = client.get(
        f"{base}/{message['id']}/reactions/users", params={"emoji": "👍"}
    )
    assert users.json()["items"] == [
        {"user_id": str(ids["carol"]), "display_name": "Carol"}
    ]
    for actor in ("carol", "bob", "dave"):
        act_as(app, ids[actor])
        assert react(client, base, message["id"]).status_code == 404
        assert summaries(client, base, message["id"]).status_code == 404
        assert (
            client.get(
                f"{base}/{message['id']}/reactions/users", params={"emoji": "👍"}
            ).status_code
            == 404
        )


@requires_database
def test_origin_foreign_messages_archive_and_bounded_queries(channel_client):
    client, _, _, workspace, channel, base, message = setup_message(channel_client)
    mid = message["id"]
    assert (
        client.put(
            f"{base}/{mid}/reactions", json={"emoji": "👍", "active": True}
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"{base}/{mid}/reactions",
            json={"emoji": "👍", "active": True},
            headers={"Origin": "https://foreign.example"},
        ).status_code
        == 403
    )
    foreign_base = path(workspace, make_channel(client, workspace, name="Other")["id"])
    foreign = send(client, foreign_base).json()["id"]
    assert react(client, base, foreign).status_code == 404
    assert summaries(client, base, mid, foreign).status_code == 404
    assert summaries(client, base).status_code == 422
    assert summaries(client, base, *([mid] * 101)).status_code == 422
    assert (
        client.get(
            f"{base}/{mid}/reactions/users", params={"emoji": "text"}
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"/workspaces/{workspace}/channels/{channel['id']}/archive", headers=ORIGIN
        ).status_code
        == 200
    )
    assert react(client, base, mid).status_code == 404
    assert summaries(client, base, mid).status_code == 404


@requires_database
def test_reactor_pagination_and_notification_failure(channel_client):
    client, app, ids, workspace, channel, base, message = setup_message(channel_client)
    for actor in ("bob", "carol"):
        client.post(
            f"/workspaces/{workspace}/channels/{channel['id']}/members",
            json={"user_id": str(ids[actor])},
            headers=ORIGIN,
        )
    app.state.realtime.broadcast = AsyncMock(side_effect=RuntimeError("offline"))
    for actor in ("alice", "bob", "carol"):
        act_as(app, ids[actor])
        assert react(client, base, message["id"]).status_code == 200
    endpoint = f"{base}/{message['id']}/reactions/users"
    first = client.get(endpoint, params={"emoji": "👍", "limit": 2}).json()
    second = client.get(
        endpoint, params={"emoji": "👍", "limit": 2, "after": first["next_after"]}
    ).json()
    assert [item["user_id"] for item in first["items"] + second["items"]] == sorted(
        str(ids[a]) for a in ("alice", "bob", "carol")
    )
    assert second["next_after"] is None


@requires_database
def test_concurrent_sets_never_duplicate_or_lose_reactions(channel_client):
    from sqlalchemy.orm import Session

    from app.features.messages.reactions_schemas import SetReactionRequest
    from app.features.messages.reactions_service import set_reaction

    client, app, ids, workspace, channel, base, message = setup_message(channel_client)
    for actor in ("bob", "carol"):
        client.post(
            f"/workspaces/{workspace}/channels/{channel['id']}/members",
            json={"user_id": str(ids[actor])},
            headers=ORIGIN,
        )
    actors = ["alice", "bob", "carol", "alice"]
    barrier = Barrier(len(actors))

    def write(actor):
        with Session(get_engine()) as session:
            barrier.wait(timeout=10)
            return set_reaction(
                session,
                workspace,
                uuid.UUID(channel["id"]),
                ids[actor],
                uuid.UUID(message["id"]),
                SetReactionRequest(emoji="👍", active=True),
                app.state.reaction_limiter,
            )

    with ThreadPoolExecutor(max_workers=len(actors)) as pool:
        list(pool.map(write, actors))
    assert (
        summaries(client, base, message["id"]).json()["items"][0]["reactions"][0][
            "count"
        ]
        == 3
    )


def test_reaction_endpoints_require_identity():
    from fastapi.testclient import TestClient

    from app.main import create_app

    base = path(uuid.uuid4(), uuid.uuid4())
    with TestClient(create_app()) as client:
        assert summaries(client, base, str(uuid.uuid4())).status_code == 401


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
def test_reaction_events_recheck_socket_access_and_reject_client_events(
    channel_client, monkeypatch, visibility
):
    from app.features.auth.session import create_session_token

    client, _, ids, workspace, channel, base, message = setup_message(
        channel_client, visibility
    )
    monkeypatch.setenv("SESSION_SECRET", "reactions-test-secret-with-at-least-32-bytes")
    client.post(
        f"/workspaces/{workspace}/channels/{channel['id']}/members",
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
    )
    client.cookies.set("session", create_session_token(ids["carol"], 1))
    with client.websocket_connect("/ws", headers=ORIGIN) as socket:
        assert socket.receive_json()["type"] == "connection.ready"
        socket.send_json(
            {"type": "channel.join", "payload": {"channel_id": channel["id"]}}
        )
        assert socket.receive_json()["type"] == "channel.joined"
        assert react(client, base, message["id"]).status_code == 200
        event = socket.receive_json()
        assert event == {
            "type": "message.reactions_updated",
            "payload": {"message_id": message["id"], "channel_id": channel["id"]},
        }
        socket.send_json(event)
        assert socket.receive_json() == {
            "type": "error",
            "payload": {"code": "invalid_frame"},
        }
        with get_engine().begin() as db:
            db.execute(
                text("DELETE FROM channel_members WHERE user_id=:u"),
                {"u": ids["carol"]},
            )
        assert react(client, base, message["id"], "🎉").status_code == 200
        assert socket.receive_json()["type"] == "channel.left"


@requires_database
def test_reaction_table_security_uniqueness_and_channel_cascade(channel_client):
    from sqlalchemy.exc import IntegrityError

    client, _, ids, workspace, channel, base, message = setup_message(channel_client)
    react(client, base, message["id"])
    with get_engine().connect() as db:
        assert db.scalar(
            text(
                "SELECT relrowsecurity FROM pg_class WHERE relname='message_reactions'"
            )
        )
        assert (
            db.scalar(
                text(
                    "SELECT count(*) FROM pg_policies "
                    "WHERE tablename='message_reactions'"
                )
            )
            == 0
        )
    with pytest.raises(IntegrityError), get_engine().begin() as db:
        db.execute(
            text(
                "INSERT INTO message_reactions(message_id,user_id,emoji) "
                "VALUES (:m,:u,'👍')"
            ),
            {"m": message["id"], "u": ids["alice"]},
        )
    with get_engine().begin() as db:
        db.execute(text("DELETE FROM channels WHERE id=:c"), {"c": channel["id"]})
        assert db.scalar(text("SELECT count(*) FROM message_reactions")) == 0
