"""Model registry: import all mapped entities for Alembic discovery."""

from app.features.auth.models import PasswordResetToken, User
from app.features.profile.models import UserAvatar
from app.features.workspaces.models import Workspace, WorkspaceMember

__all__ = ["PasswordResetToken", "User", "UserAvatar", "Workspace", "WorkspaceMember"]
