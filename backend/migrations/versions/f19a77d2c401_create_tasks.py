"""Create channel tasks."""

import sqlalchemy as sa
from alembic import op

revision = "f19a77d2c401"
down_revision = "e87d0001c001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "tasks",
        sa.Column(
            "id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("channel_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column(
            "status", sa.String(20), server_default=sa.text("'todo'"), nullable=False
        ),
        sa.Column("assignee_id", sa.Uuid(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint("length(trim(title)) > 0", name="title_not_blank"),
        sa.CheckConstraint(
            "status IN ('todo', 'in_progress', 'done')", name="status_valid"
        ),
        sa.ForeignKeyConstraint(
            ["channel_id", "workspace_id"],
            ["channels.id", "channels.workspace_id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["assignee_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.execute("ALTER TABLE tasks ENABLE ROW LEVEL SECURITY")
    op.create_index(
        "ix_tasks_channel_status_created",
        "tasks",
        ["channel_id", "status", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_tasks_channel_status_created", table_name="tasks")
    op.drop_table("tasks")
