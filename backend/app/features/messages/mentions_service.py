from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.features.auth.models import User
from app.features.channels.models import ChannelMember
from app.features.channels.service import require_channel, transaction
from app.features.messages.schemas import MentionMember, SendMessageRequest


def channel_members(channel_id: UUID):
    return (
        select(User)
        .join(ChannelMember, ChannelMember.user_id == User.id)
        .where(ChannelMember.channel_id == channel_id)
    )


def member_names(
    session: Session, channel_id: UUID, user_ids: set[UUID]
) -> dict[UUID, str]:
    if not user_ids:
        return {}
    return {
        user.id: user.display_name
        for user in session.scalars(
            channel_members(channel_id).where(User.id.in_(user_ids))
        )
    }


def validate_mentions(session: Session, channel_id: UUID, body: SendMessageRequest):
    users = member_names(
        session, channel_id, {mention.user_id for mention in body.mentions}
    )
    for mention in body.mentions:
        name = users.get(mention.user_id)
        if name is None or body.content[mention.start : mention.end] != f"@{name}":
            raise HTTPException(
                422, "A mentioned member changed. Select them again with @."
            )


def surviving_mentions(
    session: Session, channel_id: UUID, content: str, mentions: list[dict]
) -> list[dict]:
    """Keep only ranges that still spell @display_name. Edits never notify."""
    users = member_names(
        session,
        channel_id,
        {UUID(str(mention["user_id"])) for mention in mentions},
    )
    kept: list[dict] = []
    for mention in mentions:
        start, end = mention["start"], mention["end"]
        name = users.get(UUID(str(mention["user_id"])))
        if (
            name is not None
            and 0 <= start < end <= len(content)
            and content[start:end] == f"@{name}"
        ):
            kept.append(mention)
    return kept


def list_members(
    session: Session, workspace_id: UUID, channel_id: UUID, user_id: UUID, q: str
):
    with transaction(session):
        require_channel(
            session, workspace_id, channel_id, user_id, require_membership=True
        )
        users = session.scalars(
            channel_members(channel_id)
            .where(User.display_name.icontains(q.strip(), autoescape=True))
            .order_by(User.display_name, User.id)
            .limit(20)
        )
        return [
            MentionMember(id=user.id, display_name=user.display_name) for user in users
        ]
