"""Public workspace request and response contracts."""

import unicodedata
import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator


class WorkspaceNameRequest(BaseModel):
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
            raise ValueError("Workspace names must not contain control characters")
        return value


class CreateWorkspaceRequest(WorkspaceNameRequest):
    pass


class UpdateWorkspaceRequest(WorkspaceNameRequest):
    pass


class WorkspaceResponse(BaseModel):
    id: uuid.UUID
    name: str
    created_by: uuid.UUID
    created_at: datetime
    updated_at: datetime
    role: Literal["owner", "admin", "member"]


class DefaultWorkspaceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workspace_id: uuid.UUID | None


class DefaultWorkspaceResponse(BaseModel):
    workspace_id: uuid.UUID | None
