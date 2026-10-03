import unicodedata
import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator


class UserProfile(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    display_name: str
    avatar_url: str | None
    created_at: datetime
    updated_at: datetime


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]

    @field_validator("display_name", mode="before")
    @classmethod
    def reject_control_characters(cls, value: object) -> object:
        # PostgreSQL rejects NUL; tabs/newlines are invalid in a single-line name.
        if isinstance(value, str) and any(
            unicodedata.category(character) == "Cc" for character in value
        ):
            raise ValueError("Display name cannot contain control characters.")
        return value
