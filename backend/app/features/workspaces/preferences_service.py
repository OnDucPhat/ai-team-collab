from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.features.auth.models import User
from app.features.workspaces.authorization import require_workspace_role
from app.features.workspaces.models import WorkspaceMember
from app.features.workspaces.preferences_models import WorkspacePreference


def get_default_workspace(session: Session, user_id: UUID) -> UUID | None:
    return session.scalar(
        select(WorkspacePreference.workspace_id)
        .join(
            WorkspaceMember,
            (WorkspaceMember.workspace_id == WorkspacePreference.workspace_id)
            & (WorkspaceMember.user_id == WorkspacePreference.user_id),
        )
        .where(WorkspacePreference.user_id == user_id)
    )


def set_default_workspace(
    session: Session, user_id: UUID, workspace_id: UUID | None
) -> UUID | None:
    try:
        if workspace_id is not None:
            require_workspace_role(session, workspace_id, user_id, "member")
        # Serialize selections across different workspaces for one account.
        # Workspace locks always come first, matching membership mutations.
        session.scalar(select(User.id).where(User.id == user_id).with_for_update())
        preference = session.get(WorkspacePreference, user_id)
        if workspace_id is None:
            if preference is not None:
                session.delete(preference)
        elif preference is None:
            session.add(WorkspacePreference(user_id=user_id, workspace_id=workspace_id))
        else:
            preference.workspace_id = workspace_id
        session.commit()
        return workspace_id
    except Exception:
        session.rollback()
        raise
