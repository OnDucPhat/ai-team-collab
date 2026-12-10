"""Private message attachment metadata and durable provider cleanup references.

Revision ID: c86e0066c001
Revises: b80e0045c001
"""

import sqlalchemy as sa
from alembic import op

revision = "c86e0066c001"
down_revision = "b80e0045c001"
branch_labels = None
depends_on = None

DELETED = "deleted_at IS NOT NULL AND content = ''"
# b80e0045c001 kept the #63 nonblank live-text rule. A live message may now
# carry files only; a deleted message still keeps only an empty row.
STATE = f"(deleted_at IS NULL AND length(content) BETWEEN 0 AND 5000) OR ({DELETED})"
PREVIOUS = (
    f"(deleted_at IS NULL AND length(trim(content)) BETWEEN 1 AND 5000) OR ({DELETED})"
)


def upgrade():
    op.create_table(
        "message_attachments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "channel_id",
            sa.Uuid(),
            sa.ForeignKey("channels.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "owner_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "message_id",
            sa.Uuid(),
            sa.ForeignKey("messages.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("upload_request_id", sa.Uuid(), nullable=False),
        sa.Column("digest", sa.String(64), nullable=False),
        sa.Column("filename", sa.String(180), nullable=False),
        sa.Column("content_type", sa.String(150), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("public_id", sa.String(200), nullable=False, unique=True),
        sa.Column("resource_type", sa.String(10), nullable=False),
        sa.Column("file_format", sa.String(20), nullable=False),
        sa.Column("preview_size", sa.Integer(), nullable=False),
        sa.Column("state", sa.String(10), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "owner_id", "channel_id", "upload_request_id", name="uq_attachment_retry"
        ),
        sa.UniqueConstraint("message_id", "position", name="uq_attachment_position"),
        sa.CheckConstraint(
            "state IN ('uploading','ready','attached','deleting')", name="state_valid"
        ),
        sa.CheckConstraint("size BETWEEN 1 AND 10000000", name="size_valid"),
    )
    op.create_index(
        "ix_attachments_expiry", "message_attachments", ["state", "expires_at"]
    )
    op.create_index(
        "ix_attachments_message", "message_attachments", ["message_id", "position"]
    )
    op.create_index(
        "ix_attachments_owner", "message_attachments", ["owner_id", "state"]
    )
    op.execute("ALTER TABLE message_attachments ENABLE ROW LEVEL SECURITY")
    op.drop_constraint(op.f("ck_messages_content_state"), "messages", type_="check")
    op.create_check_constraint(op.f("ck_messages_content_state"), "messages", STATE)


def downgrade():
    # This is intentionally blocked when attachment-only data would be invalid.
    # Application rollback never invokes schema downgrade.
    op.drop_constraint(op.f("ck_messages_content_state"), "messages", type_="check")
    op.create_check_constraint(op.f("ck_messages_content_state"), "messages", PREVIOUS)
    op.drop_table("message_attachments")
