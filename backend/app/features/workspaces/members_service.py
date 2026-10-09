from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.features.auth.models import User
from app.features.workspaces.authorization import (
    WorkspaceForbidden,
    WorkspaceNotFound,
    WorkspaceRole,
    require_workspace_role,
)
from app.features.workspaces.members_schemas import (
    MemberResponse,
    MembersResponse,
    WorkspaceSummary,
)
from app.features.workspaces.models import WorkspaceMember


class LastOwnerConflict(Exception):
    pass


def member_response(member: WorkspaceMember, display_name: str) -> MemberResponse:
    return MemberResponse(
        user_id=member.user_id,
        display_name=display_name,
        role=member.role,
        joined_at=member.joined_at,
    )


def locked_members(session: Session, workspace_id: UUID) -> list[WorkspaceMember]:
    # Every membership mutation first holds the workspace lock, as SCRUM-47 does.
    return list(
        session.scalars(
            select(WorkspaceMember)
            .where(WorkspaceMember.workspace_id == workspace_id)
            .order_by(WorkspaceMember.user_id)
            .with_for_update()
        )
    )


def find_member(members: list[WorkspaceMember], user_id: UUID) -> WorkspaceMember:
    for member in members:
        if member.user_id == user_id:
            return member
    raise WorkspaceNotFound


def protect_last_owner(members: list[WorkspaceMember], target: WorkspaceMember) -> None:
    if (
        target.role == "owner"
        and sum(member.role == "owner" for member in members) <= 1
    ):
        raise LastOwnerConflict


def list_members(
    session: Session, workspace_id: UUID, user_id: UUID
) -> MembersResponse:
    try:
        workspace, _ = require_workspace_role(session, workspace_id, user_id, "member")
        rows = session.execute(
            select(WorkspaceMember, User.display_name)
            .join(User, User.id == WorkspaceMember.user_id)
            .where(WorkspaceMember.workspace_id == workspace_id)
            .order_by(WorkspaceMember.joined_at, WorkspaceMember.user_id)
        )
        result = MembersResponse(
            workspace=WorkspaceSummary(id=workspace.id, name=workspace.name),
            current_user_id=user_id,
            members=[member_response(member, name) for member, name in rows],
        )
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise


def change_role(
    session: Session,
    workspace_id: UUID,
    user_id: UUID,
    target_id: UUID,
    role: WorkspaceRole,
) -> MemberResponse:
    try:
        require_workspace_role(session, workspace_id, user_id, "owner")
        if target_id == user_id:
            raise WorkspaceForbidden
        members = locked_members(session, workspace_id)
        target = find_member(members, target_id)
        if role != "owner":
            protect_last_owner(members, target)
        target.role = role
        session.flush()
        name = session.scalar(select(User.display_name).where(User.id == target_id))
        result = member_response(target, name)
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise


def remove_member(
    session: Session, workspace_id: UUID, user_id: UUID, target_id: UUID
) -> None:
    try:
        _, actor_role = require_workspace_role(session, workspace_id, user_id, "admin")
        if target_id == user_id:
            raise WorkspaceForbidden
        members = locked_members(session, workspace_id)
        target = find_member(members, target_id)
        # Until the owner-removal AC is confirmed, demote another owner first.
        if target.role == "owner" or (target.role == "admin" and actor_role != "owner"):
            raise WorkspaceForbidden
        protect_last_owner(members, target)
        session.delete(target)
        session.flush()
        session.commit()
    except Exception:
        session.rollback()
        raise


def leave_workspace(session: Session, workspace_id: UUID, user_id: UUID) -> None:
    try:
        require_workspace_role(session, workspace_id, user_id, "member")
        members = locked_members(session, workspace_id)
        target = find_member(members, user_id)
        protect_last_owner(members, target)
        session.delete(target)
        session.flush()
        session.commit()
    except Exception:
        session.rollback()
        raise
