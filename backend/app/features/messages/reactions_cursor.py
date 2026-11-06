import base64
import binascii
from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, ValidationError, field_validator

from app.features.messages.reactions_schemas import ReactionEmoji


class ReactorCursor(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Literal[1]
    message_id: UUID
    emoji: ReactionEmoji
    reacted_at: datetime | None
    user_id: UUID

    @field_validator("reacted_at")
    @classmethod
    def aware_time(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.utcoffset() is None:
            raise ValueError("Cursor time needs a timezone.")
        return value

    def encode(self) -> str:
        return base64.urlsafe_b64encode(self.model_dump_json().encode()).decode()


def decode_cursor(value: str, message_id: UUID, emoji: str) -> ReactorCursor:
    try:
        raw = base64.b64decode(value, altchars=b"-_", validate=True)
        cursor = ReactorCursor.model_validate_json(raw, strict=True)
        if cursor.message_id != message_id or cursor.emoji != emoji:
            raise ValueError("Cursor belongs to another reaction group.")
        return cursor
    except (ValueError, binascii.Error, ValidationError):
        raise HTTPException(422, "Invalid reaction cursor.") from None
