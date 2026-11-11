from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.core.csrf import require_same_origin
from app.core.database import get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.tasks import service
from app.features.tasks.schemas import TaskCreate, TaskResponse, TaskUpdate

router = APIRouter(
    prefix="/workspaces/{workspace_id}/channels/{channel_id}/tasks", tags=["tasks"]
)
User = Annotated[AuthenticatedUser, Depends(get_current_user)]
Db = Annotated[Session, Depends(get_session)]


@router.get("", response_model=list[TaskResponse])
def list_tasks(workspace_id: UUID, channel_id: UUID, user: User, session: Db):
    return service.list_tasks(session, workspace_id, channel_id, user.id)


@router.post(
    "",
    response_model=TaskResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_same_origin)],
)
def create_task(
    workspace_id: UUID, channel_id: UUID, body: TaskCreate, user: User, session: Db
):
    return service.create_task(session, workspace_id, channel_id, user.id, body)


@router.patch(
    "/{task_id}",
    response_model=TaskResponse,
    dependencies=[Depends(require_same_origin)],
)
def update_task(
    workspace_id: UUID,
    channel_id: UUID,
    task_id: UUID,
    body: TaskUpdate,
    user: User,
    session: Db,
):
    return service.update_task(
        session, workspace_id, channel_id, task_id, user.id, body
    )


@router.delete(
    "/{task_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_same_origin)],
)
def delete_task(
    workspace_id: UUID, channel_id: UUID, task_id: UUID, user: User, session: Db
):
    service.delete_task(session, workspace_id, channel_id, task_id, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
