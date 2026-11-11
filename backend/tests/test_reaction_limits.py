import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import AsyncMock

import pytest
import test_reactions
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session
from test_message_replies import send
from test_messages import ORIGIN, act_as, requires_database
from test_reactions import react, setup_message, summaries

from app.core.database import get_engine
from app.features.messages.reactions_schemas import CANONICAL_EMOJI, SetReactionRequest
from app.features.messages.reactions_service import set_reaction

channel_client = test_reactions.channel_client

EMOJI = sorted(set(CANONICAL_EMOJI.values()))[:25]


def seed(mid, actor, count):
    with get_engine().begin() as db:
        for value in EMOJI[:count]:
            db.execute(
                text("INSERT INTO message_reactions VALUES (:m,:u,:e)"),
                {"m": mid, "u": actor, "e": value},
            )


@requires_database
@pytest.mark.parametrize("reply", [False, True])
def test_cap_rejects_only_new_additions_without_rows_or_events(channel_client, reply):
    client, app, ids, _, _, base, message = setup_message(channel_client)
    mid = (
        send(client, f"{base}/{message['id']}/replies").json()["id"]
        if reply
        else message["id"]
    )
    seed(mid, ids["alice"], 20)
    before = summaries(client, base, mid).json()
    app.state.realtime.broadcast = AsyncMock()
    rejected = react(client, base, mid, EMOJI[20])
    assert rejected.status_code == 409
    assert rejected.json()["detail"]["code"] == "reaction_limit_reached"
    assert rejected.json()["detail"]["limit"] == 20
    assert summaries(client, base, mid).json() == before
    app.state.realtime.broadcast.assert_not_awaited()
    assert react(client, base, mid, EMOJI[0]).status_code == 200
    app.state.realtime.broadcast.assert_not_awaited()
    assert react(client, base, mid, EMOJI[0], False).status_code == 200
    assert react(client, base, mid, EMOJI[20]).status_code == 200


@requires_database
def test_throttle_allows_removal_noops_and_recovers(channel_client, monkeypatch):
    from app.features.messages import reactions_limits

    now = [100.0]
    monkeypatch.setattr(reactions_limits.time, "monotonic", lambda: now[0])
    client, app, _, _, _, base, message = setup_message(channel_client)
    mid = message["id"]
    app.state.realtime.broadcast = AsyncMock()
    for _ in range(10):
        assert react(client, base, mid).status_code == 200
        assert react(client, base, mid, active=False).status_code == 200
    assert app.state.realtime.broadcast.await_count == 20
    rejected = react(client, base, mid)
    assert rejected.status_code == 429
    assert rejected.headers["Retry-After"] == "10"
    assert rejected.json()["detail"]["code"] == "reaction_rate_limited"
    assert react(client, base, mid, active=False).status_code == 200
    assert summaries(client, base, mid).json()["items"][0]["reactions"] == []
    assert app.state.realtime.broadcast.await_count == 20
    now[0] += 10
    assert react(client, base, mid).status_code == 200
    assert react(client, base, mid).status_code == 200
    assert app.state.realtime.broadcast.await_count == 21


@requires_database
@pytest.mark.parametrize("visibility", ["public", "private"])
@pytest.mark.parametrize("reply", [False, True])
def test_limits_are_independent_and_authorization_precedes_quota(
    channel_client, visibility, reply
):
    client, app, ids, workspace, channel, base, message = setup_message(
        channel_client, visibility
    )
    mid = message["id"]
    if reply:
        mid = send(client, f"{base}/{mid}/replies").json()["id"]
    seed(mid, ids["alice"], 21)
    assert react(client, base, mid, EMOJI[0]).status_code == 200
    assert react(client, base, mid, EMOJI[21]).status_code == 409
    other = send(client, base).json()["id"]
    assert react(client, base, other, EMOJI[21]).status_code == 200
    client.post(
        f"/workspaces/{workspace}/channels/{channel['id']}/members",
        json={"user_id": str(ids["carol"])},
        headers=ORIGIN,
    )
    with get_engine().begin() as db:
        db.execute(
            text("UPDATE channels SET type='announcement' WHERE id=:c"),
            {"c": channel["id"]},
        )
    act_as(app, ids["carol"])
    assert react(client, base, mid, EMOJI[21]).status_code == 200
    seed(mid, ids["carol"], 20)
    act_as(app, ids["alice"])
    client.delete(
        f"/workspaces/{workspace}/channels/{channel['id']}/members/{ids['carol']}",
        headers=ORIGIN,
    )
    act_as(app, ids["carol"])
    assert react(client, base, mid, EMOJI[22]).status_code == 404
    assert react(client, base, str(uuid.uuid4()), EMOJI[22]).status_code == 404


@requires_database
@pytest.mark.parametrize("boundary", ["cap", "rate"])
def test_concurrent_boundary_additions_have_one_winner(channel_client, boundary):
    client, app, ids, workspace, channel, _, message = setup_message(channel_client)
    mid = message["id"]
    if boundary == "cap":
        seed(mid, ids["alice"], 19)
    else:
        for _ in range(9):
            assert (
                react(
                    client,
                    f"/workspaces/{workspace}/channels/{channel['id']}/messages",
                    mid,
                ).status_code
                == 200
            )
            assert (
                react(
                    client,
                    f"/workspaces/{workspace}/channels/{channel['id']}/messages",
                    mid,
                    active=False,
                ).status_code
                == 200
            )
    barrier = Barrier(2)

    def write(value):
        with Session(get_engine()) as session:
            barrier.wait(timeout=10)
            try:
                _, changed = set_reaction(
                    session,
                    workspace,
                    uuid.UUID(channel["id"]),
                    ids["alice"],
                    uuid.UUID(mid),
                    SetReactionRequest(emoji=value, active=True),
                    app.state.reaction_limiter,
                )
                return 200, changed
            except HTTPException as error:
                return error.status_code, False

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(write, EMOJI[19:21]))
    assert sorted(status for status, _ in results) == [
        200,
        409 if boundary == "cap" else 429,
    ]
    assert sum(changed for _, changed in results) == 1


@requires_database
def test_failed_commit_releases_rate_reservation(channel_client, monkeypatch):
    client, app, ids, workspace, channel, base, message = setup_message(channel_client)
    from app.features.messages.reactions_limits import ReactionLimiter

    limiter = ReactionLimiter(limit=1)
    app.state.reaction_limiter = limiter
    with Session(get_engine()) as session:
        with monkeypatch.context() as scoped:
            scoped.setattr(
                session,
                "commit",
                lambda: (_ for _ in ()).throw(RuntimeError("commit failed")),
            )
            with pytest.raises(RuntimeError, match="commit failed"):
                set_reaction(
                    session,
                    workspace,
                    uuid.UUID(channel["id"]),
                    ids["alice"],
                    uuid.UUID(message["id"]),
                    SetReactionRequest(emoji=EMOJI[0], active=True),
                    limiter,
                )
    assert summaries(client, base, message["id"]).json()["items"][0]["reactions"] == []
    assert react(client, base, message["id"], EMOJI[0]).status_code == 200
