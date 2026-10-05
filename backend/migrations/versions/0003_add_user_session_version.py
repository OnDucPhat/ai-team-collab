"""Add users.session_version for session revocation on logout.

Revision ID: 0003
Revises: 0002

NOTE: #19 also introduces a 0003 migration. Coordinate with @PhucLuu-091005 so
the stack renumbers to a single linear history before both merge.
"""

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "session_version",
            sa.Integer(),
            server_default=sa.text("1"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "session_version")
