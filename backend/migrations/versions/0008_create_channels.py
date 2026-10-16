"""Create channels and channel membership.

Revision ID: 0008
Revises: 0007
"""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "channels",
        sa.Column(
            "id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("visibility", sa.String(10), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_channels")),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            ondelete="CASCADE",
            name=op.f("fk_channels_workspace_id_workspaces"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], name=op.f("fk_channels_created_by_users")
        ),
        # A composite foreign key from channel_members references these columns.
        sa.UniqueConstraint("id", "workspace_id", name="uq_channels_id_workspace_id"),
        sa.CheckConstraint(
            "length(trim(name)) > 0", name=op.f("ck_channels_name_not_blank")
        ),
        sa.CheckConstraint(
            "visibility IN ('public', 'private')",
            name=op.f("ck_channels_visibility_valid"),
        ),
    )
    op.create_table(
        "channel_members",
        sa.Column("channel_id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column(
            "joined_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint(
            "channel_id", "workspace_id", "user_id", name=op.f("pk_channel_members")
        ),
        # The channel is in the workspace, and the member belongs to that workspace.
        sa.ForeignKeyConstraint(
            ["channel_id", "workspace_id"],
            ["channels.id", "channels.workspace_id"],
            ondelete="CASCADE",
            name="fk_channel_members_channel_id_channels",
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id", "user_id"],
            ["workspace_members.workspace_id", "workspace_members.user_id"],
            ondelete="CASCADE",
            name="fk_channel_members_workspace_id_workspace_members",
        ),
    )
    op.create_index(op.f("ix_channel_members_user_id"), "channel_members", ["user_id"])
    op.execute("ALTER TABLE channels ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE channel_members ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("channel_members")
    op.drop_table("channels")
