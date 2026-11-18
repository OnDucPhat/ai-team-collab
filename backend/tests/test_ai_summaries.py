import asyncio
import json
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import delete, select, text
from sqlalchemy.orm import Session
from test_ai_suggestions import ORIGIN, identity, requires_database, source

from app.core.database import get_engine
from app.features.ai import router as ai_router
from app.features.ai.provider import MAX_INPUT_CHARS, AIProviderError, TextCompletion
from app.features.channels.models import Channel, ChannelMember
from app.features.messages.models import Message

pytest_plugins = ["test_ai_suggestions"]

SECTIONS = {
    "decisions": ["Đã chọn làm báo cáo."],
    "open_tasks": ["Hoàn thành bản nháp."],
    "unanswered_questions": [],
}


def summary_path(path):
    return path.split("/messages/")[0] + "/summarize"


def mock_summary(monkeypatch, *, action=None, output=None):
    calls = []

    async def generate(self, prompt, *, system_prompt):
        calls.append((prompt, system_prompt))
        if action:
            action()
        return TextCompletion(output or json.dumps(SECTIONS), "mock", None)

    monkeypatch.setattr(ai_router.DeepSeekProvider, "generate_text", generate)
    return calls


def add_message(session, channel, author, content, created_at, **fields):
    session.add(
        Message(
            channel_id=uuid.UUID(channel["id"]),
            author_id=author,
            client_request_id=uuid.uuid4(),
            content=content,
            created_at=created_at,
            **fields,
        )
    )


@requires_database
@pytest.mark.parametrize(
    "window,extras", [("24h", []), ("3d", ["2d"]), ("7d", ["5d", "2d"])]
)
def test_summarizes_only_recent_channel_text_in_order(
    context, monkeypatch, window, extras
):
    client, app, ids, _ = context
    other, _, _ = source(context, name="Other channel")
    channel, _, path = source(context, channel_type="announcement", reply=True)
    identity(client, app, ids, "carol")
    now = datetime.now(UTC)
    with Session(get_engine()) as session:
        for days in (2, 5, 8):
            add_message(
                session, channel, ids["alice"], f"{days}d", now - timedelta(days=days)
            )
        add_message(session, other, ids["alice"], "other channel secret", now)
        add_message(
            session, channel, ids["alice"], "future secret", now + timedelta(hours=1)
        )
        add_message(session, channel, ids["alice"], " \t\n", now)
        add_message(session, channel, ids["alice"], "", now, deleted_at=now)
        session.commit()
    calls = mock_summary(monkeypatch)

    result = client.post(summary_path(path), json={"range": window}, headers=ORIGIN)

    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    assert result.json() == {"summary": SECTIONS, "partial": False, "reason": None}
    assert len(calls) == 1
    assert json.loads(calls[0][0])["messages"] == [
        *extras,
        "Viết báo cáo",
        "Hoàn thành bản nháp",
    ]


@requires_database
def test_returns_empty_without_provider_and_rejects_file_only_suggestion(
    context, monkeypatch
):
    client, app, _, _ = context
    _, message_id, path = source(context)
    with Session(get_engine()) as session:
        session.get(Message, message_id).content = " \t\n"
        session.commit()
    calls = mock_summary(monkeypatch)
    reserve = app.state.ai_limiter.reserve
    admitted = []

    def record(user):
        admitted.append(user)
        return reserve(user)

    monkeypatch.setattr(app.state.ai_limiter, "reserve", record)
    summary = client.post(summary_path(path), json={"range": "24h"}, headers=ORIGIN)
    assert summary.json() == {
        "summary": None,
        "partial": False,
        "reason": "no_messages",
    }
    suggestion = client.post(path, headers=ORIGIN)
    assert suggestion.status_code == 422
    assert suggestion.json() == {"detail": {"code": "message_text_required"}}
    assert not calls
    assert not admitted


@requires_database
def test_summary_uses_inclusive_utc_boundaries_and_ignores_later_messages(
    context, monkeypatch
):
    client, _, ids, _ = context
    channel, _, path = source(context)
    end = datetime.now(UTC).replace(microsecond=0) + timedelta(hours=1)
    start = end - timedelta(hours=24)

    class Clock:
        @staticmethod
        def now(zone):
            assert zone is UTC
            return end

    monkeypatch.setattr(ai_router, "datetime", Clock)
    with Session(get_engine()) as session:
        offsets = (
            (start - timedelta(microseconds=1), "before"),
            (start, "inclusive start"),
            (end, "inclusive end"),
            (end + timedelta(microseconds=1), "after"),
        )
        for at, content in offsets:
            add_message(session, channel, ids["alice"], content, at)
        session.commit()

    calls = mock_summary(monkeypatch)
    result = client.post(summary_path(path), json={"range": "24h"}, headers=ORIGIN)
    assert result.status_code == 200, result.text
    assert json.loads(calls[0][0])["messages"] == [
        "inclusive start",
        "Viết báo cáo",
        "inclusive end",
    ]


@requires_database
@pytest.mark.parametrize("failure", ["member", "origin", "range", "extra", "dm"])
def test_summary_denials_do_not_send_context(context, monkeypatch, failure):
    client, app, ids, workspace = context
    _, _, path = source(context, visibility="public")
    path = summary_path(path)
    calls = mock_summary(monkeypatch)
    body, headers, status = {"range": "24h"}, ORIGIN, 404
    if failure == "member":
        identity(client, app, ids, "bob")
    elif failure == "origin":
        headers, status = {"Origin": "https://foreign.example"}, 403
    elif failure == "range":
        body, status = {"range": "14d"}, 422
    elif failure == "extra":
        body, status = {"range": "24h", "content": "external"}, 422
    else:
        dm = client.post(
            f"/workspaces/{workspace}/conversations",
            json={"user_ids": [str(ids["carol"])]},
            headers=ORIGIN,
        )
        assert dm.status_code == 201, dm.text
        path = f"/workspaces/{workspace}/channels/{dm.json()['id']}/summarize"
    result = client.post(path, json=body, headers=headers)
    assert result.status_code == status, result.text
    assert result.headers["cache-control"] == "no-store"
    assert not calls


@requires_database
def test_uses_latest_messages_and_marks_partial_with_serialized_budget(
    context, monkeypatch
):
    client, _, ids, _ = context
    channel, _, path = source(context)
    now = datetime.now(UTC)
    with Session(get_engine()) as session:
        add_message(session, channel, ids["alice"], "oldest", now - timedelta(hours=1))
        add_message(session, channel, ids["alice"], "\x01" * 4950 + "newest", now)
        session.commit()
    calls = mock_summary(monkeypatch)
    result = client.post(summary_path(path), json={"range": "24h"}, headers=ORIGIN)
    assert result.status_code == 200, result.text
    assert result.json()["partial"] is True
    prompt, system_prompt = calls[0]
    assert len(prompt) + len(system_prompt) <= MAX_INPUT_CHARS
    messages = json.loads(prompt)["messages"]
    assert len(messages) == 1
    assert "oldest" not in messages[0]
    assert "newest" in messages[0]


@requires_database
@pytest.mark.parametrize("change", ["edit", "delete"])
def test_summary_discards_output_if_source_changes(context, monkeypatch, change):
    client, _, _, _ = context
    _, message_id, path = source(context)

    def alter():
        with Session(get_engine()) as session:
            item = session.get(Message, message_id)
            item.content = "New text" if change == "edit" else ""
            if change == "delete":
                item.deleted_at = datetime.now(UTC)
            session.commit()

    calls = mock_summary(monkeypatch, action=alter)
    result = client.post(summary_path(path), json={"range": "24h"}, headers=ORIGIN)
    assert result.status_code == 409
    assert result.json() == {"detail": {"code": "context_changed"}}
    assert len(calls) == 1


@requires_database
def test_summary_rechecks_room_membership_and_releases_database_lock(
    context, monkeypatch
):
    client, app, ids, _ = context
    channel, _, path = source(context)
    channel_id = uuid.UUID(channel["id"])
    identity(client, app, ids, "carol")

    def revoke():
        with Session(get_engine()) as session:
            session.execute(text("SET LOCAL lock_timeout='500ms'"))
            session.scalar(
                select(Channel).where(Channel.id == channel_id).with_for_update()
            )
            session.execute(
                delete(ChannelMember).where(
                    ChannelMember.channel_id == channel_id,
                    ChannelMember.user_id == ids["carol"],
                )
            )
            session.commit()

    calls = mock_summary(monkeypatch, action=revoke)
    result = client.post(summary_path(path), json={"range": "24h"}, headers=ORIGIN)
    assert result.status_code == 404, result.text
    assert "báo cáo" not in result.text
    assert len(calls) == 1


@requires_database
def test_summary_returns_typed_timeout(context, monkeypatch):
    client, _, _, _ = context
    _, _, path = source(context)
    monkeypatch.setenv("AI_TIMEOUT_SECONDS", "1")

    async def wait(*args, **kwargs):
        await asyncio.sleep(10)

    monkeypatch.setattr(ai_router.DeepSeekProvider, "generate_text", wait)
    result = client.post(summary_path(path), json={"range": "24h"}, headers=ORIGIN)
    assert result.status_code == 504
    assert result.json() == {"detail": {"code": "timeout"}}


@requires_database
def test_validates_result_and_shares_provider_attempt_quota(context, monkeypatch):
    client, _, _, _ = context
    _, _, path = source(context)
    calls = mock_summary(
        monkeypatch,
        output=json.dumps({**SECTIONS, "execute": "anything"}),
    )
    result = client.post(summary_path(path), json={"range": "24h"}, headers=ORIGIN)
    assert result.status_code == 502

    async def unavailable(self, prompt, *, system_prompt):
        calls.append((prompt, system_prompt))
        raise AIProviderError("rate_limit")

    monkeypatch.setattr(ai_router.DeepSeekProvider, "generate_text", unavailable)
    assert client.post(path, headers=ORIGIN).status_code == 429
    result = client.post(summary_path(path), json={"range": "24h"}, headers=ORIGIN)
    assert result.status_code == 429
    assert result.headers["retry-after"] == "60"
    assert len(calls) == 5


@requires_database
def test_ai_capabilities_is_member_scoped_and_fails_closed(context, monkeypatch):
    client, app, ids, _ = context
    _, _, path = source(context, visibility="public")
    path = path.split("/messages/")[0] + "/ai-capabilities"
    assert client.get(path).json() == {"enabled": True}
    monkeypatch.setenv("AI_ENABLED", "false")
    assert client.get(path).json() == {"enabled": False}
    monkeypatch.setenv("AI_ENABLED", "invalid")
    assert client.get(path).json() == {"enabled": False}
    identity(client, app, ids, "bob")
    assert client.get(path).status_code == 404
