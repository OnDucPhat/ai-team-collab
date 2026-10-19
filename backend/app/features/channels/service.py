"""Workspace-serialized channel changes and visibility-scoped reads."""

import uuid
from contextlib import contextmanager
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.database import get_engine
from app.features.channels.models import Channel, ChannelMember
from app.features.channels.schemas import ChannelResponse
from app.features.workspaces.authorization import (
    WorkspaceForbidden,
    require_workspace_role,
)
from app.features.workspaces.models import WorkspaceMember


@contextmanager
def transaction(session: Session):
    try:
        yield
        session.commit()
    except Exception:
        session.rollback()
        raise


def visible_to(user_id: uuid.UUID):
    membership = (
        select(ChannelMember.channel_id)
        .where(
            ChannelMember.channel_id == Channel.id,
            ChannelMember.workspace_id == Channel.workspace_id,
            ChannelMember.user_id == user_id,
        )
        .exists()
    )
    return or_(Channel.visibility == "public", membership)


def can_manage(role: str) -> bool:
    """For an existing channel, callers must also verify the viewer's visibility."""
    return role in ("admin", "owner")


def channel_response(channel: Channel, role: str) -> ChannelResponse:
    return ChannelResponse(
        id=channel.id,
        workspace_id=channel.workspace_id,
        name=channel.name,
        visibility=channel.visibility,
        created_by=channel.created_by,
        created_at=channel.created_at,
        archived_at=channel.archived_at,
        can_manage=can_manage(role),
    )


def require_channel(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
    *,
    include_archived: bool = False,
    manage: bool = False,
) -> tuple[Channel, str]:
    _, role = require_workspace_role(session, workspace_id, user_id, "member")
    channel = session.scalar(
        select(Channel)
        .where(
            Channel.id == channel_id,
            Channel.workspace_id == workspace_id,
            visible_to(user_id),
        )
        .with_for_update()
    )
    if channel is None or (channel.archived_at and not include_archived):
        raise HTTPException(404, "Channel not found.")
    if manage and not can_manage(role):
        raise WorkspaceForbidden
    return channel, role


def require_available_name(
    session: Session,
    workspace_id: uuid.UUID,
    name: str,
    channel_id: uuid.UUID | None = None,
) -> None:
    # All channel writers hold the workspace lock. This also protects Unicode
    # casefold comparisons without changing the deployed schema or legacy names.
    names = session.execute(
        select(Channel.id, Channel.name).where(Channel.workspace_id == workspace_id)
    )
    if any(
        existing_id != channel_id and existing.strip().casefold() == name.casefold()
        for existing_id, existing in names
    ):
        raise HTTPException(409, "Channel name is unavailable.")


def create_channel(
    session: Session,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    name: str,
    visibility: str,
) -> ChannelResponse:
    with transaction(session):
        _, role = require_workspace_role(session, workspace_id, user_id, "member")
        if visibility == "private" and not can_manage(role):
            raise WorkspaceForbidden
        require_available_name(session, workspace_id, name)
        channel = Channel(
            workspace_id=workspace_id,
            name=name,
            visibility=visibility,
            created_by=user_id,
        )
        session.add(channel)
        session.flush()
        session.add(
            ChannelMember(
                channel_id=channel.id, workspace_id=workspace_id, user_id=user_id
            )
        )
        session.flush()
        return channel_response(channel, role)


def list_channels(
    session: Session, workspace_id: uuid.UUID, user_id: uuid.UUID
) -> list[ChannelResponse]:
    with transaction(session):
        _, role = require_workspace_role(session, workspace_id, user_id, "member")
        channels = session.scalars(
            select(Channel)
            .where(
                Channel.workspace_id == workspace_id,
                Channel.archived_at.is_(None),
                visible_to(user_id),
            )
            .order_by(Channel.created_at.desc(), Channel.id.desc())
        )
        return [channel_response(channel, role) for channel in channels]


def get_channel(
    session: Session, workspace_id: uuid.UUID, channel_id: uuid.UUID, user_id: uuid.UUID
) -> ChannelResponse:
    with transaction(session):
        channel, role = require_channel(session, workspace_id, channel_id, user_id)
        return channel_response(channel, role)


def rename_channel(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
    name: str,
) -> ChannelResponse:
    with transaction(session):
        channel, role = require_channel(
            session,
            workspace_id,
            channel_id,
            user_id,
            include_archived=True,
            manage=True,
        )
        if channel.archived_at:
            raise HTTPException(409, "Channel is archived.")
        if name != channel.name:
            require_available_name(session, workspace_id, name, channel.id)
            channel.name = name
            session.flush()
        return channel_response(channel, role)


def archive_channel(
    session: Session, workspace_id: uuid.UUID, channel_id: uuid.UUID, user_id: uuid.UUID
) -> ChannelResponse:
    with transaction(session):
        channel, role = require_channel(
            session,
            workspace_id,
            channel_id,
            user_id,
            include_archived=True,
            manage=True,
        )
        if channel.archived_at is None:
            channel.archived_at = datetime.now(UTC)
            session.flush()
        return channel_response(channel, role)


def can_receive_channel_update(
    user_id: uuid.UUID, workspace_id: uuid.UUID, channel_id: uuid.UUID
) -> bool:
    # Archived channels still invalidate a permitted viewer's old sidebar.
    # This is metadata visibility, never authorization to join a message room.
    with Session(get_engine()) as session:
        return (
            session.scalar(
                select(Channel.id)
                .join(
                    WorkspaceMember,
                    WorkspaceMember.workspace_id == Channel.workspace_id,
                )
                .where(
                    Channel.id == channel_id,
                    Channel.workspace_id == workspace_id,
                    WorkspaceMember.user_id == user_id,
                    visible_to(user_id),
                )
            )
            is not None
        )


def can_access_channel(user_id: uuid.UUID, channel_id: uuid.UUID) -> bool:
    with Session(get_engine()) as session:
        return (
            session.scalar(
                select(Channel.id)
                .join(
                    WorkspaceMember,
                    WorkspaceMember.workspace_id == Channel.workspace_id,
                )
                .where(
                    Channel.id == channel_id,
                    Channel.archived_at.is_(None),
                    WorkspaceMember.user_id == user_id,
                    visible_to(user_id),
                )
            )
            is not None
        )
