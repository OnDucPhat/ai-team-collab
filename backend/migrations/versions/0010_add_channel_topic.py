"""Add an optional channel topic without changing existing channel writes.

Revision ID: 0010
Revises: 0009
"""

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("channels", sa.Column("topic", sa.String(250), nullable=True))


def downgrade() -> None:
    op.drop_column("channels", "topic")
