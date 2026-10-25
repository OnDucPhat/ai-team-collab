import uuid

import pytest
import test_messages
from sqlalchemy import text
from test_message_replies import send
from test_messages import ORIGIN, act_as, make_channel, path, requires_database

from app.core.database import get_engine

channel_client = test_messages.channel_client


@requires_database
def test_search_literal_unicode_pagination_and_reply_results(channel_client):
    client, _, _, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    parent = send(client, base, "Launch 100% milestone_1 Đẹp").json()
    reply = send(client, base + "/" + parent["id"] + "/replies", "LAUNCH reply").json()
    send(client, base, "1000 milestoneX1")
    search = base + "/search"
    result = client.get(search, params={"q": " launch ", "limit": 1})
    assert result.status_code == 200
    assert result.headers["cache-control"] == "no-store"
    assert [m["id"] for m in result.json()["items"]] == [reply["id"]]
    older = client.get(
        search,
        params={"q": "launch", "before": result.json()["next_before"], "limit": 1},
    ).json()
    assert [m["id"] for m in older["items"]] == [parent["id"]]
    assert older["next_before"] is None
    for q in ["%", "_", "đẹp"]:
        assert [
            m["id"] for m in client.get(search, params={"q": q}).json()["items"]
        ] == [parent["id"]]
    assert client.get(search, params={"q": "none"}).json()["items"] == []
    assert (
        client.get(search, params={"q": "none", "before": parent["id"]}).status_code
        == 404
    )
    for q in ["", "  ", "x" * 201]:
        assert client.get(search, params={"q": q}).status_code == 422
    for limit in [0, 101]:
        assert (
            client.get(search, params={"q": "launch", "limit": limit}).status_code
            == 422
        )


@requires_database
def test_context_finds_old_roots_and_replies_in_bounded_windows(channel_client):
    client, _, _, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    roots = [send(client, base, f"Root {i}").json() for i in range(80)]
    endpoint = base + "/" + roots[10]["id"] + "/replies"
    replies = [send(client, endpoint, f"Reply {i}").json() for i in range(80)]
    for target in [roots[10], replies[10]]:
        page = client.get(base + "/" + target["id"] + "/context").json()
        assert len(page["items"]) <= 50
        assert roots[10]["id"] in [m["id"] for m in page["items"]]
        assert page["items"][0]["id"] == roots[0]["id"]
    page = client.get(
        endpoint + "/context", params={"target": replies[40]["id"]}
    ).json()
    assert page["parent"]["id"] == roots[10]["id"]
    assert len(page["items"]) == 50
    assert [m["id"] for m in page["items"]] == [m["id"] for m in replies[15:65]]
    assert page["next_before"] == replies[15]["id"]
    assert (
        client.get(endpoint + "/context", params={"target": roots[0]["id"]}).status_code
        == 404
    )


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
def test_search_context_authorization_foreign_ids_archive_and_revocation(
    channel_client, visibility
):
    client, app, ids, workspace = channel_client
    channel = make_channel(client, workspace, visibility=visibility)
    base = path(workspace, channel["id"])
    root = send(client, base).json()
    reply = send(client, base + "/" + root["id"] + "/replies").json()
    urls = [
        (base + "/search", {"q": "Text"}),
        (base + "/" + root["id"] + "/context", {}),
        (base + "/" + root["id"] + "/replies/context", {"target": reply["id"]}),
    ]
    foreign = path(workspace, make_channel(client, workspace, name="Foreign")["id"])
    for suffix, params in [
        ("/search", {"q": "Text", "before": root["id"]}),
        ("/" + root["id"] + "/context", {}),
        ("/" + root["id"] + "/replies/context", {"target": reply["id"]}),
    ]:
        assert client.get(foreign + suffix, params=params).status_code == 404
    act_as(app, ids["carol"])
    for url, params in urls:
        assert client.get(url, params=params).status_code == 404
    act_as(app, ids["alice"])
    cp = base.removesuffix("/messages")
    assert (
        client.post(
            cp + "/members", json={"user_id": str(ids["carol"])}, headers=ORIGIN
        ).status_code
        == 201
    )
    act_as(app, ids["carol"])
    for url, params in urls:
        assert client.get(url, params=params).status_code == 200
    act_as(app, ids["alice"])
    assert (
        client.delete(cp + "/members/" + str(ids["carol"]), headers=ORIGIN).status_code
        == 204
    )
    act_as(app, ids["carol"])
    for url, params in urls:
        assert client.get(url, params=params).status_code == 404
    act_as(app, ids["alice"])
    assert client.post(cp + "/archive", headers=ORIGIN).status_code == 200
    for url, params in urls:
        assert client.get(url, params=params).status_code == 404


@requires_database
def test_search_tied_timestamp_cursor_is_stable(channel_client):
    client, _, _, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    messages = [send(client, base, "Same").json() for _ in range(5)]
    with get_engine().begin() as connection:
        connection.execute(
            text("UPDATE messages SET created_at='2026-10-20T00:00:00Z'")
        )
    seen = []
    before = None
    while True:
        params = {"q": "same", "limit": 2}
        if before:
            params["before"] = before
        page = client.get(base + "/search", params=params).json()
        seen.extend(m["id"] for m in page["items"])
        before = page["next_before"]
        if before is None:
            break
    assert seen == sorted([m["id"] for m in messages], reverse=True)
    assert client.get(base + "/" + str(uuid.uuid4()) + "/context").status_code == 404


@requires_database
def test_search_filters_by_author(channel_client):
    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    members = base.removesuffix("/messages") + "/members"
    assert (
        client.post(
            members, json={"user_id": str(ids["bob"])}, headers=ORIGIN
        ).status_code
        == 201
    )
    alice_msg = send(client, base, "apple from alice").json()
    act_as(app, ids["bob"])
    bob_msg = send(client, base, "apple from bob").json()
    search = base + "/search"
    assert [
        m["id"]
        for m in client.get(
            search, params={"q": "apple", "author_id": str(ids["alice"])}
        ).json()["items"]
    ] == [alice_msg["id"]]
    assert [
        m["id"]
        for m in client.get(
            search, params={"q": "apple", "author_id": str(ids["bob"])}
        ).json()["items"]
    ] == [bob_msg["id"]]


@requires_database
def test_search_filters_by_time_range(channel_client):
    client, _, _, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    first = send(client, base, "time alpha").json()
    second = send(client, base, "time beta").json()
    search = base + "/search"
    until_first = client.get(
        search, params={"q": "time", "until": first["created_at"]}
    ).json()
    assert [m["id"] for m in until_first["items"]] == [first["id"]]
    since_second = client.get(
        search, params={"q": "time", "since": second["created_at"]}
    ).json()
    assert [m["id"] for m in since_second["items"]] == [second["id"]]
    assert (
        client.get(
            search,
            params={
                "q": "time",
                "since": second["created_at"],
                "until": first["created_at"],
            },
        ).status_code
        == 422
    )


@requires_database
def test_search_returns_highlight_offsets(channel_client):
    client, _, _, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    send(client, base, "Hello WORLD hello")
    item = client.get(base + "/search", params={"q": "hello"}).json()["items"][0]
    assert item["highlights"] == [[0, 5], [12, 17]]
