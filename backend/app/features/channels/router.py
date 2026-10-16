"""Channel endpoints: create (admin or owner) and visibility-scoped listing."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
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
from app.features.channels import service
from app.features.channels.schemas import ChannelResponse, CreateChannelRequest
from app.features.workspaces.authorization import WorkspaceForbidden, WorkspaceNotFound


class ChannelRoute(APIRoute):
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
    prefix="/workspaces/{workspace_id}/channels",
    tags=["channels"],
    route_class=ChannelRoute,
    dependencies=[Depends(get_current_user)],
    responses={
        401: {"description": "Authentication required"},
        403: {"description": "Insufficient role or untrusted origin"},
        404: {"description": "Workspace not found or not a member"},
    },
)
CurrentUser = Annotated[AuthenticatedUser, Depends(get_current_user)]
DatabaseSession = Annotated[Session, Depends(get_session)]


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=ChannelResponse,
    dependencies=[Depends(require_same_origin)],
)
def create_channel(
    workspace_id: UUID,
    body: CreateChannelRequest,
    user: CurrentUser,
    session: DatabaseSession,
) -> ChannelResponse:
    return service.create_channel(
        session, workspace_id, user.id, body.name, body.visibility
    )


@router.get("", response_model=list[ChannelResponse])
def list_channels(
    workspace_id: UUID, user: CurrentUser, session: DatabaseSession
) -> list[ChannelResponse]:
    return service.list_channels(session, workspace_id, user.id)
