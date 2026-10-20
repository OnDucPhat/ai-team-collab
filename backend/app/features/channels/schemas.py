"""Public channel request and response contracts."""

import unicodedata
import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator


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


class ChannelResponse(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    name: str
    visibility: Literal["public", "private"]
    created_by: uuid.UUID
    created_at: datetime
    archived_at: datetime | None
    can_manage: bool


class AddChannelMemberRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_id: uuid.UUID


class ChannelMemberResponse(BaseModel):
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
    is_member: bool
