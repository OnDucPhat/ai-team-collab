import uuid
from datetime import UTC, datetime, timedelta

import test_attachments
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_attachments import send, upload

from app.features.channels.models import Channel
from app.features.messages.attachment_models import Attachment
from app.features.messages.attachment_store import AttachmentStore

setup = test_attachments.setup


def test_cleanup_expires_drafts_but_preserves_attached(setup):
    from app.features.messages.attachment_cleanup import cleanup

    client, engine, _, ids, data = setup
    draft, attached = [upload(client, ids).json() for _ in range(2)]
    assert send(client, ids, [attached["id"]]).status_code == 201
    with Session(engine) as s:
        for asset in s.scalars(select(Attachment)):
            asset.expires_at = datetime.now(UTC) - timedelta(days=1)
        s.commit()
        assert cleanup(s, apply=False) == 1
        assert len(data) == 2
        assert cleanup(s, apply=True) == 1
        assert s.get(Attachment, uuid.UUID(draft["id"])) is None
        assert s.get(Attachment, uuid.UUID(attached["id"])) is not None
    assert len(data) == 1


def test_cleanup_retains_retry_record_on_provider_failure(setup, monkeypatch):
    from app.features.messages.attachment_cleanup import cleanup

    client, engine, _, ids, data = setup
    upload(client, ids)
    with Session(engine) as s:
        s.scalar(select(Attachment)).expires_at = datetime.now(UTC) - timedelta(days=1)
        s.commit()
        original = AttachmentStore.destroy

        def fail(*args):
            raise RuntimeError("offline")

        monkeypatch.setattr(AttachmentStore, "destroy", fail)
        assert cleanup(s, apply=True) == 0
        assert s.scalar(select(Attachment)).state == "deleting"
        monkeypatch.setattr(AttachmentStore, "destroy", original)
        assert cleanup(s, apply=True) == 1
    assert not data


def test_channel_deletion_preserves_cleanup_references(setup):
    from app.features.messages.attachment_cleanup import cleanup

    client, engine, _, ids, data = setup
    file = upload(client, ids).json()
    send(client, ids, [file["id"]])
    with Session(engine) as s:
        s.delete(s.get(Channel, ids[3]))
        s.commit()
        row = s.scalar(select(Attachment))
        assert row.channel_id is None
        assert row.public_id in data
        assert cleanup(s, apply=True) == 1
    assert not data


def test_cleanup_command_fails_when_a_deletion_is_deferred(setup, monkeypatch):
    import pytest

    from app.features.messages import attachment_cleanup

    client, engine, _, ids, _ = setup
    upload(client, ids)
    with Session(engine) as s:
        s.scalar(select(Attachment)).expires_at = datetime.now(UTC) - timedelta(days=1)
        s.commit()

    def fail(*args):
        raise RuntimeError("offline")

    monkeypatch.setattr(AttachmentStore, "destroy", fail)
    monkeypatch.setattr(attachment_cleanup, "get_engine", lambda: engine)
    monkeypatch.setattr("sys.argv", ["cleanup", "--apply"])
    with pytest.raises(SystemExit) as exit_:
        attachment_cleanup.main()
    assert exit_.value.code == 1
