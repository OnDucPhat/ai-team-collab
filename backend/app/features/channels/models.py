"""Channel and channel membership entities from the M1–M3 ERD."""

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class Channel(Base):
    __tablename__ = "channels"
    __table_args__ = (
        CheckConstraint("length(trim(name)) > 0", name="name_not_blank"),
        CheckConstraint("visibility IN ('public', 'private')", name="visibility_valid"),
        CheckConstraint(
            "type IN ('text', 'announcement', 'direct', 'group')", name="type_valid"
        ),
        CheckConstraint("sort >= 0", name="sort_nonnegative"),
        # A composite foreign key from channel_members points here, so (id,
        # workspace_id) needs a unique key even though id alone is the primary key.
        UniqueConstraint("id", "workspace_id", name="uq_channels_id_workspace_id"),
        Index(
            "uq_channels_direct_key",
            "workspace_id",
            "name",
            unique=True,
            postgresql_where=text("type = 'direct'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid, primary_key=True, server_default=text("gen_random_uuid()")
    )
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(String(100))
    category: Mapped[str | None] = mapped_column(String(100), nullable=True)
    sort: Mapped[int] = mapped_column(Integer, server_default=text("0"))

    topic: Mapped[str | None] = mapped_column(String(250), nullable=True)
    visibility: Mapped[str] = mapped_column(String(10))
    type: Mapped[str] = mapped_column(String(12), server_default=text("'text'"))
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    archived_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class ChannelMember(Base):
    __tablename__ = "channel_members"
    __table_args__ = (
        # The channel belongs to the workspace, and the member already belongs to
        # that workspace. Two composite keys make an illegal membership impossible.
        ForeignKeyConstraint(
            ["channel_id", "workspace_id"],
            ["channels.id", "channels.workspace_id"],
            ondelete="CASCADE",
            name="fk_channel_members_channel_id_channels",
        ),
        ForeignKeyConstraint(
            ["workspace_id", "user_id"],
            ["workspace_members.workspace_id", "workspace_members.user_id"],
            ondelete="CASCADE",
            name="fk_channel_members_workspace_id_workspace_members",
        ),
    )

    channel_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, index=True)
    joined_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
