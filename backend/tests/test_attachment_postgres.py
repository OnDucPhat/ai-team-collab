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


@pytest.fixture
def file_channel(attachment_channel_client, monkeypatch):
    client, _, ids, workspace = attachment_channel_client
    channel = make_channel(client, workspace)
    path = f"/workspaces/{workspace}/channels/{channel['id']}/messages"
    stored = {}

    def upload(self, public_id, data, *args):
        stored[public_id] = data
        return ""

    monkeypatch.setattr(AttachmentStore, "__init__", lambda self: None)
    monkeypatch.setattr(AttachmentStore, "upload", upload)
    monkeypatch.setattr(
        AttachmentStore, "download", lambda self, public_id, *args: stored[public_id]
    )
    monkeypatch.setattr(
        AttachmentStore,
        "destroy",
        lambda self, public_id, *args: stored.pop(public_id, None),
    )

    def attach(text="", parent=""):
        file = client.post(
            path + "/attachments",
            headers=ORIGIN,
            files={"file": ("a.pdf", b"%PDF-1.7\n%%EOF")},
            data={"upload_request_id": str(uuid4())},
        ).json()
        message = client.post(
            path + parent,
            json={
                "content": text,
                "client_request_id": str(uuid4()),
                "attachment_ids": [file["id"]],
            },
            headers=ORIGIN,
        )
        assert message.status_code == 201, message.text
        return file, message.json()

    def reply(parent_id):
        response = client.post(
            f"{path}/{parent_id}/replies",
            json={"content": "Reply", "client_request_id": str(uuid4())},
            headers=ORIGIN,
        )
        assert response.status_code == 201, response.text

    return client, path, stored, attach, reply


@requires_database
def test_deleting_a_message_retires_its_files(file_channel):
    from app.features.messages.attachment_cleanup import cleanup

    client, path, stored, attach, reply = file_channel
    file, parent = attach("With file")
    reply(parent["id"])
    download = f"{path}/attachments/{file['id']}/download"
    assert client.get(download).status_code == 200
    assert client.delete(f"{path}/{parent['id']}", headers=ORIGIN).status_code == 204
    assert client.get(download).status_code == 404
    placeholder = client.get(path).json()["items"][0]
    assert (placeholder["id"], placeholder["attachments"]) == (parent["id"], [])
    assert placeholder["deleted_at"] is not None
    thread = client.get(f"{path}/{parent['id']}/replies").json()
    assert thread["parent"]["attachments"] == []
    with Session(get_engine()) as session:
        assert session.get(Attachment, UUID(file["id"])).state == "deleting"
        assert cleanup(session, apply=True) == 1
    assert not stored


@requires_database
def test_deleting_a_mentioned_file_message_clears_inbox_and_files(
    file_channel, attachment_channel_client
):
    from test_channels import act_as
    from test_mentions import join

    client, path, _, _, _ = file_channel
    _, app, ids, workspace = attachment_channel_client
    channel_id = path.split("/channels/")[1].split("/messages")[0]
    join(client, workspace, channel_id, ids["carol"])
    inbox = f"/workspaces/{workspace}/notifications"
    file = client.post(
        path + "/attachments",
        headers=ORIGIN,
        files={"file": ("a.pdf", b"%PDF-1.7\n%%EOF")},
        data={"upload_request_id": str(uuid4())},
    ).json()
    sent = client.post(
        path,
        json={
            "content": "Hi @Carol",
            "client_request_id": str(uuid4()),
            "attachment_ids": [file["id"]],
            "mentions": [{"user_id": str(ids["carol"]), "start": 3, "end": 9}],
        },
        headers=ORIGIN,
    )
    assert sent.status_code == 201, sent.text
    act_as(app, ids["carol"])
    assert client.get(inbox).json()["unread_count"] == 1
    act_as(app, ids["alice"])
    deleted = client.delete(f"{path}/{sent.json()['id']}", headers=ORIGIN)
    assert deleted.status_code == 204
    act_as(app, ids["carol"])
    assert client.get(inbox).json()["unread_count"] == 0
    assert client.get(f"{path}/attachments/{file['id']}/download").status_code == 404
    with Session(get_engine()) as session:
        assert session.get(Attachment, UUID(file["id"])).state == "deleting"
    with get_engine().connect() as connection:
        assert (
            connection.scalar(
                text("SELECT count(*) FROM mention_notifications WHERE message_id=:m"),
                {"m": sent.json()["id"]},
            )
            == 0
        )
        assert (
            connection.scalar(
                text("SELECT mentions FROM messages WHERE id=:m"),
                {"m": sent.json()["id"]},
            )
            == []
        )


@requires_database
def test_files_of_a_message_deleted_by_the_previous_app_stay_hidden(file_channel):
    from app.features.messages.attachment_cleanup import cleanup

    client, path, stored, attach, reply = file_channel
    file, message = attach("With file")
    reply(message["id"])
    with get_engine().begin() as connection:
        # The previous release erases the text but knows nothing about files.
        connection.execute(
            text("UPDATE messages SET content='', deleted_at=now() WHERE id=:id"),
            {"id": message["id"]},
        )
    assert client.get(f"{path}/attachments/{file['id']}/download").status_code == 404
    assert client.get(path).json()["items"][0]["attachments"] == []
    with Session(get_engine()) as session:
        assert session.get(Attachment, UUID(file["id"])).state == "attached"
        assert cleanup(session, apply=True) == 1
    assert not stored


@requires_database
def test_editing_a_file_message_keeps_its_files_and_may_clear_text(file_channel):
    client, path, _, attach, _ = file_channel
    file, message = attach()
    url = f"{path}/{message['id']}"
    edited = client.patch(url, json={"content": "Now with text"}, headers=ORIGIN)
    assert edited.status_code == 200, edited.text
    assert edited.json()["attachments"] == [file]
    cleared = client.patch(url, json={"content": ""}, headers=ORIGIN)
    assert cleared.status_code == 200, cleared.text
    assert (cleared.json()["content"], cleared.json()["attachments"]) == ("", [file])
    assert cleared.json()["edited_at"] is not None
    assert client.get(path).json()["items"][0]["attachments"] == [file]


@requires_database
@pytest.mark.parametrize("content", ["", " \n\t"])
def test_text_only_message_cannot_be_edited_blank(file_channel, content):
    client, path, *_ = file_channel
    message = client.post(
        path,
        json={"content": "Only text", "client_request_id": str(uuid4())},
        headers=ORIGIN,
    ).json()
    response = client.patch(
        f"{path}/{message['id']}", json={"content": content}, headers=ORIGIN
    )
    assert response.status_code == 422
    assert client.get(path).json()["items"][0]["content"] == "Only text"
