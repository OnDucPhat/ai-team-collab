from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from app.features.workspaces.authorization import WorkspaceRole


class MemberResponse(BaseModel):
    user_id: UUID
    display_name: str
    role: WorkspaceRole
    joined_at: datetime


class WorkspaceSummary(BaseModel):
    id: UUID
    name: str


class MembersResponse(BaseModel):
    workspace: WorkspaceSummary
    current_user_id: UUID
    members: list[MemberResponse]


class ChangeRoleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: WorkspaceRole
