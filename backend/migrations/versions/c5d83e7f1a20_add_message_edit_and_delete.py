"""Track message edits and deletions with additive, rollback-safe columns.

Revision ID: c5d83e7f1a20
Revises: a79e0044c001
"""

import sqlalchemy as sa
from alembic import op

revision = "c5d83e7f1a20"
down_revision = "a79e0044c001"
branch_labels = None
depends_on = None

LIVE = "length(trim(content)) BETWEEN 1 AND 5000"
# A deleted message keeps its row so replies stay in their thread, but its text
# is erased. The previous release never sets deleted_at, so its writes still pass.
STATE = f"(deleted_at IS NULL AND {LIVE}) OR (deleted_at IS NOT NULL AND content = '')"


def upgrade() -> None:
    op.add_column(
        "messages", sa.Column("edited_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column(
        "messages", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_check_constraint(op.f("ck_messages_content_state"), "messages", STATE)
    op.drop_constraint(op.f("ck_messages_content_length"), "messages", type_="check")


def downgrade() -> None:
    op.drop_constraint(op.f("ck_messages_content_state"), "messages", type_="check")
    op.execute("UPDATE messages SET content = '[deleted]' WHERE deleted_at IS NOT NULL")
    op.create_check_constraint(op.f("ck_messages_content_length"), "messages", LIVE)
    op.drop_column("messages", "deleted_at")
    op.drop_column("messages", "edited_at")
