from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select, tuple_, update
from sqlalchemy.orm import Session

from app.features.auth.models import User
from app.features.channels.models import Channel, ChannelMember
from app.features.channels.service import transaction
from app.features.messages.models import Message
from app.features.notifications.models import Notification
from app.features.notifications.schemas import (
    NotificationPage,
    NotificationResponse,
)
from app.features.workspaces.models import WorkspaceMember

PREVIEW_LENGTH = 140


def preview_of(content: str) -> str:
    return content[:PREVIEW_LENGTH]


def _accessible(user_id: UUID):
    """Restrict notifications to channels the recipient can currently read.

    Access can be revoked after a mention is stored, so the feed re-checks it on
    every read instead of trusting the row: the recipient must still be a member
    of the workspace, and of the channel when it is private. This keeps the feed
    and unread count from leaking a preview the messages API would now deny.
    """
    workspace_member = (
        select(WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id == Notification.workspace_id,
            WorkspaceMember.user_id == user_id,
        )
        .correlate(Notification)
        .exists()
    )
    channel_member = (
        select(ChannelMember.user_id)
        .where(
            ChannelMember.channel_id == Notification.channel_id,
            ChannelMember.user_id == user_id,
        )
        .correlate(Notification)
        .exists()
    )
    public_channel = (
        select(Channel.id)
        .where(
            Channel.id == Notification.channel_id,
            Channel.visibility != "private",
        )
        .correlate(Notification)
        .exists()
    )
    return and_(workspace_member, or_(public_channel, channel_member))


def persist_mentions(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    actor_id: UUID,
    message_id: UUID,
    mentions: list[UUID],
) -> list[tuple[UUID, dict]]:
    """Store mention notifications in the caller's transaction and return the
    (recipient, realtime payload) pairs to deliver after commit.

    The caller must already hold a transaction so the notifications commit with
    the message; realtime delivery is best effort and never loses a stored row.
    Mentions that are not workspace members, or not members of a private channel,
    are ignored so a mention cannot notify someone who cannot open the message.
    """
    recipients = [uid for uid in dict.fromkeys(mentions) if uid != actor_id]
    if not recipients:
        return []
    channel = session.get(Channel, channel_id)
    if channel is None:
        return []
    allowed = set(
        session.scalars(
            select(WorkspaceMember.user_id).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id.in_(recipients),
            )
        )
    )
    if channel.visibility == "private":
        members = set(
            session.scalars(
                select(ChannelMember.user_id).where(
                    ChannelMember.channel_id == channel_id,
                    ChannelMember.user_id.in_(recipients),
                )
            )
        )
        allowed &= members
    ordered = [uid for uid in recipients if uid in allowed]
    if not ordered:
        return []
    rows = [
        Notification(
            user_id=uid,
            actor_id=actor_id,
            workspace_id=workspace_id,
            channel_id=channel_id,
            message_id=message_id,
            type="mention",
        )
        for uid in ordered
    ]
    session.add_all(rows)
    session.flush()
    for row in rows:
        session.refresh(row)
    actor_name = session.scalar(select(User.display_name).where(User.id == actor_id))
    message = session.get(Message, message_id)
    preview = preview_of(message.content if message else "")
    return [
        (
            row.user_id,
            NotificationResponse(
                id=row.id,
                type="mention",
                workspace_id=workspace_id,
                channel_id=channel_id,
                message_id=message_id,
                actor_id=actor_id,
                actor_name=actor_name,
                channel_name=channel.name,
                preview=preview,
                created_at=row.created_at,
                read_at=None,
            ).model_dump(mode="json"),
        )
        for row in rows
    ]


def list_notifications(
    session: Session, user_id: UUID, before: UUID | None, limit: int
) -> NotificationPage:
    with transaction(session):
        query = (
            select(Notification, User.display_name, Channel.name, Message.content)
            .join(User, User.id == Notification.actor_id)
            .join(Channel, Channel.id == Notification.channel_id)
            .join(Message, Message.id == Notification.message_id)
            .where(Notification.user_id == user_id, _accessible(user_id))
        )
        if before is not None:
            cursor = session.get(Notification, before)
            if cursor is None or cursor.user_id != user_id:
                raise HTTPException(404, "Notification cursor not found.")
            query = query.where(
                tuple_(Notification.created_at, Notification.id)
                < (cursor.created_at, cursor.id)
            )
        rows = session.execute(
            query.order_by(
                Notification.created_at.desc(), Notification.id.desc()
            ).limit(limit + 1)
        ).all()
        page = rows[:limit]
        items = [
            NotificationResponse(
                id=row.id,
                type=row.type,
                workspace_id=row.workspace_id,
                channel_id=row.channel_id,
                message_id=row.message_id,
                actor_id=row.actor_id,
                actor_name=actor_name,
                channel_name=channel_name,
                preview=preview_of(content),
                created_at=row.created_at,
                read_at=row.read_at,
            )
            for row, actor_name, channel_name, content in page
        ]
        return NotificationPage(
            items=items,
            next_before=page[-1][0].id if len(rows) > limit else None,
            unread_count=count_unread(session, user_id),
        )


def count_unread(session: Session, user_id: UUID) -> int:
    return session.scalar(
        select(func.count())
        .select_from(Notification)
        .where(
            Notification.user_id == user_id,
            Notification.read_at.is_(None),
            _accessible(user_id),
        )
    )


def unread_count(session: Session, user_id: UUID) -> int:
    with transaction(session):
        return count_unread(session, user_id)


def mark_read(session: Session, user_id: UUID, notification_id: UUID) -> None:
    with transaction(session):
        notification = session.get(Notification, notification_id)
        if notification is None or notification.user_id != user_id:
            raise HTTPException(404, "Notification not found.")
        if notification.read_at is None:
            notification.read_at = datetime.now(UTC)


def mark_all_read(session: Session, user_id: UUID) -> None:
    with transaction(session):
        session.execute(
            update(Notification)
            .where(
                Notification.user_id == user_id,
                Notification.read_at.is_(None),
            )
            .values(read_at=datetime.now(UTC))
        )
