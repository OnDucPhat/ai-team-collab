"""Allow direct and group conversations as member-only channel types.

Revision ID: e87d0001c001
Revises: a79e0044c001
"""

import sqlalchemy as sa
from alembic import op

revision = "e87d0001c001"
down_revision = "a79e0044c001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint(op.f("ck_channels_type_valid"), "channels", type_="check")
    op.create_check_constraint(
        op.f("ck_channels_type_valid"),
        "channels",
        "type IN ('text', 'announcement', 'direct', 'group')",
    )
    # A direct conversation's name is its sorted participant key, so one pair
    # can never get two conversations even if two requests race.
    op.create_index(
        "uq_channels_direct_key",
        "channels",
        ["workspace_id", "name"],
        unique=True,
        postgresql_where=sa.text("type = 'direct'"),
    )


def downgrade() -> None:
    # The previous schema cannot represent conversations, so a manual database
    # downgrade removes them together with their messages.
    op.drop_index("uq_channels_direct_key", table_name="channels")
    op.execute("DELETE FROM channels WHERE type IN ('direct', 'group')")
    op.drop_constraint(op.f("ck_channels_type_valid"), "channels", type_="check")
    op.create_check_constraint(
        op.f("ck_channels_type_valid"), "channels", "type IN ('text', 'announcement')"
    )
