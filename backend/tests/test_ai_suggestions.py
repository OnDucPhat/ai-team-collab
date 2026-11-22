import json
import uuid
from datetime import UTC, datetime
from unittest.mock import Mock

import pytest
from sqlalchemy import delete, select, text
from sqlalchemy.orm import Session
from test_channels import ORIGIN, act_as, requires_database

from app.core.database import get_engine
from app.features.ai import router as ai_router
from app.features.ai.provider import AIProviderError, TextCompletion
from app.features.auth.models import User
from app.features.auth.session import create_session_token
from app.features.channels.models import Channel, ChannelMember
from app.features.messages.models import Message
from app.features.tasks.models import Task

pytest_plugins = ["test_channels"]


@requires_database
@pytest.mark.parametrize("reply", [False, True])
def test_deleted_source_is_rejected_before_admission_or_provider(
    context, monkeypatch, reply
):
    client, app, _, _ = context
    _, message_id, path = source(context, reply=reply)
    with Session(get_engine()) as session:
        item = session.get(Message, message_id)
        item.content = ""
        item.deleted_at = datetime.now(UTC)
        session.commit()
    calls = provider(monkeypatch)
    reserve = Mock(wraps=app.state.ai_limiter.reserve)
    monkeypatch.setattr(app.state.ai_limiter, "reserve", reserve)
    response = client.post(path, headers=ORIGIN)
    assert response.status_code == 404
    assert response.headers["cache-control"] == "no-store"
    assert not calls
    reserve.assert_not_called()


@requires_database
@pytest.mark.parametrize("reply", [False, True])
@pytest.mark.parametrize("phase", ["completion", "retry"])
def test_deletion_during_ai_suppresses_draft_and_stops_retry(
    context, monkeypatch, reply, phase
):
    client, _, _, _ = context
    _, message_id, path = source(context, reply=reply)
    calls = []

    async def generate(self, prompt, *, system_prompt):
        calls.append(prompt)
        with Session(get_engine()) as session:
            session.execute(text("SET LOCAL lock_timeout='500ms'"))
            item = session.get(Message, message_id)
            item.content = ""
            item.deleted_at = datetime.now(UTC)
            session.commit()
        if phase == "retry":
            raise AIProviderError("rate_limit")
        return TextCompletion(
            '{"suggestion":{"title":"Obsolete draft","description":null}}', "mock", None
        )

    monkeypatch.setattr(ai_router.DeepSeekProvider, "generate_text", generate)
    response = client.post(path, headers=ORIGIN)
    assert response.status_code == 404
    assert "Obsolete draft" not in response.text
    assert len(calls) == 1


def identity(client, app, ids, name):
    act_as(app, ids[name])
    client.cookies.set("session", create_session_token(ids[name], 1))


@pytest.fixture
def context(channel_client, monkeypatch):
    monkeypatch.setenv("SESSION_SECRET", "scrum85-test-secret-at-least-32-characters")
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.setenv("DEEPSEEK_API_KEY", "synthetic-test-key")
    client, app, ids, workspace = channel_client
    identity(client, app, ids, "alice")
    return client, app, ids, workspace


def source(
    context, *, visibility="private", channel_type="text", reply=False, name="AI source"
):
    client, _, ids, workspace = context
    result = client.post(
        f"/workspaces/{workspace}/channels",
        json={"name": name, "visibility": visibility, "type": channel_type},
        headers=ORIGIN,
    )
    assert result.status_code == 201, result.text
    channel = result.json()
    with Session(get_engine()) as session:
        session.add(
            ChannelMember(
                channel_id=uuid.UUID(channel["id"]),
                workspace_id=workspace,
                user_id=ids["carol"],
            )
        )
        root = Message(
            channel_id=uuid.UUID(channel["id"]),
            author_id=ids["alice"],
            client_request_id=uuid.uuid4(),
            content="Viết báo cáo",
        )
        session.add(root)
        session.flush()
        message = root
        if reply:
            message = Message(
                channel_id=root.channel_id,
                author_id=ids["alice"],
                client_request_id=uuid.uuid4(),
                parent_message_id=root.id,
                content="Hoàn thành bản nháp",
            )
            session.add(message)
            session.flush()
        message_id = message.id
        session.commit()
    path = (
        f"/workspaces/{workspace}/channels/{channel['id']}"
        f"/messages/{message_id}/suggest-task"
    )
    return channel, message_id, path


def provider(monkeypatch, action=None):
    calls = []

    async def generate(self, prompt, *, system_prompt):
        calls.append((prompt, system_prompt))
        if action:
            action()
        return TextCompletion(
            '{"suggestion":{"title":"Viết báo cáo","description":"Bản nháp"}}',
            "test",
            None,
        )

    monkeypatch.setattr(ai_router.DeepSeekProvider, "generate_text", generate)
    return calls


@requires_database
@pytest.mark.parametrize("visibility", ["private", "public"])
@pytest.mark.parametrize("reply", [False, True])
def test_one_message_draft_without_persistence_for_announcement_reader(
    context, monkeypatch, visibility, reply
):
    client, app, ids, _ = context
    _, message_id, path = source(
        context, visibility=visibility, channel_type="announcement", reply=reply
    )
    identity(client, app, ids, "carol")
    calls = provider(monkeypatch)
    result = client.post(path, headers=ORIGIN)
    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    assert result.json()["suggestion"]["title"] == "Viết báo cáo"
    assert json.loads(calls[0][0]) == {
        "message": "Hoàn thành bản nháp" if reply else "Viết báo cáo"
    }
    assert len(calls) == 1
    with Session(get_engine()) as session:
        assert session.scalar(select(Task)) is None
        assert session.get(Message, message_id) is not None


@requires_database
@pytest.mark.parametrize(
    "case",
    [
        "outsider",
        "public_nonmember",
        "archived",
        "message_mismatch",
        "workspace_mismatch",
        "foreign_origin",
        "body",
        "session",
    ],
)
def test_denial_never_calls_provider(context, monkeypatch, case):
    client, app, ids, workspace = context
    channel, message, path = source(context, visibility="public")
    calls = provider(monkeypatch)
    status = 404
    headers, body = ORIGIN, None
    if case == "outsider":
        identity(client, app, ids, "dave")
    elif case == "public_nonmember":
        identity(client, app, ids, "bob")
    elif case == "archived":
        with Session(get_engine()) as session:
            session.get(Channel, uuid.UUID(channel["id"])).archived_at = datetime.now(
                UTC
            )
            session.commit()
    elif case == "message_mismatch":
        path = path.replace(str(message), str(uuid.uuid4()))
    elif case == "workspace_mismatch":
        path = path.replace(str(workspace), str(uuid.uuid4()))
    elif case == "foreign_origin":
        status, headers = 403, {"Origin": "https://foreign.example"}
    elif case == "body":
        status, body = 422, {"prompt": "Read another channel"}
    elif case == "session":
        status = 401
        client.cookies.clear()
    result = (
        client.post(path, headers=headers, json=body)
        if body
        else client.post(path, headers=headers)
    )
    assert result.status_code == status, result.text
    assert result.headers["cache-control"] == "no-store"
    assert not calls


@requires_database
@pytest.mark.parametrize("case", ["membership", "session"])
def test_rechecks_after_completion_and_holds_no_database_lock(
    context, monkeypatch, case
):
    client, app, ids, _ = context
    channel, _, path = source(context)
    identity(client, app, ids, "carol")

    def revoke():
        with Session(get_engine()) as session:
            # A separate connection must be able to revoke while AI is in flight.
            session.execute(text("SET LOCAL lock_timeout='500ms'"))
            if case == "membership":
                session.execute(
                    delete(ChannelMember).where(
                        ChannelMember.channel_id == uuid.UUID(channel["id"]),
                        ChannelMember.user_id == ids["carol"],
                    )
                )
            else:
                session.get(User, ids["carol"]).session_version += 1
            session.commit()

    provider(monkeypatch, revoke)
    result = client.post(path, headers=ORIGIN)
    assert result.status_code == (401 if case == "session" else 404)
    assert "Viết báo cáo" not in result.text


@requires_database
@pytest.mark.parametrize(
    "code,status",
    [
        ("disabled", 503),
        ("credentials", 503),
        ("invalid_response", 502),
        ("output_limit", 502),
    ],
)
def test_provider_errors_have_stable_codes(context, monkeypatch, code, status):
    client, _, _, _ = context
    _, _, path = source(context)

    async def fail(*args, **kwargs):
        raise AIProviderError(code)

    monkeypatch.setattr(ai_router.DeepSeekProvider, "generate_text", fail)
    result = client.post(path, headers=ORIGIN)
    assert result.status_code == status
    assert result.json() == {"detail": {"code": code}}


@requires_database
def test_direct_conversation_message_is_not_sent_to_ai(context, monkeypatch):
    client, _, ids, workspace = context
    result = client.post(
        f"/workspaces/{workspace}/conversations",
        json={"user_ids": [str(ids["carol"])]},
        headers=ORIGIN,
    )
    assert result.status_code == 201, result.text
    channel_id = result.json()["id"]
    root = client.post(
        f"/workspaces/{workspace}/channels/{channel_id}/messages",
        json={"content": "Write a report", "client_request_id": str(uuid.uuid4())},
        headers=ORIGIN,
    )
    assert root.status_code == 201, root.text
    calls = provider(monkeypatch)
    path = (
        f"/workspaces/{workspace}/channels/{channel_id}"
        f"/messages/{root.json()['id']}/suggest-task"
    )
    assert client.post(path, headers=ORIGIN).status_code == 404
    assert not calls


@requires_database
@pytest.mark.parametrize(
    "output,expected",
    [
        ('{"suggestion":null,"reason":"no_actionable"}', 200),
        ('{"suggestion":{"title":"x","description":"x","tool":"create"}}', 502),
        ("not json", 502),
    ],
)
def test_validates_output_before_exposing_it(context, monkeypatch, output, expected):
    client, _, _, _ = context
    _, _, path = source(context)

    async def generate(*args, **kwargs):
        return TextCompletion(output, "mock", None)

    monkeypatch.setattr(ai_router.DeepSeekProvider, "generate_text", generate)
    result = client.post(path, headers=ORIGIN)
    assert result.status_code == expected
    assert result.headers["cache-control"] == "no-store"


@requires_database
def test_rate_limit_stops_provider_calls(context, monkeypatch):
    client, _, _, _ = context
    _, _, path = source(context)
    calls = provider(monkeypatch)
    for _ in range(5):
        assert client.post(path, headers=ORIGIN).status_code == 200
    result = client.post(path, headers=ORIGIN)
    assert result.status_code == 429
    assert result.headers["retry-after"] == "60"
    assert len(calls) == 5
