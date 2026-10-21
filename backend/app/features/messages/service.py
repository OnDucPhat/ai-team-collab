from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, tuple_
from sqlalchemy.orm import Session

from app.features.auth.models import User
from app.features.channels.service import require_channel, transaction
from app.features.messages.models import Message
from app.features.messages.schemas import (
    MessagePage,
    MessageResponse,
    SendMessageRequest,
)


def response(message: Message, author_name: str) -> MessageResponse:
    return MessageResponse(
        id=message.id,
        channel_id=message.channel_id,
        author_id=message.author_id,
        author_name=author_name,
        content=message.content,
        created_at=message.created_at,
    )


def send_message(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    body: SendMessageRequest,
) -> tuple[MessageResponse, bool]:
    with transaction(session):
        # The shared workspace/channel locks serialize sends with permission and
        # archive changes, and make a retried request safe under concurrency.
        require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        message = session.scalar(
            select(Message).where(
                Message.channel_id == channel_id,
                Message.author_id == user_id,
                Message.client_request_id == body.client_request_id,
            )
        )
        created = message is None
        if message is not None and message.content != body.content:
            raise HTTPException(409, "This request already sent different text.")
        if message is None:
            message = Message(
                channel_id=channel_id,
                author_id=user_id,
                client_request_id=body.client_request_id,
                content=body.content,
            )
            session.add(message)
            session.flush()
        name = session.scalar(select(User.display_name).where(User.id == user_id))
        return response(message, name), created


def list_messages(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    before: UUID | None,
    limit: int,
) -> MessagePage:
    with transaction(session):
        require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        query = (
            select(Message, User.display_name)
            .join(User, User.id == Message.author_id)
            .where(Message.channel_id == channel_id)
        )
        if before is not None:
            cursor = session.scalar(
                select(Message).where(
                    Message.id == before, Message.channel_id == channel_id
                )
            )
            if cursor is None:
                raise HTTPException(404, "Message cursor not found.")
            query = query.where(
                tuple_(Message.created_at, Message.id) < (cursor.created_at, cursor.id)
            )
        rows = session.execute(
            query.order_by(Message.created_at.desc(), Message.id.desc()).limit(
                limit + 1
            )
        ).all()
        items = [response(message, name) for message, name in reversed(rows[:limit])]
        return MessagePage(
            items=items, next_before=items[0].id if len(rows) > limit else None
        )
