"""Workspace lifecycle endpoints with verified identity and role enforcement."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.exception_handlers import (
    http_exception_handler,
    request_validation_exception_handler,
)
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlalchemy.orm import Session

from app.core.csrf import require_same_origin
from app.core.database import get_session
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.workspaces import preferences_service, service
from app.features.workspaces.authorization import WorkspaceForbidden, WorkspaceNotFound
from app.features.workspaces.schemas import (
    CreateWorkspaceRequest,
    DefaultWorkspaceRequest,
    DefaultWorkspaceResponse,
    UpdateWorkspaceRequest,
    WorkspaceResponse,
)


class WorkspaceRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request):
            try:
                response = await handler(request)
            except WorkspaceNotFound:
                response = JSONResponse(
                    {"detail": "Workspace not found."}, status_code=404
                )
            except WorkspaceForbidden:
                response = JSONResponse(
                    {"detail": "Insufficient workspace permissions."}, status_code=403
                )
            except HTTPException as error:
                response = await http_exception_handler(request, error)
            except RequestValidationError as error:
                response = await request_validation_exception_handler(request, error)
            response.headers["Cache-Control"] = "no-store"
            return response

        return handle


router = APIRouter(
    prefix="/workspaces",
    tags=["workspaces"],
    route_class=WorkspaceRoute,
    dependencies=[Depends(get_current_user)],
)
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


@router.get("/default", response_model=DefaultWorkspaceResponse)
def get_default_workspace(
    user: CurrentUser, session: DatabaseSession
) -> DefaultWorkspaceResponse:
    return DefaultWorkspaceResponse(
        workspace_id=preferences_service.get_default_workspace(session, user.id)
    )


@router.put(
    "/default",
    response_model=DefaultWorkspaceResponse,
    dependencies=[Depends(require_same_origin)],
)
def set_default_workspace(
    body: DefaultWorkspaceRequest, user: CurrentUser, session: DatabaseSession
) -> DefaultWorkspaceResponse:
    return DefaultWorkspaceResponse(
        workspace_id=preferences_service.set_default_workspace(
            session, user.id, body.workspace_id
        )
    )


@router.patch(
    "/{workspace_id}",
    response_model=WorkspaceResponse,
    dependencies=[Depends(require_same_origin)],
    responses={
        401: {"description": "Authentication required"},
        403: {"description": "Admin role required or untrusted origin"},
        404: {"description": "Workspace not found or not a member"},
    },
)
def update_workspace(
    workspace_id: UUID,
    body: UpdateWorkspaceRequest,
    user: CurrentUser,
    session: DatabaseSession,
) -> WorkspaceResponse:
    return service.update_workspace(session, workspace_id, user.id, body.name)


@router.delete(
    "/{workspace_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    dependencies=[Depends(require_same_origin)],
    responses={
        401: {"description": "Authentication required"},
        403: {"description": "Owner role required or untrusted origin"},
        404: {"description": "Workspace not found or not a member"},
    },
)
def delete_workspace(
    workspace_id: UUID, user: CurrentUser, session: DatabaseSession
) -> Response:
    service.delete_workspace(session, workspace_id, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
