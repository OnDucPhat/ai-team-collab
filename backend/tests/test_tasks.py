import pytest
from test_channels import act_as

pytest_plugins = ["test_channels"]

ORIGIN = {"Origin": "http://testserver"}


@pytest.fixture
def task_context(channel_client):
    client, app, ids, workspace_id = channel_client
    response = client.post(
        f"/workspaces/{workspace_id}/channels",
        json={"name": "Tasks", "visibility": "private"},
        headers=ORIGIN,
    )
    assert response.status_code == 201
    return (
        client,
        app,
        ids,
        workspace_id,
        response.json()["id"],
        f"/workspaces/{workspace_id}/channels/{response.json()['id']}/tasks",
    )


@pytest.mark.skipif(
    not __import__("os").environ.get("TEST_DATABASE_URL"),
    reason="TEST_DATABASE_URL is not set",
)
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


@pytest.mark.skipif(
    not __import__("os").environ.get("TEST_DATABASE_URL"),
    reason="TEST_DATABASE_URL is not set",
)
def test_task_rejects_nonmember_assignee(task_context):
    client, _, ids, _, _, path = task_context
    response = client.post(
        path, json={"title": "Task", "assignee_id": str(ids["dave"])}, headers=ORIGIN
    )
    assert response.status_code == 422


@pytest.mark.skipif(
    not __import__("os").environ.get("TEST_DATABASE_URL"),
    reason="TEST_DATABASE_URL is not set",
)
def test_task_writes_require_same_origin(task_context):
    client, _, _, _, _, path = task_context
    assert client.post(path, json={"title": "Task"}).status_code == 403
