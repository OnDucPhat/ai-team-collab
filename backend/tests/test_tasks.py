import uuid

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session
from test_channels import ORIGIN, act_as, requires_database

from app.core.database import get_engine
from app.features.channels.models import ChannelMember

pytest_plugins = ["test_channels"]


def add_channel_member(workspace_id, channel_id, user_id):
    with Session(get_engine()) as session:
        session.add(
            ChannelMember(
                channel_id=uuid.UUID(channel_id),
                workspace_id=workspace_id,
                user_id=user_id,
            )
        )
        session.commit()


def tasks_url(workspace_id, channel_id):
    return f"/workspaces/{workspace_id}/channels/{channel_id}/tasks"


@pytest.fixture
def task_context(channel_client):
    client, app, ids, workspace_id = channel_client
    response = client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": "Tasks", "visibility": "private"},
        headers=ORIGIN,
    )
    assert response.status_code == 201
    channel_id = response.json()["id"]
    add_channel_member(workspace_id, channel_id, ids["bob"])
    return (
        client,
        app,
        ids,
        workspace_id,
        channel_id,
        tasks_url(workspace_id, channel_id),
    )


def create(client, path, **body):
    response = client.post(path, json={"title": "Task", **body}, headers=ORIGIN)
    assert response.status_code == 201, response.text
    return response.json()


@requires_database
def test_task_crud_and_channel_membership(task_context):
    client, app, ids, workspace_id, channel_id, path = task_context
    created = client.post(
        path, json={"title": "  Ship MVP ", "description": "Board"}, headers=ORIGIN
    )
    assert created.status_code == 201
    task = created.json()
    assert task["title"] == "Ship MVP"
    assert task["status"] == "todo"
    updated = client.patch(
        f"{path}/{task['id']}",
        json={
            "title": "Ship MVP",
            "description": None,
            "status": "in_progress",
            "assignee_id": str(ids["bob"]),
        },
        headers=ORIGIN,
    )
    assert updated.status_code == 200
    assert updated.json()["assignee_name"] == "Bob"
    assert client.get(path).json()[0]["status"] == "in_progress"
    assert client.delete(f"{path}/{task['id']}", headers=ORIGIN).status_code == 204
    assert client.get(path).json() == []
    act_as(app, ids["dave"])
    assert client.get(path).status_code == 404


@requires_database
def test_patch_changes_only_the_fields_it_sends(task_context):
    client, _, ids, _, _, path = task_context
    task = create(
        client,
        path,
        description="Keep me",
        status="in_progress",
        assignee_id=str(ids["bob"]),
    )
    url = f"{path}/{task['id']}"

    renamed = client.patch(url, json={"title": " Renamed "}, headers=ORIGIN)
    assert renamed.status_code == 200
    assert renamed.json() | {"updated_at": None} == task | {
        "title": "Renamed",
        "updated_at": None,
    }

    moved = client.patch(url, json={"status": "done"}, headers=ORIGIN).json()
    assert (moved["title"], moved["status"]) == ("Renamed", "done")
    assert moved["description"] == "Keep me"
    assert moved["assignee_id"] == str(ids["bob"])

    cleared = client.patch(
        url, json={"description": None, "assignee_id": None}, headers=ORIGIN
    ).json()
    assert (cleared["description"], cleared["assignee_id"]) == (None, None)
    assert (cleared["title"], cleared["status"]) == ("Renamed", "done")


@requires_database
@pytest.mark.parametrize(
    "body",
    [
        {"title": None},
        {"status": None},
        {"title": "   "},
        {"status": "blocked"},
        {"unknown": "field"},
    ],
)
def test_patch_rejects_invalid_fields_without_changing_the_task(task_context, body):
    client, _, _, _, _, path = task_context
    task = create(client, path, title="Original")
    response = client.patch(f"{path}/{task['id']}", json=body, headers=ORIGIN)
    assert response.status_code == 422
    assert client.get(path).json() == [task]


@requires_database
@pytest.mark.parametrize("assignee", ["carol", "dave"])
def test_task_assignee_must_be_a_channel_member(task_context, assignee):
    client, _, ids, _, _, path = task_context
    response = client.post(
        path,
        json={"title": "Task", "assignee_id": str(ids[assignee])},
        headers=ORIGIN,
    )
    assert response.status_code == 422
    task = create(client, path)
    response = client.patch(
        f"{path}/{task['id']}",
        json={"assignee_id": str(ids[assignee])},
        headers=ORIGIN,
    )
    assert response.status_code == 422
    assert client.get(path).json() == [task]


@requires_database
def test_workspace_member_outside_the_channel_cannot_use_its_tasks(task_context):
    client, app, ids, _, _, path = task_context
    task = create(client, path)
    act_as(app, ids["carol"])
    url = f"{path}/{task['id']}"
    assert client.get(path).status_code == 404
    assert client.post(path, json={"title": "X"}, headers=ORIGIN).status_code == 404
    assert client.patch(url, json={"title": "X"}, headers=ORIGIN).status_code == 404
    assert client.delete(url, headers=ORIGIN).status_code == 404
    act_as(app, ids["alice"])
    assert client.get(path).json() == [task]


@requires_database
def test_conversations_have_no_tasks_even_for_participants(channel_client):
    client, app, ids, workspace_id = channel_client
    conversations = [
        client.post(
            f"/workspaces/{workspace_id}/conversations",
            json={"user_ids": [str(user_id) for user_id in members]},
            headers=ORIGIN,
        )
        for members in ([ids["bob"]], [ids["bob"], ids["carol"]])
    ]
    assert [response.status_code for response in conversations] == [201, 201]
    for actor in ("alice", "bob"):
        act_as(app, ids[actor])
        for conversation in conversations:
            path = tasks_url(workspace_id, conversation.json()["id"])
            assert client.get(path).status_code == 404
            response = client.post(path, json={"title": "X"}, headers=ORIGIN)
            assert response.status_code == 404
    with get_engine().connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM tasks")) == 0


@requires_database
def test_task_writes_require_same_origin(task_context):
    client, _, _, _, _, path = task_context
    assert client.post(path, json={"title": "Task"}).status_code == 403
    task = create(client, path, title="Original")
    url = f"{path}/{task['id']}"
    assert client.patch(url, json={"title": "Changed"}).status_code == 403
    assert client.delete(url).status_code == 403
    cross_site = {"Origin": "https://attacker.example"}
    assert (
        client.patch(url, json={"title": "Changed"}, headers=cross_site).status_code
        == 403
    )
    assert client.delete(url, headers=cross_site).status_code == 403
    assert client.get(path).json() == [task]


@requires_database
def test_tasks_table_has_row_level_security(task_context):
    with get_engine().connect() as connection:
        assert connection.scalar(
            text("SELECT relrowsecurity FROM pg_class WHERE relname = 'tasks'")
        )
