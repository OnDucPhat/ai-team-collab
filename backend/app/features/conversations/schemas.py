"""Direct and group conversation request and response contracts."""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

# Slack-style group conversations hold at most nine people including the caller.
MAX_OTHER_PARTICIPANTS = 8


class StartConversationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_ids: Annotated[
        list[uuid.UUID], Field(min_length=1, max_length=MAX_OTHER_PARTICIPANTS)
    ]


class ConversationMember(BaseModel):
    user_id: uuid.UUID
    display_name: str


class ConversationResponse(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    type: Literal["direct", "group"]
    # Every current participant, including the viewer, ordered by display name.
    members: list[ConversationMember]
    created_at: datetime
    last_message_at: datetime | None
