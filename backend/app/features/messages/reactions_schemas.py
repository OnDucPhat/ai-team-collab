from datetime import datetime
from typing import Annotated
from uuid import UUID

import emoji
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StrictBool

CANONICAL_EMOJI = {
    data["en"]: value
    for value, data in emoji.EMOJI_DATA.items()
    if data["status"] == emoji.STATUS["fully_qualified"] and data["E"] <= 16
}


def canonical_emoji(value: str) -> str:
    data = emoji.EMOJI_DATA.get(value)
    if not data or data["status"] == emoji.STATUS["component"] or data["E"] > 16:
        raise ValueError("Choose one Unicode emoji supported through version 16.0.")
    return CANONICAL_EMOJI[data["en"]]


ReactionEmoji = Annotated[
    str, Field(min_length=1, max_length=32), AfterValidator(canonical_emoji)
]


class SetReactionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    emoji: ReactionEmoji
    active: StrictBool


class ReactionSummary(BaseModel):
    emoji: str
    count: int
    reacted_by_me: bool


class ReactionSnapshot(BaseModel):
    message_id: UUID
    reactions: list[ReactionSummary]


class ReactionPage(BaseModel):
    items: list[ReactionSnapshot]


class Reactor(BaseModel):
    user_id: UUID
    display_name: str
    reacted_at: datetime | None = None


class ReactorPage(BaseModel):
    items: list[Reactor]
    next_after: UUID | None
    next_cursor: str | None = None
