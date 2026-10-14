"""Model registry: import all mapped entities for Alembic discovery."""

from app.features.auth.models import PasswordResetToken, User
from app.features.profile.models import UserAvatar
from app.features.workspaces.invitation_models import Invitation
from app.features.workspaces.models import Workspace, WorkspaceMember
from app.features.workspaces.preferences_models import WorkspacePreference

__all__ = [
    "Invitation",
    "PasswordResetToken",
    "User",
    "UserAvatar",
    "Workspace",
    "WorkspaceMember",
    "WorkspacePreference",
]
