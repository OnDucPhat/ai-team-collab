"""Portable HTTP and lifecycle regressions; PostgreSQL locking needs CI."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.auth.models import User
from app.features.channels.models import Channel, ChannelMember
from app.features.messages.models import Message
from app.features.workspaces.models import Workspace, WorkspaceMember
from app.main import create_app

PDF = b"%PDF-1.7\nhello\n%%EOF"
ORIGIN = {"Origin": "http://testserver"}


@pytest.fixture
def setup(monkeypatch):
    from app.features.messages.attachment_models import Attachment
    from app.features.messages.attachment_store import AttachmentStore

    engine = create_engine(
        "sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
    )

    @event.listens_for(engine, "connect")
    def functions(db, _):
        db.execute("PRAGMA foreign_keys=ON")
        db.create_function("gen_random_uuid", 0, lambda: uuid.uuid4().hex)
        db.create_function(
            "clock_timestamp",
            0,
            lambda: datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S.%f"),
        )

    from app.features.notifications.models import MentionNotification

    # SQLite cannot parse Postgres JSONB casts. Restore the real default after
    # create_all so metadata comparison still matches the migration.
    mentions = Message.__table__.c.mentions
    mentions_default = mentions.server_default
    mentions.server_default = text("'[]'")
    try:
        Base.metadata.create_all(
            engine,
            tables=[
                User.__table__,
                Workspace.__table__,
                WorkspaceMember.__table__,
                Channel.__table__,
                ChannelMember.__table__,
                Message.__table__,
                MentionNotification.__table__,
                Attachment.__table__,
            ],
        )
    finally:
        mentions.server_default = mentions_default
    user, other, workspace, channel = [uuid.uuid4() for _ in range(4)]
    with Session(engine) as s:
        s.add_all(
            [
                User(
                    id=u,
                    email=f"{u}@example.com",
                    password_hash="x",
                    display_name="Test",
                )
                for u in [user, other]
            ]
        )
        s.flush()
        s.add(Workspace(id=workspace, name="Workspace", created_by=user))
        s.flush()
        s.add_all(
            [
                WorkspaceMember(
                    workspace_id=workspace,
                    user_id=u,
                    role="owner" if u == user else "member",
                )
                for u in [user, other]
            ]
        )
        s.add(
            Channel(
                id=channel,
                workspace_id=workspace,
                name="private",
                visibility="private",
                created_by=user,
                type="text",
            )
        )
        s.flush()
        s.add(ChannelMember(channel_id=channel, workspace_id=workspace, user_id=user))
        s.commit()
    data = {}

    def upload(self, public_id, content, resource_type, content_type):
        data[public_id] = content
        return "webp" if content_type == "image/webp" else ""

    monkeypatch.setattr(AttachmentStore, "__init__", lambda self: None)
    monkeypatch.setattr(AttachmentStore, "upload", upload)
    monkeypatch.setattr(
        AttachmentStore, "download", lambda self, public_id, *args: data[public_id]
    )
    monkeypatch.setattr(
        AttachmentStore,
        "destroy",
        lambda self, public_id, *args: data.pop(public_id, None),
    )
    app = create_app()
    who = [user]
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(who[0])

    def session():
        with Session(engine) as s:
            yield s

    app.dependency_overrides[get_session] = session
    with TestClient(app) as client:
        yield client, engine, who, (user, other, workspace, channel), data
    engine.dispose()


def base(ids):
    return f"/workspaces/{ids[2]}/channels/{ids[3]}/messages"


def upload(client, ids, token=None):
    return client.post(
        base(ids) + "/attachments",
        files={"file": ("report.pdf", PDF, "application/pdf")},
        data={"upload_request_id": str(token or uuid.uuid4())},
        headers=ORIGIN,
    )


def send(client, ids, files, token=None, text="", parent=""):
    return client.post(
        base(ids) + parent,
        json={
            "content": text,
            "client_request_id": str(token or uuid.uuid4()),
            "attachment_ids": files,
        },
        headers=ORIGIN,
    )


def test_file_only_message_retry_history_download(setup):
    client, _, _, ids, _ = setup
    token = uuid.uuid4()
    uploaded = upload(client, ids, token)
    assert uploaded.status_code == 201
    file = uploaded.json()
    assert upload(client, ids, token).json() == file
    request = uuid.uuid4()
    result = send(client, ids, [file["id"]], request)
    assert result.status_code == 201, result.text
    assert result.json()["attachments"] == [file]
    assert send(client, ids, [file["id"]], request).json() == result.json()
    assert send(client, ids, [file["id"]], request, text="changed").status_code == 409
    assert send(client, ids, [file["id"]]).status_code == 409
    assert client.get(base(ids)).json()["items"] == [result.json()]
    response = client.get(base(ids) + f"/attachments/{file['id']}/download")
    assert response.content == PDF
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["content-disposition"].startswith("attachment;")
    assert (
        client.delete(
            base(ids) + f"/attachments/{file['id']}", headers=ORIGIN
        ).status_code
        == 404
    )


def test_reply_and_revoked_membership(setup):
    client, engine, who, ids, _ = setup
    parent = send(client, ids, [], text="Thread").json()["id"]
    file = upload(client, ids).json()
    result = send(client, ids, [file["id"]], parent=f"/{parent}/replies")
    assert result.status_code == 201
    assert client.get(base(ids) + f"/{parent}/replies").json()["items"][0][
        "attachments"
    ] == [file]
    with Session(engine) as s:
        s.delete(s.get(ChannelMember, (ids[3], ids[2], ids[0])))
        s.commit()
    assert (
        client.get(base(ids) + f"/attachments/{file['id']}/download").status_code == 404
    )
    assert upload(client, ids).status_code == 404


def test_other_user_draft_access_and_claim_denied(setup):
    client, engine, who, ids, _ = setup
    file = upload(client, ids).json()
    who[0] = ids[1]
    assert (
        client.get(base(ids) + f"/attachments/{file['id']}/download").status_code == 404
    )
    assert send(client, ids, [file["id"]], text="steal").status_code == 404
    with Session(engine) as s:
        s.add(ChannelMember(channel_id=ids[3], workspace_id=ids[2], user_id=ids[1]))
        s.commit()
    assert (
        client.get(base(ids) + f"/attachments/{file['id']}/download").status_code == 404
    )
    assert send(client, ids, [file["id"]], text="steal").status_code == 409


def test_limits_and_csrf(setup):
    client, _, _, ids, _ = setup
    assert send(client, ids, []).status_code == 422
    assert send(client, ids, [str(uuid.uuid4())] * 6).status_code == 422
    assert send(client, ids, [str(uuid.uuid4())] * 2).status_code == 422
    result = client.post(
        base(ids) + "/attachments",
        files={"file": ("a.pdf", PDF)},
        data={"upload_request_id": str(uuid.uuid4())},
    )
    assert result.status_code == 403
    assert (
        client.post(
            base(ids) + "/attachments",
            files={"file": ("a.pdf", b"x" * 10_000_001)},
            data={"upload_request_id": str(uuid.uuid4())},
            headers=ORIGIN,
        ).status_code
        == 413
    )


def test_draft_delete_removes_provider_objects(setup):
    client, _, _, ids, data = setup
    file = upload(client, ids).json()
    assert len(data) == 1
    assert (
        client.delete(
            base(ids) + f"/attachments/{file['id']}", headers=ORIGIN
        ).status_code
        == 204
    )
    assert not data


def test_archive_blocks_download_and_upload(setup):
    client, engine, _, ids, _ = setup
    file = upload(client, ids).json()
    with Session(engine) as s:
        s.get(Channel, ids[3]).archived_at = datetime.now(UTC)
        s.commit()
    assert (
        client.get(base(ids) + f"/attachments/{file['id']}/download").status_code == 404
    )
    assert upload(client, ids).status_code == 404


def test_permission_revoked_while_provider_uploads_keeps_cleanup_record(
    setup, monkeypatch
):
    from app.features.messages.attachment_models import Attachment
    from app.features.messages.attachment_store import AttachmentStore

    client, engine, _, ids, data = setup
    original = AttachmentStore.upload

    def revoke(self, *args):
        result = original(self, *args)
        with Session(engine) as s:
            s.delete(s.get(ChannelMember, (ids[3], ids[2], ids[0])))
            s.commit()
        return result

    monkeypatch.setattr(AttachmentStore, "upload", revoke)
    assert upload(client, ids).status_code == 404
    assert len(data) == 1
    with Session(engine) as s:
        row = s.scalar(select(Attachment))
        assert row.state == "uploading"
        assert row.public_id in data


def test_permission_revoked_while_downloading_returns_no_file(setup, monkeypatch):
    from app.features.messages.attachment_store import AttachmentStore

    client, engine, _, ids, _ = setup
    file = upload(client, ids).json()

    def revoke(self, *args):
        with Session(engine) as s:
            s.delete(s.get(ChannelMember, (ids[3], ids[2], ids[0])))
            s.commit()
        return PDF

    monkeypatch.setattr(AttachmentStore, "download", revoke)
    result = client.get(base(ids) + f"/attachments/{file['id']}/download")
    assert result.status_code == 404
    assert PDF not in result.content


def test_expired_draft_cannot_be_claimed(setup):
    from app.features.messages.attachment_models import Attachment

    client, engine, _, ids, _ = setup
    file = upload(client, ids).json()
    with Session(engine) as s:
        s.get(Attachment, uuid.UUID(file["id"])).expires_at = datetime.now(
            UTC
        ) - timedelta(seconds=1)
        s.commit()
    assert send(client, ids, [file["id"]]).status_code == 409
    with Session(engine) as s:
        s.delete(s.get(Attachment, uuid.UUID(file["id"])))
        s.commit()
    assert send(client, ids, [file["id"]]).status_code == 409
    assert send(client, ids, [str(uuid.uuid4())]).status_code == 409


def test_non_posting_announcement_member_cannot_upload(setup):
    client, engine, _, ids, _ = setup
    with Session(engine) as s:
        s.get(Channel, ids[3]).type = "announcement"
        s.get(WorkspaceMember, (ids[2], ids[0])).role = "member"
        s.commit()
    assert upload(client, ids).status_code == 403


def test_slow_upload_body_times_out_and_releases_slot(setup, monkeypatch):
    import asyncio

    import httpx

    from app.features.messages import attachment_router

    client, _, _, ids, _ = setup
    monkeypatch.setattr(attachment_router, "BODY_TIMEOUT_SECONDS", 0.01, raising=False)

    async def run():
        async def slow_body():
            yield b"--boundary\r\n"
            await asyncio.sleep(0.05)
            yield b"end"

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=client.app), base_url="http://testserver"
        ) as async_client:
            return await async_client.post(
                base(ids) + "/attachments",
                content=slow_body(),
                headers={
                    **ORIGIN,
                    "Content-Type": "multipart/form-data; boundary=boundary",
                },
            )

    assert asyncio.run(run()).status_code == 408
    assert attachment_router.slots.acquire(blocking=False)
    attachment_router.slots.release()


def test_pending_quota_ignores_expired_and_deleting_drafts(setup):
    from app.features.messages.attachment_models import Attachment

    client, engine, _, ids, _ = setup
    for _ in range(20):
        assert upload(client, ids).status_code == 201
    assert upload(client, ids).status_code == 429
    with Session(engine) as s:
        rows = list(s.scalars(select(Attachment)))
        for row in rows[:10]:
            row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        for row in rows[10:11]:
            row.state = "deleting"
        s.commit()
    assert upload(client, ids).status_code == 201


def test_missing_storage_configuration_creates_no_draft(setup, monkeypatch):
    from fastapi import HTTPException

    from app.features.messages.attachment_models import Attachment
    from app.features.messages.attachment_store import AttachmentStore

    client, engine, _, ids, _ = setup

    def unconfigured(self):
        raise HTTPException(503, "File storage is not configured.")

    monkeypatch.setattr(AttachmentStore, "__init__", unconfigured)
    assert upload(client, ids).status_code == 503
    with Session(engine) as s:
        assert s.scalar(select(Attachment)) is None


def test_expiry_compares_aware_times_in_any_zone():
    from datetime import timezone

    from app.features.messages.attachment_models import Attachment
    from app.features.messages.attachment_service import expired

    new_york = timezone(timedelta(hours=-5))
    soon = datetime.now(UTC) + timedelta(hours=1)
    assert not expired(Attachment(expires_at=soon.astimezone(new_york)))
    assert expired(
        Attachment(expires_at=soon.astimezone(new_york) - timedelta(hours=2))
    )
    assert not expired(Attachment(expires_at=soon.replace(tzinfo=None)))


def slot_is_free():
    from app.features.messages import attachment_router

    if not attachment_router.slots.acquire(blocking=False):
        return False
    attachment_router.slots.release()
    return True


def test_download_holds_the_file_slot_until_the_body_is_sent(setup, monkeypatch):
    import asyncio

    from app.features.messages import attachment_router, attachment_service

    monkeypatch.setattr(
        attachment_service,
        "download_attachment",
        lambda *args: (PDF, "report.pdf", "application/pdf"),
    )
    response = attachment_router.deliver(None, None, None, None, None, False)
    free_before_send = slot_is_free()
    free_during_send = []

    async def send(message):
        if message["type"] == "http.response.body":
            free_during_send.append(slot_is_free())

    async def receive():
        return {"type": "http.disconnect"}

    asyncio.run(response({"type": "http", "method": "GET"}, receive, send))
    assert (free_before_send, free_during_send) == (False, [False])
    assert slot_is_free()


def test_failed_download_releases_the_file_slot(setup, monkeypatch):
    from fastapi import HTTPException

    from app.features.messages import attachment_router, attachment_service

    def missing(*args):
        raise HTTPException(404, "Attachment not found.")

    monkeypatch.setattr(attachment_service, "download_attachment", missing)
    with pytest.raises(HTTPException):
        attachment_router.deliver(None, None, None, None, None, False)
    assert slot_is_free()
