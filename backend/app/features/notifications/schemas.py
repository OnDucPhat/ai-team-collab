import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class NotificationResponse(BaseModel):
    id: uuid.UUID
    type: Literal["mention"]
    workspace_id: uuid.UUID
    channel_id: uuid.UUID
    message_id: uuid.UUID
    actor_id: uuid.UUID
    actor_name: str
    channel_name: str
    preview: str
    created_at: datetime
    read_at: datetime | None


class NotificationPage(BaseModel):
    items: list[NotificationResponse]
    next_before: uuid.UUID | None
    unread_count: int


class UnreadCountResponse(BaseModel):
    unread_count: int
