"""add channel announcement type

Revision ID: 4b5e89fafe4a
Revises: dc2355470d78
Create Date: 2026-10-29 20:12:22.377958

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "4b5e89fafe4a"
down_revision: str | Sequence[str] | None = "dc2355470d78"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "channels",
        sa.Column(
            "type", sa.String(12), nullable=False, server_default=sa.text("'text'")
        ),
    )
    op.create_check_constraint(
        op.f("ck_channels_type_valid"), "channels", "type IN ('text', 'announcement')"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_channels_type_valid"), "channels", type_="check")
    op.drop_column("channels", "type")
