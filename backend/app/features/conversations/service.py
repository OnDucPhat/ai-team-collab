"""Find-or-create direct and group conversations on top of channel storage."""

import uuid

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.database import get_engine
from app.features.auth.models import User
from app.features.channels.models import Channel, ChannelMember
from app.features.channels.service import (
    is_conversation,
    member_of_channel,
    transaction,
)
from app.features.conversations.schemas import (
    ConversationMember,
    ConversationResponse,
)
from app.features.messages.models import Message
from app.features.workspaces.authorization import require_workspace_role
from app.features.workspaces.models import WorkspaceMember

# Set for the current transaction only, so the trigger in the e87 migration lets the
# conversations service add participants while the previous app's writes stay blocked.
CONVERSATION_WRITE_SETTING = "app.conversation_write"


def direct_key(first: uuid.UUID, second: uuid.UUID) -> str:
    return "direct:" + ":".join(sorted((str(first), str(second))))


def conversation_responses(
    session: Session, channels: list[Channel]
) -> list[ConversationResponse]:
    ids = [channel.id for channel in channels]
    members: dict[uuid.UUID, list[ConversationMember]] = {id: [] for id in ids}
    for channel_id, user_id, name in session.execute(
        select(ChannelMember.channel_id, ChannelMember.user_id, User.display_name)
        .join(User, User.id == ChannelMember.user_id)
        .where(ChannelMember.channel_id.in_(ids))
        .order_by(func.lower(User.display_name), User.id)
    ):
        members[channel_id].append(
            ConversationMember(user_id=user_id, display_name=name)
        )
    latest = dict(
        session.execute(
            select(Message.channel_id, func.max(Message.created_at))
            .where(Message.channel_id.in_(ids))
            .group_by(Message.channel_id)
        ).all()
    )
    return [
        ConversationResponse(
            id=channel.id,
            workspace_id=channel.workspace_id,
            type=channel.conversation_type,
            members=members[channel.id],
            created_at=channel.created_at,
            last_message_at=latest.get(channel.id),
        )
        for channel in channels
    ]


def require_workspace_members(
    session: Session, workspace_id: uuid.UUID, user_ids: set[uuid.UUID]
) -> None:
    found = set(
        session.scalars(
            select(WorkspaceMember.user_id).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id.in_(user_ids),
            )
        )
    )
    if found != user_ids:
        raise HTTPException(404, "User is not a workspace member.")


def find_group(
    session: Session, workspace_id: uuid.UUID, participants: set[uuid.UUID]
) -> Channel | None:
    candidates = session.execute(
        select(ChannelMember.channel_id, ChannelMember.user_id)
        .join(Channel, Channel.id == ChannelMember.channel_id)
        .where(
            Channel.workspace_id == workspace_id,
            Channel.conversation_type == "group",
            Channel.archived_at.is_(None),
            ChannelMember.channel_id.in_(
                select(ChannelMember.channel_id).where(
                    ChannelMember.workspace_id == workspace_id,
                    ChannelMember.user_id.in_(participants),
                )
            ),
        )
    )
    groups: dict[uuid.UUID, set[uuid.UUID]] = {}
    for channel_id, user_id in candidates:
        groups.setdefault(channel_id, set()).add(user_id)
    for channel_id, members in groups.items():
        if members == participants:
            return session.get(Channel, channel_id)
    return None


def start_conversation(
    session: Session,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    user_ids: list[uuid.UUID],
) -> tuple[ConversationResponse, bool]:
    with transaction(session):
        # The workspace lock serializes find-or-create with membership changes.
        require_workspace_role(session, workspace_id, user_id, "member")
        others = set(user_ids) - {user_id}
        if not others:
            raise HTTPException(422, "Choose at least one other workspace member.")
        require_workspace_members(session, workspace_id, others)
        participants = others | {user_id}
        if len(others) == 1:
            key = direct_key(user_id, next(iter(others)))
            channel = session.scalar(
                select(Channel).where(
                    Channel.workspace_id == workspace_id,
                    Channel.conversation_type == "direct",
                    Channel.name == key,
                )
            )
            channel_type = "direct"
        else:
            key = f"group:{uuid.uuid4()}"
            channel = find_group(session, workspace_id, participants)
            channel_type = "group"
        created = channel is None
        if channel is None:
            channel = Channel(
                workspace_id=workspace_id,
                name=key,
                visibility="private",
                type="text",
                conversation_type=channel_type,
                created_by=user_id,
            )
            session.add(channel)
            session.flush()
        session.scalar(select(func.set_config(CONVERSATION_WRITE_SETTING, "on", True)))
        present = set(
            session.scalars(
                select(ChannelMember.user_id).where(
                    ChannelMember.channel_id == channel.id
                )
            )
        )
        # A participant who left and rejoined the workspace regains the same
        # direct conversation and its history.
        session.add_all(
            ChannelMember(
                channel_id=channel.id, workspace_id=workspace_id, user_id=member
            )
            for member in participants - present
        )
        session.flush()
        session.refresh(channel)
        return conversation_responses(session, [channel])[0], created


def list_conversations(
    session: Session, workspace_id: uuid.UUID, user_id: uuid.UUID
) -> list[ConversationResponse]:
    with transaction(session):
        require_workspace_role(session, workspace_id, user_id, "member")
        channels = session.scalars(
            select(Channel).where(
                Channel.workspace_id == workspace_id,
                is_conversation(),
                Channel.archived_at.is_(None),
                member_of_channel(user_id),
            )
        ).all()
        responses = conversation_responses(session, list(channels))
        return sorted(
            responses,
            key=lambda item: (item.last_message_at or item.created_at, item.id),
            reverse=True,
        )


def get_conversation(
    session: Session,
    workspace_id: uuid.UUID,
    conversation_id: uuid.UUID,
    user_id: uuid.UUID,
) -> ConversationResponse:
    with transaction(session):
        require_workspace_role(session, workspace_id, user_id, "member")
        channel = session.scalar(
            select(Channel).where(
                Channel.id == conversation_id,
                Channel.workspace_id == workspace_id,
                is_conversation(),
                Channel.archived_at.is_(None),
                member_of_channel(user_id),
            )
        )
        if channel is None:
            raise HTTPException(404, "Conversation not found.")
        return conversation_responses(session, [channel])[0]


def conversation_participants(
    conversation_id: uuid.UUID,
) -> tuple[uuid.UUID, set[uuid.UUID]] | None:
    with Session(get_engine()) as session:
        workspace_id = session.scalar(
            select(Channel.workspace_id).where(
                Channel.id == conversation_id,
                is_conversation(),
                Channel.archived_at.is_(None),
            )
        )
        if workspace_id is None:
            return None
        members = session.scalars(
            select(ChannelMember.user_id).where(
                ChannelMember.channel_id == conversation_id
            )
        )
        return workspace_id, set(members)
