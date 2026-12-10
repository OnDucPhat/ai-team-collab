from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, exists, func, select, tuple_
from sqlalchemy.orm import Session, aliased

from app.features.auth.models import User
from app.features.channels.service import can_manage, require_channel, transaction
from app.features.messages.attachment_service import (
    attached_ids,
    claim,
    retire,
    with_files,
)
from app.features.messages.mentions_service import surviving_mentions, validate_mentions
from app.features.messages.models import Message
from app.features.messages.reactions_models import MessageReaction
from app.features.messages.schemas import (
    EditMessageRequest,
    MessageMatch,
    MessagePage,
    MessageResponse,
    MessageSearchPage,
    ReplyPage,
    SendMessageRequest,
)
from app.features.notifications.models import MentionNotification
from app.features.workspaces.models import WorkspaceMember

LIVE = Message.deleted_at.is_(None)
_Reply = aliased(Message)
# A deleted thread parent stays as a placeholder only while a live reply needs it.
VISIBLE = LIVE | exists().where(
    _Reply.parent_message_id == Message.id, _Reply.deleted_at.is_(None)
)


def reply_count(parent_id):
    return select(func.count()).where(Message.parent_message_id == parent_id, LIVE)


def reply_counts(session: Session, parent_ids: list[UUID]) -> dict[UUID, int]:
    if not parent_ids:
        return {}
    return dict(
        session.execute(
            select(Message.parent_message_id, func.count())
            .where(Message.parent_message_id.in_(parent_ids), LIVE)
            .group_by(Message.parent_message_id)
        ).all()
    )


def response(
    message: Message,
    author_name: str,
    reply_count: int = 0,
    author_role: str | None = None,
) -> MessageResponse:
    return MessageResponse(
        id=message.id,
        channel_id=message.channel_id,
        author_id=message.author_id,
        author_name=author_name,
        author_role=author_role,
        content=message.content,
        mentions=message.mentions,
        created_at=message.created_at,
        edited_at=message.edited_at,
        deleted_at=message.deleted_at,
        parent_message_id=message.parent_message_id,
        reply_count=reply_count,
    )


@with_files
def send_message(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    body: SendMessageRequest,
    parent_message_id: UUID | None = None,
) -> tuple[MessageResponse, bool]:
    with transaction(session):
        # The shared workspace/channel locks serialize sends with permission and
        # archive changes, and make a retried request safe under concurrency.
        channel, role = require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        if channel.type == "announcement" and not can_manage(role):
            raise HTTPException(
                403,
                "Only workspace admins and owners can post in announcement channels.",
            )
        if parent_message_id is not None:
            require_parent(session, channel_id, parent_message_id, live=True)
        message = session.scalar(
            select(Message).where(
                Message.channel_id == channel_id,
                Message.author_id == user_id,
                Message.client_request_id == body.client_request_id,
            )
        )
        created = message is None
        if message is not None and (
            message.content != body.content
            or message.parent_message_id != parent_message_id
            or attached_ids(session, message.id) != body.attachment_ids
            or message.mentions != [m.model_dump(mode="json") for m in body.mentions]
        ):
            raise HTTPException(409, "This request already sent different text.")
        if message is None:
            validate_mentions(session, channel_id, body)
            message = Message(
                channel_id=channel_id,
                author_id=user_id,
                client_request_id=body.client_request_id,
                content=body.content,
                mentions=[m.model_dump(mode="json") for m in body.mentions],
                parent_message_id=parent_message_id,
            )
            session.add(message)
            session.flush()
            claim(session, channel_id, user_id, message.id, body.attachment_ids)
            session.add_all(
                [
                    MentionNotification(message_id=message.id, recipient_id=recipient)
                    for recipient in {m.user_id for m in body.mentions} - {user_id}
                ]
            )
        name = session.scalar(select(User.display_name).where(User.id == user_id))
        count = session.scalar(reply_count(message.id))
        return response(
            message, name, count, author_role(session, workspace_id, user_id)
        ), created


@with_files
def list_messages(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    before: UUID | None,
    limit: int,
    parent_message_id: UUID | None = None,
) -> MessagePage:
    with transaction(session):
        require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        if parent_message_id is not None:
            require_parent(session, channel_id, parent_message_id)
        query = (
            select(Message, User.display_name, WorkspaceMember.role)
            .join(User, User.id == Message.author_id)
            .outerjoin(
                WorkspaceMember,
                (WorkspaceMember.user_id == Message.author_id)
                & (WorkspaceMember.workspace_id == workspace_id),
            )
            .where(
                Message.channel_id == channel_id,
                Message.parent_message_id == parent_message_id,
                VISIBLE,
            )
        )
        if before is not None:
            cursor = session.scalar(
                select(Message).where(
                    Message.id == before,
                    Message.channel_id == channel_id,
                    Message.parent_message_id == parent_message_id,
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
        page_rows = rows[:limit]
        counts = (
            reply_counts(session, [message.id for message, _, _ in page_rows])
            if parent_message_id is None
            else {}
        )
        items = [
            response(message, name, counts.get(message.id, 0), role)
            for message, name, role in reversed(page_rows)
        ]
        next_before = items[0].id if len(rows) > limit else None
        if parent_message_id is not None:
            parent = require_parent(session, channel_id, parent_message_id)
            name = session.scalar(
                select(User.display_name).where(User.id == parent.author_id)
            )
            count = session.scalar(reply_count(parent_message_id))
            return ReplyPage(
                items=items,
                next_before=next_before,
                parent=response(
                    parent,
                    name,
                    count,
                    author_role(session, workspace_id, parent.author_id),
                ),
            )
        return MessagePage(items=items, next_before=next_before)


def require_parent(
    session: Session, channel_id: UUID, parent_id: UUID, live: bool = False
) -> Message:
    query = select(Message).where(
        Message.id == parent_id,
        Message.channel_id == channel_id,
        Message.parent_message_id.is_(None),
    )
    # Readers may still open a deleted parent's thread; nobody may add to it.
    parent = session.scalar(query.where(LIVE) if live else query)
    if parent is None:
        raise HTTPException(404, "Thread not found.")
    return parent


@with_files
def parent_snapshot(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    parent_id: UUID,
) -> MessageResponse:
    with transaction(session):
        require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        parent = require_parent(session, channel_id, parent_id)
        name = session.scalar(
            select(User.display_name).where(User.id == parent.author_id)
        )
        count = session.scalar(reply_count(parent_id))
        return response(
            parent, name, count, author_role(session, workspace_id, parent.author_id)
        )


def author_role(session: Session, workspace_id: UUID, user_id: UUID) -> str | None:
    return session.scalar(
        select(WorkspaceMember.role).where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
        )
    )


def serialize_messages(
    session: Session, workspace_id: UUID, messages: list[Message]
) -> list[MessageResponse]:
    if not messages:
        return []
    authors = {
        user_id: (name, role)
        for user_id, name, role in session.execute(
            select(User.id, User.display_name, WorkspaceMember.role)
            .outerjoin(
                WorkspaceMember,
                (WorkspaceMember.user_id == User.id)
                & (WorkspaceMember.workspace_id == workspace_id),
            )
            .where(User.id.in_({message.author_id for message in messages}))
        )
    }
    counts = reply_counts(session, [m.id for m in messages])
    return [
        response(
            m, authors[m.author_id][0], counts.get(m.id, 0), authors[m.author_id][1]
        )
        for m in messages
    ]


def find_highlights(content: str, q: str) -> list[tuple[int, int]]:
    spans: list[tuple[int, int]] = []
    haystack, needle = content.lower(), q.lower()
    start = 0
    while (index := haystack.find(needle, start)) != -1:
        spans.append((index, index + len(q)))
        start = index + len(q)
    return spans


@with_files
def search_messages(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    q: str,
    before: UUID | None,
    limit: int,
    author_id: UUID | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
) -> MessageSearchPage:
    q = q.strip()
    if not q or len(q) > 200:
        raise HTTPException(422, "Search text must contain 1 to 200 characters.")
    if since is not None and until is not None and since > until:
        raise HTTPException(422, "The range start must not be after the range end.")
    with transaction(session):
        require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        query = select(Message).where(
            Message.channel_id == channel_id,
            LIVE,
            Message.content.icontains(q, autoescape=True),
        )
        if author_id is not None:
            query = query.where(Message.author_id == author_id)
        if since is not None:
            query = query.where(Message.created_at >= since)
        if until is not None:
            query = query.where(Message.created_at <= until)
        if before is not None:
            cursor = session.scalar(query.where(Message.id == before))
            if cursor is None:
                raise HTTPException(404, "Message cursor not found.")
            query = query.where(
                tuple_(Message.created_at, Message.id) < (cursor.created_at, cursor.id)
            )
        rows = list(
            session.scalars(
                query.order_by(Message.created_at.desc(), Message.id.desc()).limit(
                    limit + 1
                )
            )
        )
        items = [
            MessageMatch(
                **message.model_dump(),
                highlights=find_highlights(message.content, q),
            )
            for message in serialize_messages(session, workspace_id, rows[:limit])
        ]
        return MessageSearchPage(
            items=items,
            next_before=rows[limit - 1].id if len(rows) > limit else None,
        )


@with_files
def message_context(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    target_id: UUID,
    parent_id: UUID | None = None,
) -> MessagePage:
    with transaction(session):
        require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        target = session.scalar(
            select(Message).where(
                Message.channel_id == channel_id, Message.id == target_id, VISIBLE
            )
        )
        if target is None:
            raise HTTPException(404, "Message not found.")
        if parent_id is not None:
            parent = require_parent(session, channel_id, parent_id)
            if target.parent_message_id != parent_id:
                raise HTTPException(404, "Reply not found.")
        elif target.parent_message_id is not None:
            target = require_parent(session, channel_id, target.parent_message_id)
        query = select(Message).where(
            Message.channel_id == channel_id,
            Message.parent_message_id == parent_id,
            VISIBLE,
        )
        key = (target.created_at, target.id)
        older = list(
            session.scalars(
                query.where(tuple_(Message.created_at, Message.id) < key)
                .order_by(Message.created_at.desc(), Message.id.desc())
                .limit(26)
            )
        )
        newer = list(
            session.scalars(
                query.where(tuple_(Message.created_at, Message.id) > key)
                .order_by(Message.created_at, Message.id)
                .limit(24)
            )
        )
        items = serialize_messages(
            session, workspace_id, list(reversed(older[:25])) + [target] + newer
        )
        result = dict(items=items, next_before=items[0].id if len(older) > 25 else None)
        if parent_id is not None:
            return ReplyPage(
                **result, parent=serialize_messages(session, workspace_id, [parent])[0]
            )
        return MessagePage(**result)


def require_own_message(
    session: Session, channel_id: UUID, user_id: UUID, message_id: UUID
) -> Message:
    message = session.scalar(
        select(Message)
        .where(Message.id == message_id, Message.channel_id == channel_id, LIVE)
        .with_for_update()
    )
    if message is None:
        raise HTTPException(404, "Message not found.")
    if message.author_id != user_id:
        raise HTTPException(403, "You can only change your own messages.")
    return message


@with_files
def edit_message(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    message_id: UUID,
    body: EditMessageRequest,
) -> tuple[MessageResponse, bool]:
    with transaction(session):
        channel, role = require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        message = require_own_message(session, channel_id, user_id, message_id)
        # Editing publishes new text, so it follows the current posting rule.
        if channel.type == "announcement" and not can_manage(role):
            raise HTTPException(
                403,
                "Only workspace admins and owners can post in announcement channels.",
            )
        if not body.content.strip() and not attached_ids(session, message.id):
            raise HTTPException(422, "Use nonblank text without control characters.")
        changed = message.content != body.content
        if changed:
            message.content = body.content
            message.edited_at = datetime.now(UTC)
            message.mentions = surviving_mentions(
                session, channel_id, body.content, message.mentions or []
            )
            session.flush()
        return serialize_messages(session, workspace_id, [message])[0], changed


def delete_message(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    message_id: UUID,
) -> UUID | None:
    """Erase the author's text and return the thread parent it belonged to."""
    with transaction(session):
        require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        message = require_own_message(session, channel_id, user_id, message_id)
        message.content = ""
        message.deleted_at = datetime.now(UTC)
        message.mentions = []
        session.execute(
            delete(MessageReaction).where(MessageReaction.message_id == message_id)
        )
        session.execute(
            delete(MentionNotification).where(
                MentionNotification.message_id == message_id
            )
        )
        retire(session, message_id)
        session.flush()
        return message.parent_message_id
