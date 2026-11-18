"""Model registry: import all mapped entities for Alembic discovery."""

from app.features.auth.models import PasswordResetToken, User
from app.features.channels.models import Channel, ChannelMember
from app.features.messages.attachment_models import Attachment
from app.features.messages.models import Message
from app.features.messages.reactions_models import MessageReaction
from app.features.notifications.models import MentionNotification
from app.features.profile.models import UserAvatar
from app.features.tasks.models import Task
from app.features.workspaces.invitation_models import Invitation
from app.features.workspaces.models import Workspace, WorkspaceMember
from app.features.workspaces.preferences_models import WorkspacePreference

__all__ = [
    "Attachment",
    "Channel",
    "ChannelMember",
    "Invitation",
    "Message",
    "MessageReaction",
    "MentionNotification",
    "PasswordResetToken",
    "User",
    "UserAvatar",
    "Task",
    "Workspace",
    "WorkspaceMember",
    "WorkspacePreference",
]
