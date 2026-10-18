"""Atomic channel creation and visibility-scoped channel queries."""

import uuid

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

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
    WorkspaceNotFound,
    require_workspace_role,
)
from app.features.workspaces.models import WorkspaceMember


class ChannelNotFound(Exception):
    pass


class ChannelMemberNotFound(Exception):
    pass


class ChannelMemberConflict(Exception):
    pass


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


def load_visible_channel(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
    minimum_role: str,
) -> Channel:
    # Authorize the caller and lock the channel in one transaction, so a concurrent
    # membership change cannot race the mutation that follows.
    require_workspace_role(session, workspace_id, user_id, minimum_role)
    channel = session.scalar(
        select(Channel)
        .where(Channel.id == channel_id, Channel.workspace_id == workspace_id)
        .with_for_update()
    )
    if channel is None:
        raise ChannelNotFound
    if channel.visibility == "private":
        caller_is_member = session.scalar(
            select(ChannelMember.user_id).where(
                ChannelMember.channel_id == channel_id,
                ChannelMember.user_id == user_id,
            )
        )
        if caller_is_member is None:
            # A private channel is invisible to a non-member, even a workspace admin.
            raise ChannelNotFound
    return channel


def list_members(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
) -> ChannelMembersResponse:
    try:
        channel = load_visible_channel(
            session, workspace_id, channel_id, user_id, "member"
        )
        rows = session.execute(
            select(ChannelMember, User.display_name)
            .join(User, User.id == ChannelMember.user_id)
            .where(ChannelMember.channel_id == channel_id)
            .order_by(ChannelMember.joined_at, ChannelMember.user_id)
        )
        result = ChannelMembersResponse(
            channel=ChannelSummary(
                id=channel.id, name=channel.name, visibility=channel.visibility
            ),
            current_user_id=user_id,
            members=[
                ChannelMemberResponse(
                    user_id=member.user_id,
                    display_name=name,
                    joined_at=member.joined_at,
                )
                for member, name in rows
            ],
        )
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise


def add_member(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    actor_id: uuid.UUID,
    target_id: uuid.UUID,
) -> ChannelMemberResponse:
    try:
        load_visible_channel(session, workspace_id, channel_id, actor_id, "admin")
        target_membership = session.scalar(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == target_id,
            )
        )
        if target_membership is None:
            # Only a workspace member may join a channel; do not reveal the target.
            raise WorkspaceNotFound
        if session.get(ChannelMember, (channel_id, workspace_id, target_id)):
            raise ChannelMemberConflict
        member = ChannelMember(
            channel_id=channel_id, workspace_id=workspace_id, user_id=target_id
        )
        session.add(member)
        session.flush()
        session.refresh(member)
        name = session.scalar(select(User.display_name).where(User.id == target_id))
        result = ChannelMemberResponse(
            user_id=target_id, display_name=name, joined_at=member.joined_at
        )
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise


def remove_member(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    actor_id: uuid.UUID,
    target_id: uuid.UUID,
) -> None:
    try:
        load_visible_channel(session, workspace_id, channel_id, actor_id, "admin")
        member = session.get(ChannelMember, (channel_id, workspace_id, target_id))
        if member is None:
            raise ChannelMemberNotFound
        session.delete(member)
        session.flush()
        session.commit()
    except Exception:
        session.rollback()
        raise


def leave_channel(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
) -> None:
    try:
        load_visible_channel(session, workspace_id, channel_id, user_id, "member")
        member = session.get(ChannelMember, (channel_id, workspace_id, user_id))
        if member is None:
            raise ChannelMemberNotFound
        session.delete(member)
        session.flush()
        session.commit()
    except Exception:
        session.rollback()
        raise


def discover_channels(
    session: Session,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    query: str | None,
) -> list[ChannelDiscoveryResponse]:
    try:
        require_workspace_role(session, workspace_id, user_id, "member")
        member_ids = set(
            session.scalars(
                select(ChannelMember.channel_id).where(
                    ChannelMember.workspace_id == workspace_id,
                    ChannelMember.user_id == user_id,
                )
            )
        )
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
        result = [
            ChannelDiscoveryResponse(
                id=channel.id,
                workspace_id=channel.workspace_id,
                name=channel.name,
                visibility=channel.visibility,
                created_by=channel.created_by,
                created_at=channel.created_at,
                archived_at=channel.archived_at,
                is_member=channel.id in member_ids,
            )
            for channel in channels
        ]
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise


def join_channel(
    session: Session,
    workspace_id: uuid.UUID,
    channel_id: uuid.UUID,
    user_id: uuid.UUID,
) -> ChannelMemberResponse:
    try:
        require_workspace_role(session, workspace_id, user_id, "member")
        channel = session.scalar(
            select(Channel)
            .where(Channel.id == channel_id, Channel.workspace_id == workspace_id)
            .with_for_update()
        )
        if channel is None or channel.visibility != "public":
            # Only public channels are self-joinable; a private one stays hidden.
            raise ChannelNotFound
        if session.get(ChannelMember, (channel_id, workspace_id, user_id)):
            raise ChannelMemberConflict
        member = ChannelMember(
            channel_id=channel_id, workspace_id=workspace_id, user_id=user_id
        )
        session.add(member)
        session.flush()
        session.refresh(member)
        name = session.scalar(select(User.display_name).where(User.id == user_id))
        result = ChannelMemberResponse(
            user_id=user_id, display_name=name, joined_at=member.joined_at
        )
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise
