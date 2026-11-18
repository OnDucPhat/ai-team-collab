from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from app.features.messages.attachment_schemas import AttachmentResponse


def reject_control_characters(value: str) -> str:
    if any(ord(char) < 32 and char not in "\n\r\t" for char in value):
        raise ValueError("Use nonblank text without control characters.")
    return value


Content = Annotated[
    str, Field(max_length=5000), AfterValidator(reject_control_characters)
]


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
    # Blank text is valid only on a message with files; the service checks that.
    content: Content


class SendMessageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: Content
    attachment_ids: list[UUID] = Field(default_factory=list, max_length=5)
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

    @model_validator(mode="after")
    def valid_payload(self):
        if not self.content.strip() and not self.attachment_ids:
            raise ValueError("Choose text or at least one file.")
        if len(set(self.attachment_ids)) != len(self.attachment_ids):
            raise ValueError("Choose distinct attachments.")
        return self


class MessageResponse(BaseModel):
    attachments: list[AttachmentResponse] = Field(default_factory=list)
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
