"""Store ownership of Cloudinary profile avatars."""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_avatars",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("public_id", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_user_avatars_user_id_users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", name="pk_user_avatars"),
        sa.UniqueConstraint("public_id", name="uq_user_avatars_public_id"),
    )
    op.execute("ALTER TABLE user_avatars ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("user_avatars")
