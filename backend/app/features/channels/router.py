"""Channel endpoints: create (admin or owner) and visibility-scoped listing."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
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
from app.features.channels.schemas import (
    AddChannelMemberRequest,
    ChannelDiscoveryResponse,
    ChannelMemberResponse,
    ChannelMembersResponse,
    ChannelResponse,
    CreateChannelRequest,
)
from app.features.workspaces.authorization import WorkspaceForbidden, WorkspaceNotFound


class ChannelRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request):
            try:
                response = await handler(request)
            except WorkspaceNotFound:
                response = JSONResponse(
                    {"detail": "Workspace or member not found."}, status_code=404
                )
            except service.ChannelNotFound:
                response = JSONResponse(
                    {"detail": "Channel not found."}, status_code=404
                )
            except service.ChannelMemberNotFound:
                response = JSONResponse(
                    {"detail": "Channel member not found."}, status_code=404
                )
            except service.ChannelMemberConflict:
                response = JSONResponse(
                    {"detail": "User is already a channel member."}, status_code=409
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


@router.get("/discover", response_model=list[ChannelDiscoveryResponse])
def discover_channels(
    workspace_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    q: Annotated[str | None, Query(max_length=100)] = None,
) -> list[ChannelDiscoveryResponse]:
    return service.discover_channels(session, workspace_id, user.id, q)


@router.get("/{channel_id}/members", response_model=ChannelMembersResponse)
def list_members(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
) -> ChannelMembersResponse:
    return service.list_members(session, workspace_id, channel_id, user.id)


@router.post(
    "/{channel_id}/members",
    status_code=status.HTTP_201_CREATED,
    response_model=ChannelMemberResponse,
    dependencies=[Depends(require_same_origin)],
    responses={409: {"description": "The user is already a channel member"}},
)
def add_member(
    workspace_id: UUID,
    channel_id: UUID,
    body: AddChannelMemberRequest,
    user: CurrentUser,
    session: DatabaseSession,
) -> ChannelMemberResponse:
    return service.add_member(
        session, workspace_id, channel_id, user.id, body.user_id
    )


@router.post(
    "/{channel_id}/join",
    status_code=status.HTTP_201_CREATED,
    response_model=ChannelMemberResponse,
    dependencies=[Depends(require_same_origin)],
    responses={409: {"description": "The caller is already a channel member"}},
)
def join_channel(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
) -> ChannelMemberResponse:
    return service.join_channel(session, workspace_id, channel_id, user.id)


@router.delete(
    "/{channel_id}/members/me",
    status_code=204,
    response_class=Response,
    dependencies=[Depends(require_same_origin)],
)
def leave_channel(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
) -> Response:
    service.leave_channel(session, workspace_id, channel_id, user.id)
    return Response(status_code=204)


@router.delete(
    "/{channel_id}/members/{user_id}",
    status_code=204,
    response_class=Response,
    dependencies=[Depends(require_same_origin)],
)
def remove_member(
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
) -> Response:
    service.remove_member(session, workspace_id, channel_id, user.id, user_id)
    return Response(status_code=204)
