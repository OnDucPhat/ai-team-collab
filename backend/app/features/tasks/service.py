from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.features.auth.models import User as UserModel
from app.features.channels.models import Channel, ChannelMember
from app.features.tasks.models import Task
from app.features.tasks.schemas import TaskCreate, TaskUpdate
from app.features.workspaces.models import WorkspaceMember


def _access(
    session: Session, workspace_id: UUID, channel_id: UUID, user_id: UUID
) -> None:
    workspace_member = session.get(WorkspaceMember, (workspace_id, user_id))
    channel = session.scalar(
        select(Channel).where(
            Channel.id == channel_id,
            Channel.workspace_id == workspace_id,
            Channel.archived_at.is_(None),
            Channel.conversation_type.is_(None),
        )
    )
    member = session.get(ChannelMember, (channel_id, workspace_id, user_id))
    if workspace_member is None or channel is None or member is None:
        raise HTTPException(404, "Channel not found.")


def _response(session: Session, task: Task) -> dict:
    name = (
        session.scalar(
            select(UserModel.display_name).where(UserModel.id == task.assignee_id)
        )
        if task.assignee_id
        else None
    )
    return {
        "id": task.id,
        "workspace_id": task.workspace_id,
        "channel_id": task.channel_id,
        "title": task.title,
        "description": task.description,
        "status": task.status,
        "assignee_id": task.assignee_id,
        "assignee_name": name,
        "created_by": task.created_by,
        "created_at": task.created_at,
        "updated_at": task.updated_at,
    }


def _title(title: str) -> str:
    if not title.strip():
        raise HTTPException(422, "Title must not be blank.")
    return title.strip()


def _check_assignee(
    session: Session, workspace_id: UUID, channel_id: UUID, assignee_id: UUID | None
) -> None:
    if assignee_id and not session.get(
        ChannelMember, (channel_id, workspace_id, assignee_id)
    ):
        raise HTTPException(422, "Assignee must be a channel member.")


def list_tasks(session: Session, workspace_id: UUID, channel_id: UUID, user_id: UUID):
    _access(session, workspace_id, channel_id, user_id)
    rows = session.scalars(
        select(Task)
        .where(Task.workspace_id == workspace_id, Task.channel_id == channel_id)
        .order_by(Task.created_at, Task.id)
    ).all()
    return [_response(session, item) for item in rows]


def create_task(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    body: TaskCreate,
):
    _access(session, workspace_id, channel_id, user_id)
    title = _title(body.title)
    _check_assignee(session, workspace_id, channel_id, body.assignee_id)
    task = Task(
        workspace_id=workspace_id,
        channel_id=channel_id,
        title=title,
        description=body.description,
        status=body.status,
        assignee_id=body.assignee_id,
        created_by=user_id,
    )
    session.add(task)
    session.commit()
    session.refresh(task)
    return _response(session, task)


def update_task(
    session: Session,
    workspace_id: UUID,
    channel_id: UUID,
    task_id: UUID,
    user_id: UUID,
    body: TaskUpdate,
):
    _access(session, workspace_id, channel_id, user_id)
    task = session.scalar(
        select(Task)
        .where(
            Task.id == task_id,
            Task.workspace_id == workspace_id,
            Task.channel_id == channel_id,
        )
        .with_for_update()
    )
    if task is None:
        raise HTTPException(404, "Task not found.")
    changes = body.model_dump(exclude_unset=True)
    if "title" in changes:
        changes["title"] = _title(changes["title"])
    if "assignee_id" in changes:
        _check_assignee(session, workspace_id, channel_id, changes["assignee_id"])
    for name, value in changes.items():
        setattr(task, name, value)
    session.commit()
    session.refresh(task)
    return _response(session, task)


def delete_task(
    session: Session, workspace_id: UUID, channel_id: UUID, task_id: UUID, user_id: UUID
):
    _access(session, workspace_id, channel_id, user_id)
    task = session.scalar(
        select(Task)
        .where(
            Task.id == task_id,
            Task.workspace_id == workspace_id,
            Task.channel_id == channel_id,
        )
        .with_for_update()
    )
    if task is None:
        raise HTTPException(404, "Task not found.")
    session.delete(task)
    session.commit()
