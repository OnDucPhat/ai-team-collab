"""Membership authority from ADR-0003, shared by workspace mutations."""

import uuid
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.features.workspaces.models import Workspace, WorkspaceMember

WorkspaceRole = Literal["member", "admin", "owner"]
ROLE_RANK = {"member": 0, "admin": 1, "owner": 2}


class WorkspaceNotFound(Exception):
    pass


class WorkspaceForbidden(Exception):
    pass


def require_workspace_role(
    session: Session,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    minimum_role: WorkspaceRole,
) -> tuple[Workspace, str]:
    # Lock the workspace before its membership. Keep permission and mutation in
    # one transaction so a concurrent deletion/role change cannot invalidate it.
    workspace = session.scalar(
        select(Workspace).where(Workspace.id == workspace_id).with_for_update()
    )
    membership = session.scalar(
        select(WorkspaceMember)
        .where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
        )
        .with_for_update()
    )
    if workspace is None or membership is None:
        raise WorkspaceNotFound
    if ROLE_RANK.get(membership.role, -1) < ROLE_RANK[minimum_role]:
        raise WorkspaceForbidden
    return workspace, membership.role
