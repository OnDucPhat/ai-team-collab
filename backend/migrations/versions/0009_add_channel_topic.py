"""Add an optional channel topic without changing existing channel writes.

Revision ID: 0009
Revises: 0008
"""

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("channels", sa.Column("topic", sa.String(250), nullable=True))


def downgrade() -> None:
    op.drop_column("channels", "topic")
