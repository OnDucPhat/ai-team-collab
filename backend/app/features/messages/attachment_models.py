"""Retain provider cleanup references even when a parent is deleted."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class Attachment(Base):
    __tablename__ = "message_attachments"
    __table_args__ = (
        UniqueConstraint(
            "owner_id", "channel_id", "upload_request_id", name="uq_attachment_retry"
        ),
        UniqueConstraint("message_id", "position", name="uq_attachment_position"),
        CheckConstraint(
            "state IN ('uploading','ready','attached','deleting')", name="state_valid"
        ),
        CheckConstraint("size BETWEEN 1 AND 10000000", name="size_valid"),
        Index("ix_attachments_expiry", "state", "expires_at"),
        Index("ix_attachments_message", "message_id", "position"),
        Index("ix_attachments_owner", "owner_id", "state"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    channel_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("channels.id", ondelete="SET NULL")
    )
    owner_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    message_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("messages.id", ondelete="SET NULL")
    )
    upload_request_id: Mapped[UUID] = mapped_column(Uuid)
    digest: Mapped[str] = mapped_column(String(64))
    filename: Mapped[str] = mapped_column(String(180))
    content_type: Mapped[str] = mapped_column(String(150))
    size: Mapped[int] = mapped_column(Integer)
    public_id: Mapped[str] = mapped_column(String(200), unique=True)
    resource_type: Mapped[str] = mapped_column(String(10))
    file_format: Mapped[str] = mapped_column(String(20), default="")
    preview_size: Mapped[int] = mapped_column(Integer, default=0)
    state: Mapped[str] = mapped_column(String(10))
    position: Mapped[int] = mapped_column(Integer, default=0)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
