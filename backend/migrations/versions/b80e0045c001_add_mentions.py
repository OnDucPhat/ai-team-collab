"""Expand messages with optional mentions and an independent notification inbox.

Revision ID: b80e0045c001
Revises: f19a77d2c401
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "b80e0045c001"
down_revision = "f19a77d2c401"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "messages",
        sa.Column(
            "mentions",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.create_table(
        "mention_notifications",
        sa.Column(
            "id", sa.Uuid(), server_default=sa.text("gen_random_uuid()"), nullable=False
        ),
        sa.Column("message_id", sa.Uuid(), nullable=False),
        sa.Column("recipient_id", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_mention_notifications")),
        sa.ForeignKeyConstraint(
            ["message_id"],
            ["messages.id"],
            ondelete="CASCADE",
            name=op.f("fk_mention_notifications_message_id_messages"),
        ),
        sa.ForeignKeyConstraint(
            ["recipient_id"],
            ["users.id"],
            ondelete="CASCADE",
            name=op.f("fk_mention_notifications_recipient_id_users"),
        ),
        sa.UniqueConstraint(
            "message_id", "recipient_id", name="uq_mention_notification"
        ),
    )
    op.create_index(
        "ix_mention_notifications_inbox",
        "mention_notifications",
        ["recipient_id", "created_at", "id"],
    )
    op.execute("ALTER TABLE mention_notifications ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("mention_notifications")
    op.drop_column("messages", "mentions")
