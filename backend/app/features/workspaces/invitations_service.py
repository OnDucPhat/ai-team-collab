"""Keep membership and invitation consumption in one workspace-locked transaction."""

import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.features.auth.models import User
from app.features.workspaces.authorization import require_workspace_role
from app.features.workspaces.invitation_models import Invitation
from app.features.workspaces.models import Workspace, WorkspaceMember
from app.features.workspaces.schemas import WorkspaceResponse
from app.features.workspaces.service import workspace_response


class InvitationConflict(Exception):
    pass


class InvalidInvitation(Exception):
    pass


class InvitationEmailMismatch(Exception):
    pass


def issue_invitation(
    session: Session,
    workspace_id: UUID,
    actor_id: UUID,
    email: str,
    resend: bool = False,
) -> str:
    try:
        require_workspace_role(session, workspace_id, actor_id, "admin")
        existing_member = session.scalar(
            select(WorkspaceMember)
            .join(User, User.id == WorkspaceMember.user_id)
            .where(WorkspaceMember.workspace_id == workspace_id, User.email == email)
        )
        if existing_member is not None:
            raise InvitationConflict
        pending = session.scalar(
            select(Invitation)
            .where(
                Invitation.workspace_id == workspace_id,
                Invitation.email == email,
                Invitation.status == "pending",
            )
            .with_for_update()
        )
        now = datetime.now(UTC)
        if pending is not None:
            if pending.expires_at > now and not resend:
                raise InvitationConflict
            pending.status = "expired"
            session.flush()
        token = secrets.token_urlsafe(32)
        session.add(
            Invitation(
                workspace_id=workspace_id,
                invited_by=actor_id,
                email=email,
                token_hash=hashlib.sha256(token.encode()).hexdigest(),
                status="pending",
                expires_at=now + timedelta(days=7),
            )
        )
        session.commit()
        return token
    except Exception:
        session.rollback()
        raise


def accept_invitation(
    session: Session, actor_id: UUID, token: str
) -> WorkspaceResponse:
    try:
        digest = hashlib.sha256(token.encode()).hexdigest()
        # Discover the workspace without locking the invitation first: every
        # mutation, including deletion and member management, locks workspace first.
        workspace_id = session.scalar(
            select(Invitation.workspace_id).where(Invitation.token_hash == digest)
        )
        if workspace_id is None:
            raise InvalidInvitation
        workspace = session.scalar(
            select(Workspace).where(Workspace.id == workspace_id).with_for_update()
        )
        invitation = session.scalar(
            select(Invitation).where(Invitation.token_hash == digest).with_for_update()
        )
        if (
            workspace is None
            or invitation is None
            or invitation.status != "pending"
            or invitation.expires_at <= datetime.now(UTC)
        ):
            raise InvalidInvitation
        email = session.scalar(select(User.email).where(User.id == actor_id))
        if email != invitation.email:
            raise InvitationEmailMismatch
        membership = session.get(WorkspaceMember, (workspace_id, actor_id))
        if membership is None:
            membership = WorkspaceMember(
                workspace_id=workspace_id, user_id=actor_id, role="member"
            )
            session.add(membership)
        # Never demote someone who acquired a higher role while the invite was pending.
        invitation.status = "accepted"
        session.flush()
        result = workspace_response(workspace, membership.role)
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise
