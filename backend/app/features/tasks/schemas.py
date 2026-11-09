from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class TaskWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    status: Literal["todo", "in_progress", "done"] = "todo"
    assignee_id: UUID | None = None


class TaskResponse(BaseModel):
    id: UUID
    workspace_id: UUID
    channel_id: UUID
    title: str
    description: str | None
    status: str
    assignee_id: UUID | None
    assignee_name: str | None
    created_by: UUID
    created_at: datetime
    updated_at: datetime
