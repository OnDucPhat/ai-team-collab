"""Run with the disposable PostgreSQL TEST_DATABASE_URL, never production."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid4

import pytest
import test_channels
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session
from test_channels import ORIGIN, make_channel, requires_database

from app.core.database import get_engine
from app.features.messages.attachment_models import Attachment
from app.features.messages.attachment_store import AttachmentStore
from app.features.messages.models import Message
from app.features.messages.schemas import SendMessageRequest
from app.features.messages.service import send_message
from app.features.workspaces.models import Workspace

channel_client = test_channels.channel_client


@pytest.fixture
def attachment_channel_client(channel_client):
    try:
        yield channel_client
    finally:
        with Session(get_engine()) as session:
            session.delete(session.get(Workspace, channel_client[3]))
            session.commit()


@requires_database
def test_concurrent_attachment_claim_retry_is_atomic(
    attachment_channel_client, monkeypatch
):
    client, _, ids, workspace = attachment_channel_client
    channel = make_channel(client, workspace)
    path = f"/workspaces/{workspace}/channels/{channel['id']}/messages"
    monkeypatch.setattr(AttachmentStore, "__init__", lambda self: None)
    monkeypatch.setattr(AttachmentStore, "upload", lambda *args: "")
    uploaded = client.post(
        path + "/attachments",
        headers=ORIGIN,
        files={"file": ("a.pdf", b"%PDF-1.7\n%%EOF")},
        data={"upload_request_id": str(uuid4())},
    )
    assert uploaded.status_code == 201
    file_id = UUID(uploaded.json()["id"])
    body = SendMessageRequest(
        content="", client_request_id=uuid4(), attachment_ids=[file_id]
    )
    barrier = Barrier(2)

    def send(_):
        with Session(get_engine()) as session:
            barrier.wait(timeout=5)
            return send_message(
                session, workspace, UUID(channel["id"]), ids["alice"], body
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = list(pool.map(send, range(2)))
    assert first[0] == second[0]
    assert sorted([first[1], second[1]]) == [False, True]
    with Session(get_engine()) as session:
        assert session.scalar(select(func.count()).select_from(Message)) == 1
        assert session.get(Attachment, file_id).message_id == first[0].id
        assert session.scalar(
            text(
                "SELECT relrowsecurity FROM pg_class "
                "WHERE relname='message_attachments'"
            )
        )
