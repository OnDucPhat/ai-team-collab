"""Create a workspace and list the caller's memberships."""

from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.database import get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.workspaces import service
from app.features.workspaces.schemas import CreateWorkspaceRequest, WorkspaceResponse

router = APIRouter(prefix="/workspaces", tags=["workspaces"])
CurrentUser = Annotated[AuthenticatedUser, Depends(get_current_user)]
DatabaseSession = Annotated[Session, Depends(get_session)]


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=WorkspaceResponse,
    responses={401: {"description": "Authentication required"}},
)
def create_workspace(
    body: CreateWorkspaceRequest, user: CurrentUser, session: DatabaseSession
) -> WorkspaceResponse:
    return service.create_workspace(session, user.id, body.name)


@router.get(
    "",
    response_model=list[WorkspaceResponse],
    responses={401: {"description": "Authentication required"}},
)
def list_workspaces(
    user: CurrentUser, session: DatabaseSession
) -> list[WorkspaceResponse]:
    return service.list_workspaces(session, user.id)
