from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select, tuple_
from sqlalchemy.orm import Session

from app.features.auth.models import User
from app.features.channels.models import Channel, ChannelMember
from app.features.channels.service import transaction
from app.features.messages.models import Message
from app.features.notifications.models import MentionNotification
from app.features.notifications.schemas import (
    MentionNotificationResponse,
    NotificationPage,
)
from app.features.workspaces.authorization import require_workspace_role


def inbox_query(workspace_id: UUID, user_id: UUID):
    return (
        select(
            MentionNotification,
            Message,
            User.display_name,
            Channel.name,
            Channel.conversation_type,
        )
        .join(Message, Message.id == MentionNotification.message_id)
        .join(Channel, Channel.id == Message.channel_id)
        .join(User, User.id == Message.author_id)
        .join(
            ChannelMember,
            (ChannelMember.channel_id == Channel.id)
            & (ChannelMember.workspace_id == workspace_id)
            & (ChannelMember.user_id == user_id),
        )
        .where(
            MentionNotification.recipient_id == user_id,
            Channel.workspace_id == workspace_id,
            Channel.archived_at.is_(None),
            Message.deleted_at.is_(None),
        )
    )


def response(row) -> MentionNotificationResponse:
    notification, message, author_name, channel_name, conversation_type = row
    return MentionNotificationResponse(
        id=notification.id,
        message_id=message.id,
        channel_id=message.channel_id,
        channel_name=channel_name,
        conversation_type=conversation_type,
        parent_message_id=message.parent_message_id,
        author_name=author_name,
        content=message.content,
        created_at=notification.created_at,
        read_at=notification.read_at,
    )


def list_notifications(
    session: Session, workspace_id: UUID, user_id: UUID, before: UUID | None, limit: int
) -> NotificationPage:
    with transaction(session):
        require_workspace_role(session, workspace_id, user_id, "member")
        query = inbox_query(workspace_id, user_id)
        unread = session.scalar(
            query.with_only_columns(func.count()).where(
                MentionNotification.read_at.is_(None)
            )
        )
        if before is not None:
            cursor = session.execute(
                query.where(MentionNotification.id == before)
            ).first()
            if cursor is None:
                raise HTTPException(404, "Notification cursor not found.")
            query = query.where(
                tuple_(MentionNotification.created_at, MentionNotification.id)
                < (cursor[0].created_at, cursor[0].id)
            )
        rows = session.execute(
            query.order_by(
                MentionNotification.created_at.desc(), MentionNotification.id.desc()
            ).limit(limit + 1)
        ).all()
        return NotificationPage(
            items=[response(row) for row in rows[:limit]],
            next_before=rows[limit - 1][0].id if len(rows) > limit else None,
            unread_count=unread,
        )


def mark_read(
    session: Session, workspace_id: UUID, user_id: UUID, notification_id: UUID
):
    with transaction(session):
        require_workspace_role(session, workspace_id, user_id, "member")
        row = session.execute(
            inbox_query(workspace_id, user_id)
            .where(MentionNotification.id == notification_id)
            .with_for_update(of=MentionNotification)
        ).first()
        if row is None:
            raise HTTPException(404, "Notification not found.")
        if row[0].read_at is None:
            row[0].read_at = datetime.now(UTC)
        return response(row)
