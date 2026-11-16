from datetime import datetime
from uuid import UUID

from pydantic import BaseModel


class MentionNotificationResponse(BaseModel):
    id: UUID
    message_id: UUID
    channel_id: UUID
    channel_name: str
    conversation_type: str | None
    parent_message_id: UUID | None
    author_name: str
    content: str
    created_at: datetime
    read_at: datetime | None


class NotificationPage(BaseModel):
    items: list[MentionNotificationResponse]
    next_before: UUID | None
    unread_count: int
