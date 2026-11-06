from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.features.auth.models import User
from app.features.channels.service import require_channel, transaction
from app.features.messages.models import Message
from app.features.messages.reactions_cursor import ReactorCursor, decode_cursor
from app.features.messages.reactions_limits import REACTION_LIMIT, ReactionLimiter
from app.features.messages.reactions_models import MessageReaction
from app.features.messages.reactions_schemas import (
    ReactionPage,
    ReactionSnapshot,
    ReactionSummary,
    Reactor,
    ReactorPage,
    SetReactionRequest,
)


def require_messages(session: Session, channel_id: UUID, message_ids: list[UUID]):
    found = set(
        session.scalars(
            select(Message.id).where(
                Message.channel_id == channel_id,
                Message.id.in_(message_ids),
                Message.deleted_at.is_(None),
            )
        )
    )
    if found != set(message_ids):
        raise HTTPException(404, "Message not found.")


def snapshots(session: Session, user_id: UUID, message_ids: list[UUID]) -> ReactionPage:
    grouped: dict[UUID, list[ReactionSummary]] = {
        mid: [] for mid in dict.fromkeys(message_ids)
    }
    rows = session.execute(
        select(
            MessageReaction.message_id,
            MessageReaction.emoji,
            func.count(),
            func.bool_or(MessageReaction.user_id == user_id),
        )
        .where(MessageReaction.message_id.in_(message_ids))
        .group_by(MessageReaction.message_id, MessageReaction.emoji)
        .order_by(MessageReaction.emoji)
    )
    for mid, value, count, mine in rows:
        grouped[mid].append(
            ReactionSummary(emoji=value, count=count, reacted_by_me=mine)
        )
    return ReactionPage(
        items=[
            ReactionSnapshot(message_id=mid, reactions=items)
            for mid, items in grouped.items()
        ]
    )


def list_reactions(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    message_ids: list[UUID],
) -> ReactionPage:
    with transaction(session):
        require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        require_messages(session, channel_id, message_ids)
        return snapshots(session, user_id, message_ids)


def set_reaction(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    message_id: UUID,
    body: SetReactionRequest,
    limiter: ReactionLimiter,
) -> tuple[ReactionSnapshot, bool]:
    reservation = None
    try:
        with transaction(session):
            # Use read access: announcement readers may react without posting authority.
            require_channel(
                session, workspace_id, channel_id, user_id, require_membership=True
            )
            require_messages(session, channel_id, [message_id])
            existing = session.scalar(
                select(MessageReaction).where(
                    MessageReaction.message_id == message_id,
                    MessageReaction.user_id == user_id,
                    MessageReaction.emoji == body.emoji,
                )
            )
            if bool(existing) == body.active:
                return snapshots(session, user_id, [message_id]).items[0], False
            if body.active:
                count = session.scalar(
                    select(func.count())
                    .select_from(MessageReaction)
                    .where(
                        MessageReaction.message_id == message_id,
                        MessageReaction.user_id == user_id,
                    )
                )
                if count >= REACTION_LIMIT:
                    raise HTTPException(
                        409, {"code": "reaction_limit_reached", "limit": REACTION_LIMIT}
                    )
                reservation = limiter.reserve(user_id, message_id)
                changed = (
                    session.scalar(
                        insert(MessageReaction)
                        .values(
                            message_id=message_id, user_id=user_id, emoji=body.emoji
                        )
                        .on_conflict_do_nothing()
                        .returning(MessageReaction.message_id)
                    )
                    is not None
                )
            else:
                changed = (
                    session.scalar(
                        delete(MessageReaction)
                        .where(
                            MessageReaction.message_id == message_id,
                            MessageReaction.user_id == user_id,
                            MessageReaction.emoji == body.emoji,
                        )
                        .returning(MessageReaction.message_id)
                    )
                    is not None
                )
            return snapshots(session, user_id, [message_id]).items[0], changed
    except Exception:
        if reservation is not None:
            limiter.release(user_id, message_id, reservation)
        raise


def list_reactors(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    message_id: UUID,
    value: str,
    after: UUID | None,
    limit: int,
    order: str = "user",
    cursor: str | None = None,
) -> ReactorPage:
    with transaction(session):
        require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        require_messages(session, channel_id, [message_id])
        if (order == "time" and after is not None) or (
            order == "user" and cursor is not None
        ):
            raise HTTPException(
                422, "Use cursor with order=time, or after with order=user."
            )
        if order == "time":
            return timed_reactors(session, message_id, value, cursor, limit)
        query = (
            select(User.id, User.display_name)
            .join(MessageReaction, MessageReaction.user_id == User.id)
            .where(
                MessageReaction.message_id == message_id, MessageReaction.emoji == value
            )
        )
        if after is not None:
            query = query.where(User.id > after)
        rows = session.execute(query.order_by(User.id).limit(limit + 1)).all()
        return ReactorPage(
            items=[
                Reactor(user_id=uid, display_name=name) for uid, name in rows[:limit]
            ],
            next_after=rows[limit - 1][0] if len(rows) > limit else None,
        )


def timed_reactors(
    session: Session, message_id: UUID, value: str, cursor: str | None, limit: int
) -> ReactorPage:
    reaction = MessageReaction
    query = (
        select(User.id, User.display_name, reaction.reacted_at)
        .join(reaction, reaction.user_id == User.id)
        .where(reaction.message_id == message_id, reaction.emoji == value)
    )
    if cursor is not None:
        position = decode_cursor(cursor, message_id, value)
        if position.reacted_at is None:
            query = query.where(
                or_(
                    reaction.reacted_at.is_not(None),
                    and_(reaction.reacted_at.is_(None), User.id > position.user_id),
                )
            )
        else:
            query = query.where(
                or_(
                    reaction.reacted_at > position.reacted_at,
                    and_(
                        reaction.reacted_at == position.reacted_at,
                        User.id > position.user_id,
                    ),
                )
            )
    rows = session.execute(
        query.order_by(reaction.reacted_at.asc().nulls_first(), User.id).limit(
            limit + 1
        )
    ).all()
    items = [
        Reactor(user_id=uid, display_name=name, reacted_at=at)
        for uid, name, at in rows[:limit]
    ]
    next_cursor = None
    if len(rows) > limit:
        last = items[-1]
        next_cursor = ReactorCursor(
            version=1,
            message_id=message_id,
            emoji=value,
            reacted_at=last.reacted_at,
            user_id=last.user_id,
        ).encode()
    return ReactorPage(items=items, next_after=None, next_cursor=next_cursor)
