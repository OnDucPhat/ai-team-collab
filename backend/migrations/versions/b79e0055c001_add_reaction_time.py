"""Add nullable reaction times while preserving unknown historical times.

Revision ID: b79e0055c001
Revises: a79e0044c001
"""

import sqlalchemy as sa
from alembic import op

revision = "b79e0055c001"
down_revision = "a79e0044c001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Adding the default separately avoids assigning invented times to old rows.
    op.add_column(
        "message_reactions",
        sa.Column("reacted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.alter_column(
        "message_reactions", "reacted_at", server_default=sa.text("clock_timestamp()")
    )
    op.create_index(
        "ix_message_reactions_people_time",
        "message_reactions",
        ["message_id", "emoji", sa.text("reacted_at ASC NULLS FIRST"), "user_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_message_reactions_people_time", table_name="message_reactions")
    op.drop_column("message_reactions", "reacted_at")
