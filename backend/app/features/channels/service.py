"""Workspace-serialized channel changes and visibility-scoped reads."""

import uuid
from contextlib import contextmanager
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_engine
from app.features.auth.models import User
from app.features.channels.models import Channel, ChannelMember
from app.features.channels.schemas import (
    ChannelDiscoveryResponse,
    ChannelMemberResponse,
    ChannelMembersResponse,
    ChannelResponse,
    ChannelSummary,
)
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


# Direct and group conversations reuse channel storage and messaging, but they
# are never listed, discovered, joined or managed through channel endpoints.
def is_channel():
    return Channel.conversation_type.is_(None)


def is_conversation():
    return Channel.conversation_type.is_not(None)


def member_of_channel(user_id: uuid.UUID):
    return (
        select(ChannelMember.channel_id)
        .where(
            ChannelMember.channel_id == Channel.id,
            ChannelMember.workspace_id == Channel.workspace_id,
            ChannelMember.user_id == user_id,
        )
        .exists()
    )


def visible_to(user_id: uuid.UUID):
    return or_(Channel.visibility == "public", member_of_channel(user_id))


def can_manage(role: str) -> bool:
    """For an existing channel, callers must also verify the viewer's visibility."""
    return role in ("admin", "owner")


def channel_response(channel: Channel, role: str, is_member: bool) -> ChannelResponse:
    return ChannelResponse(
        id=channel.id,
        workspace_id=channel.workspace_id,
        name=channel.name,
        topic=channel.topic,
        category=channel.category,
        sort=channel.sort,
        visibility=channel.visibility,
        created_by=channel.created_by,
        created_at=channel.created_at,
        archived_at=channel.archived_at,
        can_manage=can_manage(role),
        type=channel.type,
        can_post=(
            is_member
            and channel.archived_at is None
            and (channel.type == "text" or can_manage(role))
        ),
        is_member=is_member,
    )


def require_channel(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
    *,
    include_archived: bool = False,
    manage: bool = False,
    require_membership: bool = False,
) -> tuple[Channel, str]:
    _, role = require_workspace_role(session, workspace_id, user_id, "member")
    channel = session.scalar(
        select(Channel)
        .where(
            Channel.id == channel_id,
            Channel.workspace_id == workspace_id,
            # Message endpoints require membership and serve conversations too.
            member_of_channel(user_id)
            if require_membership
            else (visible_to(user_id) & is_channel()),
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
        select(Channel.id, Channel.name).where(
            Channel.workspace_id == workspace_id, is_channel()
        )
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
    channel_type: str = "text",
) -> ChannelResponse:
    with transaction(session):
        _, role = require_workspace_role(session, workspace_id, user_id, "member")
        if channel_type == "announcement" and not can_manage(role):
            raise WorkspaceForbidden
        if visibility == "private" and not can_manage(role):
            raise WorkspaceForbidden
        require_available_name(session, workspace_id, name)
        channel = Channel(
            workspace_id=workspace_id,
            name=name,
            visibility=visibility,
            type=channel_type,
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
        return channel_response(channel, role, True)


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
                is_channel(),
            )
            .order_by(Channel.sort, Channel.created_at.desc(), Channel.id.desc())
        ).all()
        # Sort only the visible projection. Category names and relative positions
        # must never be derived from channels this viewer cannot access.
        ordered = sorted(
            channels,
            key=lambda channel: (
                channel.category is None,
                (channel.category or "").casefold(),
                channel.category or "",
            ),
        )
        member_ids = channel_memberships(session, workspace_id, user_id)
        return [
            channel_response(channel, role, channel.id in member_ids)
            for channel in ordered
        ]


def channel_memberships(
    session: Session, workspace_id: uuid.UUID, user_id: uuid.UUID
) -> set[uuid.UUID]:
    return set(
        session.scalars(
            select(ChannelMember.channel_id).where(
                ChannelMember.workspace_id == workspace_id,
                ChannelMember.user_id == user_id,
            )
        )
    )


def viewer_response(
    session: Session, channel: Channel, role: str, user_id: uuid.UUID
) -> ChannelResponse:
    return channel_response(
        channel,
        role,
        session.get(ChannelMember, (channel.id, channel.workspace_id, user_id))
        is not None,
    )


def get_channel(
    session: Session, workspace_id: uuid.UUID, channel_id: uuid.UUID, user_id: uuid.UUID
) -> ChannelResponse:
    with transaction(session):
        channel, role = require_channel(session, workspace_id, channel_id, user_id)
        return viewer_response(session, channel, role, user_id)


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
        return viewer_response(session, channel, role, user_id)


def organize_channel(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
    category: str | None,
    sort: int,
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
        channel.category = category
        channel.sort = sort
        session.flush()
        return viewer_response(session, channel, role, user_id)


def update_topic(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
    topic: str | None,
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
        channel.topic = topic
        session.flush()
        return viewer_response(session, channel, role, user_id)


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
        return viewer_response(session, channel, role, user_id)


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
                    member_of_channel(user_id),
                )
            )
            is not None
        )


def member_display_name(user_id: uuid.UUID) -> str | None:
    with Session(get_engine()) as session:
        return session.scalar(select(User.display_name).where(User.id == user_id))


def member_response(
    member: ChannelMember, user: User, role: str
) -> ChannelMemberResponse:
    return ChannelMemberResponse(
        user_id=member.user_id,
        display_name=user.display_name,
        joined_at=member.joined_at,
        role=role,
        avatar_url=user.avatar_url,
    )


def list_members(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
) -> ChannelMembersResponse:
    with transaction(session):
        channel, _ = require_channel(session, workspace_id, channel_id, user_id)
        rows = session.execute(
            select(ChannelMember, User, WorkspaceMember.role)
            .join(User, User.id == ChannelMember.user_id)
            .join(
                WorkspaceMember,
                (WorkspaceMember.workspace_id == ChannelMember.workspace_id)
                & (WorkspaceMember.user_id == ChannelMember.user_id),
            )
            .where(ChannelMember.channel_id == channel_id)
            .order_by(ChannelMember.joined_at, ChannelMember.user_id)
        )
        return ChannelMembersResponse(
            channel=ChannelSummary(
                id=channel.id, name=channel.name, visibility=channel.visibility
            ),
            current_user_id=user_id,
            members=[
                member_response(member, user, role) for member, user, role in rows
            ],
        )


def add_member(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    actor_id: uuid.UUID,
    target_id: uuid.UUID,
) -> ChannelMemberResponse:
    with transaction(session):
        channel, _ = require_channel(
            session,
            workspace_id,
            channel_id,
            actor_id,
            include_archived=True,
            manage=True,
        )
        if channel.archived_at:
            raise HTTPException(409, "Channel is archived.")
        target_in_workspace = session.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == target_id,
            )
        )
        if target_in_workspace is None:
            raise HTTPException(404, "User is not a workspace member.")
        if session.get(ChannelMember, (channel_id, workspace_id, target_id)):
            raise HTTPException(409, "User is already a channel member.")
        member = ChannelMember(
            channel_id=channel_id, workspace_id=workspace_id, user_id=target_id
        )
        session.add(member)
        session.flush()
        session.refresh(member)
        user = session.get(User, target_id)
        return member_response(member, user, target_in_workspace.role)


def remove_member(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    actor_id: uuid.UUID,
    target_id: uuid.UUID,
) -> None:
    with transaction(session):
        channel, _ = require_channel(
            session,
            workspace_id,
            channel_id,
            actor_id,
            include_archived=True,
            manage=True,
        )
        if channel.archived_at:
            raise HTTPException(409, "Channel is archived.")
        if target_id == actor_id:
            # Removing yourself goes through the leave endpoint, which also guards
            # the last member of a private channel.
            raise WorkspaceForbidden
        member = session.get(ChannelMember, (channel_id, workspace_id, target_id))
        if member is None:
            raise HTTPException(404, "Channel member not found.")
        session.delete(member)
        session.flush()


def empties_private_channel(
    session: Session, channel: Channel, channel_id: uuid.UUID
) -> bool:
    # A private channel with no members is invisible to every workspace role and
    # cannot be rejoined, so removing or leaving as its last member is refused.
    if channel.visibility != "private":
        return False
    remaining = session.scalar(
        select(func.count())
        .select_from(ChannelMember)
        .where(ChannelMember.channel_id == channel_id)
    )
    return remaining <= 1


def leave_channel(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
) -> list[uuid.UUID]:
    with transaction(session):
        channel, _ = require_channel(
            session, workspace_id, channel_id, user_id, include_archived=True
        )
        member = session.get(ChannelMember, (channel_id, workspace_id, user_id))
        if member is None:
            raise HTTPException(404, "Channel member not found.")
        if channel.visibility == "private" and channel.created_by == user_id:
            # Creator leaving deletes the private channel and removes all members.
            # Collect member IDs before deletion so the router can notify each one.
            member_ids = list(
                session.scalars(
                    select(ChannelMember.user_id)
                    .where(ChannelMember.channel_id == channel_id)
                    .order_by(ChannelMember.joined_at, ChannelMember.user_id)
                )
            )
            session.delete(channel)
            session.flush()
            return member_ids
        if empties_private_channel(session, channel, channel_id):
            raise HTTPException(409, "The last member cannot leave a private channel.")
        session.delete(member)
        session.flush()
        return []


def discover_channels(
    session: Session,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    query: str | None,
) -> list[ChannelDiscoveryResponse]:
    with transaction(session):
        _, role = require_workspace_role(session, workspace_id, user_id, "member")
        member_ids = channel_memberships(session, workspace_id, user_id)
        statement = select(Channel).where(
            Channel.workspace_id == workspace_id,
            Channel.visibility == "public",
            Channel.archived_at.is_(None),
        )
        term = (query or "").strip()
        if term:
            # Escape LIKE wildcards so a user's "%" or "_" matches literally.
            escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            statement = statement.where(Channel.name.ilike(f"%{escaped}%", escape="\\"))
        channels = session.scalars(
            statement.order_by(Channel.created_at.desc(), Channel.id.desc())
        )
        return [
            ChannelDiscoveryResponse(
                **channel_response(channel, role, channel.id in member_ids).model_dump()
            )
            for channel in channels
        ]


def join_channel(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
) -> ChannelMemberResponse:
    with transaction(session):
        channel, role = require_channel(session, workspace_id, channel_id, user_id)
        if channel.visibility != "public":
            # Only public channels are self-joinable; a private one stays hidden.
            raise HTTPException(404, "Channel not found.")
        if session.get(ChannelMember, (channel_id, workspace_id, user_id)):
            raise HTTPException(409, "You are already a channel member.")
        member = ChannelMember(
            channel_id=channel_id, workspace_id=workspace_id, user_id=user_id
        )
        session.add(member)
        session.flush()
        session.refresh(member)
        user = session.get(User, user_id)
        return member_response(member, user, role)
