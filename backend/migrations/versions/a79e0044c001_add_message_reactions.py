"""Add message reactions without changing legacy tables or contracts.

Revision ID: a79e0044c001
Revises: 4b5e89fafe4a
"""

import sqlalchemy as sa
from alembic import op

revision = "a79e0044c001"
down_revision = "4b5e89fafe4a"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "message_reactions",
        sa.Column("message_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("emoji", sa.String(32), nullable=False),
        sa.PrimaryKeyConstraint(
            "message_id", "user_id", "emoji", name=op.f("pk_message_reactions")
        ),
        sa.ForeignKeyConstraint(
            ["message_id"],
            ["messages.id"],
            ondelete="CASCADE",
            name=op.f("fk_message_reactions_message_id_messages"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            ondelete="CASCADE",
            name=op.f("fk_message_reactions_user_id_users"),
        ),
        sa.CheckConstraint(
            "length(emoji) BETWEEN 1 AND 32",
            name=op.f("ck_message_reactions_emoji_length"),
        ),
    )
    op.execute("ALTER TABLE message_reactions ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("message_reactions")
