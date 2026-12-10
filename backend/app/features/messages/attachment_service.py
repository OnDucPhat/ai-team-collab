import hashlib
from datetime import UTC, datetime, timedelta
from pathlib import PurePosixPath
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import func, select, update

from app.features.channels.service import can_manage, require_channel, transaction
from app.features.messages.attachment_files import ValidatedAttachment
from app.features.messages.attachment_models import Attachment
from app.features.messages.attachment_schemas import AttachmentResponse
from app.features.messages.attachment_store import AttachmentStore
from app.features.messages.models import Message


def metadata(asset: Attachment) -> AttachmentResponse:
    return AttachmentResponse(
        id=asset.id,
        filename=asset.filename,
        content_type=asset.content_type,
        size=asset.size,
        has_preview=asset.preview_size > 0,
    )


def expired(asset: Attachment) -> bool:
    expires_at = asset.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    return expires_at <= datetime.now(UTC)


def authorize(session, workspace_id, channel_id, user_id, *, posting=False):
    channel, role = require_channel(
        session, workspace_id, channel_id, user_id, require_membership=True
    )
    if posting and channel.type == "announcement" and not can_manage(role):
        raise HTTPException(403, "Only workspace admins and owners can post here.")


def upload_attachment(
    session, workspace_id, channel_id, user_id, token: UUID, file: ValidatedAttachment
):
    digest = hashlib.sha256(file.data).hexdigest()
    store = AttachmentStore()
    with transaction(session):
        authorize(session, workspace_id, channel_id, user_id, posting=True)
        previous = session.scalar(
            select(Attachment)
            .where(
                Attachment.channel_id == channel_id,
                Attachment.owner_id == user_id,
                Attachment.upload_request_id == token,
            )
            .with_for_update()
        )
        if previous:
            if previous.digest != digest or previous.filename != file.filename:
                raise HTTPException(
                    409, "This upload request already used a different file."
                )
            if previous.state not in {"ready", "attached"} or (
                previous.state == "ready" and expired(previous)
            ):
                raise HTTPException(
                    409, "Upload is not ready. Remove it and choose the file again."
                )
            return metadata(previous)
        count = session.scalar(
            select(func.count())
            .select_from(Attachment)
            .where(
                Attachment.owner_id == user_id,
                Attachment.state.in_(["uploading", "ready"]),
                Attachment.expires_at > datetime.now(UTC),
            )
        )
        if count >= 20:
            raise HTTPException(
                429, "Too many pending files. Remove unused drafts first."
            )
        asset_id = uuid4()
        suffix = PurePosixPath(file.filename).suffix.lower()
        resource_type = "image" if file.preview is not None else "raw"
        asset = Attachment(
            id=asset_id,
            channel_id=channel_id,
            owner_id=user_id,
            upload_request_id=token,
            digest=digest,
            filename=file.filename,
            content_type=file.content_type,
            size=file.size,
            public_id=f"ai-team-collab/attachments/{asset_id.hex}"
            + (suffix if resource_type == "raw" else ""),
            resource_type=resource_type,
            file_format="",
            preview_size=len(file.preview or b""),
            state="uploading",
            expires_at=datetime.now(UTC) + timedelta(hours=24),
        )
        session.add(asset)
        original_id = asset.public_id
    # The durable uploading row is also the cleanup record after a timeout/crash.
    file_format = store.upload(original_id, file.data, resource_type, file.content_type)
    if file.preview:
        store.upload(original_id + "_preview", file.preview, "image", "image/webp")
    with transaction(session):
        authorize(session, workspace_id, channel_id, user_id, posting=True)
        asset = session.scalar(
            select(Attachment).where(Attachment.id == asset_id).with_for_update()
        )
        if asset is None or asset.state != "uploading" or expired(asset):
            raise HTTPException(409, "Upload expired. Please choose the file again.")
        asset.file_format = file_format
        asset.state = "ready"
        return metadata(asset)


def claim(session, channel_id, user_id, message_id, attachment_ids):
    for position, asset_id in enumerate(attachment_ids):
        asset = session.scalar(
            select(Attachment).where(Attachment.id == asset_id).with_for_update()
        )
        if (
            asset is None
            or asset.channel_id != channel_id
            or asset.owner_id != user_id
            or asset.state != "ready"
            or expired(asset)
        ):
            # One answer for every case, so a client cannot probe other drafts and
            # can tell a stale file apart from a lost channel (404).
            raise HTTPException(
                409,
                "A file is no longer available. Remove it and attach it again.",
            )
        asset.message_id = message_id
        asset.position = position
        asset.state = "attached"
    session.flush()


def retire(session, message_id):
    session.execute(
        update(Attachment)
        .where(Attachment.message_id == message_id, Attachment.state == "attached")
        .values(state="deleting")
    )


def attached_ids(session, message_id):
    return list(
        session.scalars(
            select(Attachment.id)
            .where(Attachment.message_id == message_id, Attachment.state == "attached")
            .order_by(Attachment.position)
        )
    )


def enrich(session, result):
    # One query for all history/search/context items, including the thread parent.
    messages = list(result.items) if hasattr(result, "items") else [result]
    if getattr(result, "parent", None):
        messages.append(result.parent)
    mapping = {
        message.id: message for message in messages if message.deleted_at is None
    }
    for row in (
        session.scalars(
            select(Attachment)
            .where(Attachment.message_id.in_(mapping), Attachment.state == "attached")
            .order_by(Attachment.position)
        )
        if mapping
        else []
    ):
        mapping[row.message_id].attachments.append(metadata(row))
    return result


def require_asset(session, workspace_id, channel_id, user_id, asset_id, *, draft=False):
    authorize(session, workspace_id, channel_id, user_id)
    asset = session.scalar(
        select(Attachment).where(Attachment.id == asset_id).with_for_update()
    )
    if asset is None or asset.channel_id != channel_id:
        raise HTTPException(404, "Attachment not found.")
    if draft:
        if asset.owner_id != user_id or asset.state == "attached":
            raise HTTPException(404, "Attachment not found.")
    elif asset.state != "attached" and not (
        asset.owner_id == user_id and asset.state == "ready" and not expired(asset)
    ):
        raise HTTPException(404, "Attachment not found.")
    # The previous release deletes messages without retiring their files.
    if asset.state == "attached" and not session.scalar(
        select(Message.id).where(
            Message.id == asset.message_id, Message.deleted_at.is_(None)
        )
    ):
        raise HTTPException(404, "Attachment not found.")
    return asset


def download_attachment(
    session, workspace_id, channel_id, user_id, asset_id, preview=False
):
    with transaction(session):
        asset = require_asset(session, workspace_id, channel_id, user_id, asset_id)
        if preview and not asset.preview_size:
            raise HTTPException(404, "Preview not found.")
        args = (
            asset.public_id + ("_preview" if preview else ""),
            "image" if preview else asset.resource_type,
            "webp" if preview else asset.file_format,
            asset.preview_size if preview else asset.size,
        )
        filename, content_type = (
            asset.filename,
            "image/webp" if preview else asset.content_type,
        )
    data = AttachmentStore().download(*args)
    with transaction(session):
        require_asset(session, workspace_id, channel_id, user_id, asset_id)
    return data, filename, content_type


def destroy_assets(store, public_id, resource_type, has_preview):
    store.destroy(public_id, resource_type)
    if has_preview:
        store.destroy(public_id + "_preview", "image")


def remove_draft(session, workspace_id, channel_id, user_id, asset_id):
    with transaction(session):
        asset = require_asset(
            session, workspace_id, channel_id, user_id, asset_id, draft=True
        )
        # Uploading rows may still have a provider request in flight; retain until TTL.
        if asset.state == "uploading" and not expired(asset):
            raise HTTPException(
                409, "Upload outcome is pending. It will expire automatically."
            )
        asset.state = "deleting"
        args = (asset.public_id, asset.resource_type, bool(asset.preview_size))
    destroy_assets(AttachmentStore(), *args)
    with transaction(session):
        asset = session.get(Attachment, asset_id)
        if asset and asset.state == "deleting":
            session.delete(asset)


def with_files(function):
    from functools import wraps

    @wraps(function)
    def wrapped(session, *args, **kwargs):
        result = function(session, *args, **kwargs)
        # Read-only and after the write commits: it adds file metadata to the
        # response and never changes a claim.
        with transaction(session):
            enrich(session, result[0] if isinstance(result, tuple) else result)
        return result

    return wrapped
