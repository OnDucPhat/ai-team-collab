from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class MessageMention(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: UUID
    start: int = Field(ge=0, strict=True)
    end: int = Field(gt=0, strict=True)


class MentionMember(BaseModel):
    id: UUID
    display_name: str


class EditMessageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(min_length=1, max_length=5000)

    @field_validator("content")
    @classmethod
    def valid_content(cls, value: str) -> str:
        if not value.strip() or any(
            ord(char) < 32 and char not in "\n\r\t" for char in value
        ):
            raise ValueError("Use nonblank text without control characters.")
        return value


class SendMessageRequest(EditMessageRequest):
    client_request_id: UUID
    mentions: list[MessageMention] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def valid_mentions(self):
        previous_end = 0
        for mention in self.mentions:
            if not previous_end <= mention.start < mention.end <= len(self.content):
                raise ValueError("Mention ranges must be ordered, nonoverlapping text.")
            if not self.content[mention.start : mention.end].startswith("@"):
                raise ValueError("A mention must start with @.")
            previous_end = mention.end
        return self


class MessageResponse(BaseModel):
    id: UUID
    channel_id: UUID
    author_id: UUID
    author_name: str
    author_role: Literal["owner", "admin", "member"] | None
    content: str
    mentions: list[MessageMention] = Field(default_factory=list)
    created_at: datetime
    edited_at: datetime | None
    deleted_at: datetime | None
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
