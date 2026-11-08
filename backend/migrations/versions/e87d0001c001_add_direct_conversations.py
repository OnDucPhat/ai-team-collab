"""Store direct and group conversations as guarded private text channels.

Revision ID: e87d0001c001
Revises: b79e0055c001
"""

import sqlalchemy as sa
from alembic import op

revision = "e87d0001c001"
down_revision = "b79e0055c001"
branch_labels = None
depends_on = None

# The retained previous app reads every channel row as a text or announcement
# channel, so conversations keep type 'text'. Its manage and membership writes
# (rename, archive, topic, organization, add, remove, leave) are blocked here
# unless the conversations service sets app.conversation_write for the transaction.
# Workspace and channel cascades still delete participants, because the parent
# row is already gone when the cascaded delete runs.
CREATE_FUNCTIONS = [
    """
    CREATE FUNCTION reject_conversation_channel_update() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
        IF current_setting('app.conversation_write', true) = 'on' THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'direct and group conversations are fixed'
            USING ERRCODE = 'check_violation';
    END;
    $$
    """,
    """
    CREATE FUNCTION guard_conversation_member_insert() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
        IF current_setting('app.conversation_write', true) = 'on' THEN
            RETURN NEW;
        END IF;
        IF EXISTS (
            SELECT 1 FROM channels
            WHERE id = NEW.channel_id AND conversation_type IS NOT NULL
        ) THEN
            RAISE EXCEPTION 'direct and group conversation participants are fixed'
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END;
    $$
    """,
    """
    CREATE FUNCTION guard_conversation_member_delete() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
        IF current_setting('app.conversation_write', true) = 'on' THEN
            RETURN OLD;
        END IF;
        IF EXISTS (
            SELECT 1 FROM channels
            WHERE id = OLD.channel_id AND conversation_type IS NOT NULL
        ) AND EXISTS (
            SELECT 1 FROM workspace_members
            WHERE workspace_id = OLD.workspace_id AND user_id = OLD.user_id
        ) THEN
            RAISE EXCEPTION 'direct and group conversation participants are fixed'
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN OLD;
    END;
    $$
    """,
]

CREATE_TRIGGERS = [
    """
    CREATE TRIGGER channels_conversation_fixed
    BEFORE UPDATE ON channels
    FOR EACH ROW WHEN (OLD.conversation_type IS NOT NULL)
    EXECUTE FUNCTION reject_conversation_channel_update()
    """,
    """
    CREATE TRIGGER channel_members_conversation_insert
    BEFORE INSERT ON channel_members
    FOR EACH ROW EXECUTE FUNCTION guard_conversation_member_insert()
    """,
    """
    CREATE TRIGGER channel_members_conversation_delete
    BEFORE DELETE ON channel_members
    FOR EACH ROW EXECUTE FUNCTION guard_conversation_member_delete()
    """,
]


def upgrade() -> None:
    op.add_column(
        "channels",
        sa.Column("conversation_type", sa.String(length=12), nullable=True),
    )
    op.create_check_constraint(
        op.f("ck_channels_conversation_type_valid"),
        "channels",
        "conversation_type IS NULL OR conversation_type IN ('direct', 'group')",
    )
    op.create_check_constraint(
        op.f("ck_channels_conversation_private_text"),
        "channels",
        "conversation_type IS NULL OR (type = 'text' AND visibility = 'private')",
    )
    # A direct conversation's name is its sorted participant key, so one pair
    # can never get two conversations even if two requests race.
    op.create_index(
        "uq_channels_direct_key",
        "channels",
        ["workspace_id", "name"],
        unique=True,
        postgresql_where=sa.text("conversation_type = 'direct'"),
    )
    for statement in CREATE_FUNCTIONS:
        op.execute(statement)
    for statement in CREATE_TRIGGERS:
        op.execute(statement)


def downgrade() -> None:
    # The previous schema cannot represent conversations, so a manual database
    # downgrade removes them together with their messages.
    for trigger, table in (
        ("channel_members_conversation_delete", "channel_members"),
        ("channel_members_conversation_insert", "channel_members"),
        ("channels_conversation_fixed", "channels"),
    ):
        op.execute(f"DROP TRIGGER IF EXISTS {trigger} ON {table}")
    op.execute("DROP FUNCTION IF EXISTS guard_conversation_member_delete()")
    op.execute("DROP FUNCTION IF EXISTS guard_conversation_member_insert()")
    op.execute("DROP FUNCTION IF EXISTS reject_conversation_channel_update()")
    op.execute("DELETE FROM channels WHERE conversation_type IS NOT NULL")
    op.drop_index("uq_channels_direct_key", table_name="channels")
    op.drop_constraint(
        op.f("ck_channels_conversation_private_text"), "channels", type_="check"
    )
    op.drop_constraint(
        op.f("ck_channels_conversation_type_valid"), "channels", type_="check"
    )
    op.drop_column("channels", "conversation_type")
