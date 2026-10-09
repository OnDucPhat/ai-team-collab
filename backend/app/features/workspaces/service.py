"""Atomic workspace mutations and membership-filtered queries."""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.features.workspaces.authorization import require_workspace_role
from app.features.workspaces.models import Workspace, WorkspaceMember
from app.features.workspaces.schemas import WorkspaceResponse


def workspace_response(workspace: Workspace, role: str) -> WorkspaceResponse:
    return WorkspaceResponse(
        id=workspace.id,
        name=workspace.name,
        created_by=workspace.created_by,
        created_at=workspace.created_at,
        updated_at=workspace.updated_at,
        role=role,
    )


def create_workspace(
    session: Session, user_id: uuid.UUID, name: str
) -> WorkspaceResponse:
    workspace = Workspace(name=name, created_by=user_id)
    try:
        session.add(workspace)
        session.flush()
        session.add(
            WorkspaceMember(workspace_id=workspace.id, user_id=user_id, role="owner")
        )
        session.flush()
        result = workspace_response(workspace, "owner")
        session.commit()
    except Exception:
        session.rollback()
        raise
    return result


def list_workspaces(session: Session, user_id: uuid.UUID) -> list[WorkspaceResponse]:
    rows = session.execute(
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user_id)
        .order_by(Workspace.created_at.desc(), Workspace.id.desc())
    )
    return [workspace_response(workspace, role) for workspace, role in rows]


def update_workspace(
    session: Session, workspace_id: uuid.UUID, user_id: uuid.UUID, name: str
) -> WorkspaceResponse:
    try:
        workspace, role = require_workspace_role(
            session, workspace_id, user_id, "admin"
        )
        workspace.name = name
        session.flush()
        result = workspace_response(workspace, role)
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise


def delete_workspace(
    session: Session, workspace_id: uuid.UUID, user_id: uuid.UUID
) -> None:
    try:
        workspace, _ = require_workspace_role(session, workspace_id, user_id, "owner")
        # Migration 0002 removes memberships through the database FK cascade.
        session.delete(workspace)
        session.commit()
    except Exception:
        session.rollback()
        raise
