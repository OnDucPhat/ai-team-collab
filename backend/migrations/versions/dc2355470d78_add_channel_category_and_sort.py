"""add channel category and sort

Revision ID: dc2355470d78
Revises: 0010
Create Date: 2026-10-20 17:56:50.465563

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "dc2355470d78"
down_revision: str | Sequence[str] | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("channels", sa.Column("category", sa.String(100), nullable=True))
    op.add_column(
        "channels",
        sa.Column("sort", sa.Integer(), server_default=sa.text("0"), nullable=False),
    )
    op.create_check_constraint(
        op.f("ck_channels_sort_nonnegative"), "channels", "sort >= 0"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_channels_sort_nonnegative"), "channels", type_="check")
    op.drop_column("channels", "sort")
    op.drop_column("channels", "category")
