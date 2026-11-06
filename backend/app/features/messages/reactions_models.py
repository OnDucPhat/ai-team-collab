import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class MessageReaction(Base):
    __tablename__ = "message_reactions"
    __table_args__ = (
        CheckConstraint("length(emoji) BETWEEN 1 AND 32", name="emoji_length"),
    )

    message_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    emoji: Mapped[str] = mapped_column(String(32), primary_key=True)
    reacted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=text("clock_timestamp()")
    )


Index(
    "ix_message_reactions_people_time",
    MessageReaction.message_id,
    MessageReaction.emoji,
    MessageReaction.reacted_at.asc().nulls_first(),
    MessageReaction.user_id,
)
