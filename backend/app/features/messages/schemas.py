from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class SendMessageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(min_length=1, max_length=5000)
    client_request_id: UUID
    mentions: list[UUID] = Field(default_factory=list, max_length=50)

    @field_validator("content")
    @classmethod
    def valid_content(cls, value: str) -> str:
        if not value.strip() or any(
            ord(char) < 32 and char not in "\n\r\t" for char in value
        ):
            raise ValueError("Use nonblank text without control characters.")
        return value


class MessageResponse(BaseModel):
    id: UUID
    channel_id: UUID
    author_id: UUID
    author_name: str
    author_role: Literal["owner", "admin", "member"] | None
    content: str
    created_at: datetime
    parent_message_id: UUID | None
    reply_count: int


class MessagePage(BaseModel):
    items: list[MessageResponse]
    next_before: UUID | None


class ReplyPage(MessagePage):
    parent: MessageResponse


class MessageMatch(MessageResponse):
    # Character offsets [start, end) of each case-insensitive match of the query
    # in content, so the client highlights without re-implementing the match.
    highlights: list[tuple[int, int]]


class MessageSearchPage(BaseModel):
    items: list[MessageMatch]
    next_before: UUID | None
