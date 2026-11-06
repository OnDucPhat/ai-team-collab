import uuid
from unittest.mock import AsyncMock

import pytest
import test_channels
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from test_channels import (  # noqa: F401
    ORIGIN,
    act_as,
    make_channel,
    requires_database,
)

from app.core.database import get_engine, get_session
from app.core.identity import AuthenticatedUser, get_current_user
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
        key = session.scalar(select(Channel.name).where(Channel.type == "direct"))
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
        existing = session.scalar(select(Channel).where(Channel.type == "direct"))
        with pytest.raises(IntegrityError):
            session.execute(
                text(
                    "INSERT INTO channels "
                    "(workspace_id, name, visibility, type, created_by) "
                    "VALUES (:w, :n, 'private', 'direct', :u)"
                ),
                {"w": workspace_id, "n": existing.name, "u": ids["bob"]},
            )
