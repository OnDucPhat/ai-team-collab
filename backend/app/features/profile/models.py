"""Provider ownership metadata, separate from the public profile URL."""

from uuid import UUID

from sqlalchemy import ForeignKey, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class UserAvatar(Base):
    __tablename__ = "user_avatars"

    user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    public_id: Mapped[str] = mapped_column(Text, unique=True)
