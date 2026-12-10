"""Public channel request and response contracts."""

import unicodedata
import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator


class RenameChannelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]

    @field_validator("name", mode="before")
    @classmethod
    def reject_control_characters(cls, value: object) -> object:
        # Check before trimming so leading/trailing controls are not silently removed.
        if isinstance(value, str) and any(
            unicodedata.category(character) == "Cc" for character in value
        ):
            raise ValueError("Channel names must not contain control characters")
        return value


class CreateChannelRequest(RenameChannelRequest):
    visibility: Literal["public", "private"] = "public"
    type: Literal["text", "announcement"] = "text"


class OrganizeChannelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: Annotated[str, StringConstraints(max_length=100)] | None
    sort: Annotated[int, Field(strict=True, ge=0, le=2147483647)]

    @field_validator("category", mode="before")
    @classmethod
    def normalize_category(cls, value: object) -> object:
        if isinstance(value, str):
            if any(unicodedata.category(character) == "Cc" for character in value):
                raise ValueError("Categories must not contain control characters")
            return value.strip() or None
        return value


class UpdateChannelTopicRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    topic: (
        Annotated[
            str, StringConstraints(strict=True, strip_whitespace=True, max_length=250)
        ]
        | None
    )

    @field_validator("topic", mode="before")
    @classmethod
    def reject_line_breaks_and_controls(cls, value: object) -> object:
        if isinstance(value, str) and any(
            unicodedata.category(character) in ("Cc", "Zl", "Zp") for character in value
        ):
            raise ValueError(
                "Topics must not contain line breaks or control characters"
            )
        return value

    @field_validator("topic")
    @classmethod
    def empty_topic_is_cleared(cls, value: str | None) -> str | None:
        return value or None


class ChannelResponse(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    name: str
    category: str | None
    sort: int

    topic: str | None
    visibility: Literal["public", "private"]
    created_by: uuid.UUID
    created_at: datetime
    archived_at: datetime | None
    can_manage: bool
    type: Literal["text", "announcement"]
    can_post: bool
    # Public channels are listed to every workspace member, but reading and
    # posting still require joining; clients use this to offer the join step.
    is_member: bool


class AddChannelMemberRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_id: uuid.UUID


class ChannelMemberResponse(BaseModel):
    role: Literal["owner", "admin", "member"]
    avatar_url: str | None
    user_id: uuid.UUID
    display_name: str
    joined_at: datetime


class ChannelSummary(BaseModel):
    id: uuid.UUID
    name: str
    visibility: Literal["public", "private"]


class ChannelMembersResponse(BaseModel):
    channel: ChannelSummary
    current_user_id: uuid.UUID
    members: list[ChannelMemberResponse]


class ChannelDiscoveryResponse(ChannelResponse):
    pass
