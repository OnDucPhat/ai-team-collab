"""Session-authenticated channel lifecycle endpoints."""

import logging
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
from starlette.concurrency import run_in_threadpool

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
    OrganizeChannelRequest,
    RenameChannelRequest,
    UpdateChannelTopicRequest,
)
from app.features.workspaces.authorization import WorkspaceForbidden, WorkspaceNotFound

logger = logging.getLogger(__name__)


async def notify_viewers(request: Request, channel: ChannelResponse) -> None:
    try:
        await request.app.state.realtime.broadcast_channel_list(
            channel.workspace_id, channel.id
        )
    except Exception:
        # A notification outage must not report a committed write as failed.
        logger.exception("Channel sidebar notification failed after commit.")


async def notify_membership(
    request: Request,
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    removed: bool = False,
) -> None:
    try:
        await request.app.state.realtime.channel_membership_changed(
            workspace_id, channel_id, user_id, removed
        )
    except Exception:
        logger.exception("Channel membership notification failed after commit.")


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
        409: {"description": "Channel name unavailable or channel archived"},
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
async def create_channel(
    workspace_id: UUID,
    body: CreateChannelRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> ChannelResponse:
    result = await run_in_threadpool(
        service.create_channel,
        session,
        workspace_id,
        user.id,
        body.name,
        body.visibility,
        body.type,
    )
    await notify_viewers(request, result)
    return result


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


@router.get("/{channel_id}", response_model=ChannelResponse)
def get_channel(
    workspace_id: UUID, channel_id: UUID, user: CurrentUser, session: DatabaseSession
) -> ChannelResponse:
    return service.get_channel(session, workspace_id, channel_id, user.id)


@router.patch(
    "/{channel_id}",
    response_model=ChannelResponse,
    dependencies=[Depends(require_same_origin)],
)
async def rename_channel(
    workspace_id: UUID,
    channel_id: UUID,
    body: RenameChannelRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> ChannelResponse:
    result = await run_in_threadpool(
        service.rename_channel, session, workspace_id, channel_id, user.id, body.name
    )
    await notify_viewers(request, result)
    return result


@router.patch(
    "/{channel_id}/organization",
    response_model=ChannelResponse,
    dependencies=[Depends(require_same_origin)],
)
async def organize_channel(
    workspace_id: UUID,
    channel_id: UUID,
    body: OrganizeChannelRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> ChannelResponse:
    result = await run_in_threadpool(
        service.organize_channel,
        session,
        workspace_id,
        channel_id,
        user.id,
        body.category,
        body.sort,
    )
    await notify_viewers(request, result)
    return result


@router.patch(
    "/{channel_id}/topic",
    response_model=ChannelResponse,
    dependencies=[Depends(require_same_origin)],
)
async def update_topic(
    workspace_id: UUID,
    channel_id: UUID,
    body: UpdateChannelTopicRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> ChannelResponse:
    result = await run_in_threadpool(
        service.update_topic, session, workspace_id, channel_id, user.id, body.topic
    )
    await notify_viewers(request, result)
    return result


@router.post(
    "/{channel_id}/archive",
    response_model=ChannelResponse,
    dependencies=[Depends(require_same_origin)],
)
async def archive_channel(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> ChannelResponse:
    result = await run_in_threadpool(
        service.archive_channel, session, workspace_id, channel_id, user.id
    )
    await notify_viewers(request, result)
    return result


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
    responses={409: {"description": "Already a member, or the channel is archived"}},
)
async def add_member(
    workspace_id: UUID,
    channel_id: UUID,
    body: AddChannelMemberRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> ChannelMemberResponse:
    result = await run_in_threadpool(
        service.add_member, session, workspace_id, channel_id, user.id, body.user_id
    )
    await notify_membership(request, workspace_id, channel_id, body.user_id)
    return result


@router.post(
    "/{channel_id}/join",
    status_code=status.HTTP_201_CREATED,
    response_model=ChannelMemberResponse,
    dependencies=[Depends(require_same_origin)],
    responses={409: {"description": "The caller is already a channel member"}},
)
async def join_channel(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> ChannelMemberResponse:
    result = await run_in_threadpool(
        service.join_channel, session, workspace_id, channel_id, user.id
    )
    await notify_membership(request, workspace_id, channel_id, user.id)
    return result


@router.delete(
    "/{channel_id}/members/me",
    status_code=204,
    response_class=Response,
    responses={409: {"description": "The last non-creator member cannot leave a private channel"}},
    dependencies=[Depends(require_same_origin)],
)
async def leave_channel(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> Response:
    deleted_members = await run_in_threadpool(
        service.leave_channel, session, workspace_id, channel_id, user.id
    )
    if deleted_members:
        # Channel was deleted by its creator; notify every former member.
        for member_id in deleted_members:
            await notify_membership(request, workspace_id, channel_id, member_id, True)
    else:
        await notify_membership(request, workspace_id, channel_id, user.id, True)
    return Response(status_code=204)


@router.delete(
    "/{channel_id}/members/{user_id}",
    status_code=204,
    response_class=Response,
    dependencies=[Depends(require_same_origin)],
)
async def remove_member(
    workspace_id: UUID,
    channel_id: UUID,
    user_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> Response:
    await run_in_threadpool(
        service.remove_member, session, workspace_id, channel_id, user.id, user_id
    )
    await notify_membership(request, workspace_id, channel_id, user_id, True)
    return Response(status_code=204)
