"""Atomic channel creation and visibility-scoped channel queries."""

import uuid

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.features.channels.models import Channel, ChannelMember
from app.features.channels.schemas import ChannelResponse
from app.features.workspaces.authorization import require_workspace_role


def channel_response(channel: Channel) -> ChannelResponse:
    return ChannelResponse(
        id=channel.id,
        workspace_id=channel.workspace_id,
        name=channel.name,
        visibility=channel.visibility,
        created_by=channel.created_by,
        created_at=channel.created_at,
        archived_at=channel.archived_at,
    )


def create_channel(
    session: Session,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    name: str,
    visibility: str,
) -> ChannelResponse:
    try:
        # ADR-0003 leaves the create rule to the feature: admin or owner only.
        require_workspace_role(session, workspace_id, user_id, "admin")
        channel = Channel(
            workspace_id=workspace_id,
            name=name,
            visibility=visibility,
            created_by=user_id,
        )
        session.add(channel)
        session.flush()
        # The creator joins the channel, so a private channel has a member and is
        # visible to the person who made it. Managing other members is SCRUM work.
        session.add(
            ChannelMember(
                channel_id=channel.id, workspace_id=workspace_id, user_id=user_id
            )
        )
        session.flush()
        result = channel_response(channel)
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise


def list_channels(
    session: Session, workspace_id: uuid.UUID, user_id: uuid.UUID
) -> list[ChannelResponse]:
    try:
        require_workspace_role(session, workspace_id, user_id, "member")
        caller_is_member = (
            select(ChannelMember.channel_id)
            .where(
                ChannelMember.channel_id == Channel.id,
                ChannelMember.user_id == user_id,
            )
            .exists()
        )
        channels = session.scalars(
            select(Channel)
            .where(
                Channel.workspace_id == workspace_id,
                or_(Channel.visibility == "public", caller_is_member),
            )
            .order_by(Channel.created_at.desc(), Channel.id.desc())
        )
        result = [channel_response(channel) for channel in channels]
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise
