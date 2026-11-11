import uuid

import pytest
import test_reactions
from sqlalchemy import text
from test_messages import ORIGIN, act_as, requires_database
from test_reactions import react, setup_message

from app.core.database import get_engine

channel_client = test_reactions.channel_client


def people(channel_client):
    client, app, ids, workspace, channel, base, message = setup_message(channel_client)
    for name in ("bob", "carol"):
        client.post(
            f"/workspaces/{workspace}/channels/{channel['id']}/members",
            json={"user_id": str(ids[name])},
            headers=ORIGIN,
        )
    actors = sorted((ids[n] for n in ("alice", "bob", "carol")), reverse=True)
    for actor in actors:
        act_as(app, actor)
        assert react(client, base, message["id"]).status_code == 200
    return client, app, ids, workspace, channel, base, message, actors


@requires_database
def test_time_order_paginates_independently_of_uuid_and_keeps_legacy(channel_client):
    client, _, _, _, _, base, message, actors = people(channel_client)
    endpoint = f"{base}/{message['id']}/reactions/users"
    first = client.get(
        endpoint, params={"emoji": "👍", "order": "time", "limit": 1}
    ).json()
    assert first["items"][0]["user_id"] == str(actors[0])
    assert first["items"][0]["reacted_at"] is not None
    all_ids = [first["items"][0]["user_id"]]
    while first["next_cursor"]:
        first = client.get(
            endpoint,
            params={
                "emoji": "👍",
                "order": "time",
                "limit": 1,
                "cursor": first["next_cursor"],
            },
        ).json()
        all_ids.extend(item["user_id"] for item in first["items"])
    assert all_ids == list(map(str, actors))
    legacy = client.get(endpoint, params={"emoji": "👍", "limit": 1}).json()
    assert legacy == {
        "items": [
            {
                "user_id": str(actors[-1]),
                "display_name": legacy["items"][0]["display_name"],
            }
        ],
        "next_after": str(actors[-1]),
    }


@requires_database
@pytest.mark.parametrize("historical_count", [0, 1, 3])
def test_unknown_times_then_equal_times_use_uuid_ties(channel_client, historical_count):
    client, _, _, _, _, base, message, actors = people(channel_client)
    with get_engine().begin() as db:
        db.execute(
            text("UPDATE message_reactions SET reacted_at='2026-11-05T00:00:00Z'")
        )
        for actor in actors[:historical_count]:
            db.execute(
                text("UPDATE message_reactions SET reacted_at=NULL WHERE user_id=:u"),
                {"u": actor},
            )
    endpoint = f"{base}/{message['id']}/reactions/users"
    page = client.get(
        endpoint, params={"emoji": "👍", "order": "time", "limit": 1}
    ).json()
    assert (page["items"][0]["reacted_at"] is None) == (historical_count > 0)
    seen = [page["items"][0]["user_id"]]
    while page["next_cursor"]:
        page = client.get(
            endpoint,
            params={
                "emoji": "👍",
                "order": "time",
                "limit": 1,
                "cursor": page["next_cursor"],
            },
        ).json()
        seen.extend(p["user_id"] for p in page["items"])
    assert seen == list(
        map(
            str,
            [*sorted(actors[:historical_count]), *sorted(actors[historical_count:])],
        )
    )


@requires_database
def test_migration_preserves_unknown_history_and_old_insert_shape(channel_client):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    _, _, ids, _, _, _, message = setup_message(channel_client)
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.downgrade(config, "a79e0044c001")
    values = {"m": message["id"], "u": ids["alice"]}
    insert = text(
        "INSERT INTO message_reactions(message_id,user_id,emoji) VALUES (:m,:u,:e)"
    )
    with get_engine().begin() as db:
        db.execute(insert, {**values, "e": "👍"})
    command.upgrade(config, "head")
    with get_engine().begin() as db:
        assert db.scalar(text("SELECT reacted_at FROM message_reactions")) is None
        db.execute(insert, {**values, "e": "🎉"})
        assert (
            db.scalar(text("SELECT reacted_at FROM message_reactions WHERE emoji='🎉'"))
            is not None
        )
        assert db.scalar(text("SELECT count(*) FROM message_reactions")) == 2
        assert db.scalar(
            text(
                "SELECT relrowsecurity FROM pg_class WHERE relname='message_reactions'"
            )
        )


@requires_database
def test_cursor_survives_removal_and_readd_moves_to_end(channel_client):
    client, app, _, _, _, base, message, actors = people(channel_client)
    endpoint = f"{base}/{message['id']}/reactions/users"
    params = {"emoji": "👍", "order": "time", "limit": 1}
    first = client.get(endpoint, params=params).json()
    act_as(app, actors[0])
    assert react(client, base, message["id"], active=False).status_code == 200
    second = client.get(
        endpoint, params={**params, "cursor": first["next_cursor"]}
    ).json()
    assert second["items"][0]["user_id"] == str(actors[1])
    assert react(client, base, message["id"]).status_code == 200
    rows = client.get(endpoint, params={"emoji": "👍", "order": "time"}).json()["items"]
    assert [p["user_id"] for p in rows] == list(map(str, [*actors[1:], actors[0]]))
    timestamp = rows[-1]["reacted_at"]
    assert react(client, base, message["id"]).status_code == 200
    assert (
        client.get(endpoint, params={"emoji": "👍", "order": "time"}).json()["items"][
            -1
        ]["reacted_at"]
        == timestamp
    )


@requires_database
def test_cursor_validation_context_and_revoked_access(channel_client):
    import base64
    import json

    client, app, ids, workspace, channel, base, message, _ = people(channel_client)
    endpoint = f"{base}/{message['id']}/reactions/users"
    first = client.get(
        endpoint, params={"emoji": "👍", "order": "time", "limit": 1}
    ).json()
    raw = json.loads(base64.urlsafe_b64decode(first["next_cursor"]))
    for update in (
        {"version": 2},
        {"reacted_at": "2026-11-05T00:00:00"},
        {"message_id": str(uuid.uuid4())},
    ):
        malformed = base64.urlsafe_b64encode(
            json.dumps({**raw, **update}).encode()
        ).decode()
        assert (
            client.get(
                endpoint, params={"emoji": "👍", "order": "time", "cursor": malformed}
            ).status_code
            == 422
        )
    for extra in (
        {"cursor": "bad"},
        {"after": str(uuid.uuid4())},
        {"cursor": first["next_cursor"], "emoji": "🎉"},
    ):
        assert (
            client.get(
                endpoint, params={"emoji": "👍", "order": "time", **extra}
            ).status_code
            == 422
        )
    assert (
        client.get(
            endpoint, params={"emoji": "👍", "cursor": first["next_cursor"]}
        ).status_code
        == 422
    )
    act_as(app, ids["alice"])
    client.delete(
        f"/workspaces/{workspace}/channels/{channel['id']}/members/{ids['carol']}",
        headers=ORIGIN,
    )
    retained = client.get(endpoint, params={"emoji": "👍", "order": "time"}).json()
    assert str(ids["carol"]) in [p["user_id"] for p in retained["items"]]
    act_as(app, ids["carol"])
    assert (
        client.get(
            endpoint, params={"emoji": "👍", "order": "time", "cursor": "bad"}
        ).status_code
        == 404
    )
