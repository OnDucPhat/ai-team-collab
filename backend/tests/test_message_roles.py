import test_messages
from sqlalchemy import text
from test_message_replies import send
from test_messages import ORIGIN, act_as, make_channel, path, requires_database

from app.core.database import get_engine

channel_client = test_messages.channel_client


@requires_database
def test_message_roles_follow_current_membership_including_former_authors(
    channel_client,
):
    client, app, ids, workspace = channel_client
    base = path(workspace, make_channel(client, workspace)["id"])
    root = send(client, base).json()
    assert root["author_role"] == "owner"
    endpoint = base + "/" + root["id"] + "/replies"
    assert send(client, endpoint).json()["author_role"] == "owner"
    with get_engine().begin() as connection:
        connection.execute(
            text(
                "UPDATE workspace_members SET role='admin' "
                "WHERE workspace_id=:w AND user_id=:u"
            ),
            {"w": workspace, "u": ids["alice"]},
        )
    assert client.get(base).json()["items"][0]["author_role"] == "admin"
    page = client.get(endpoint).json()
    assert page["parent"]["author_role"] == "admin"
    assert page["items"][0]["author_role"] == "admin"
    assert (
        client.post(
            base.removesuffix("/messages") + "/members",
            json={"user_id": str(ids["bob"])},
            headers=ORIGIN,
        ).status_code
        == 201
    )
    with get_engine().begin() as connection:
        connection.execute(
            text("DELETE FROM channel_members WHERE user_id=:u"), {"u": ids["alice"]}
        )
        connection.execute(
            text("DELETE FROM workspace_members WHERE workspace_id=:w AND user_id=:u"),
            {"w": workspace, "u": ids["alice"]},
        )
    act_as(app, ids["bob"])
    assert client.get(base).json()["items"][0]["author_role"] is None
    assert client.get(endpoint).json()["parent"]["author_role"] is None
