import logging
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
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
from app.features.workspaces import members_service
from app.features.workspaces.authorization import WorkspaceForbidden, WorkspaceNotFound
from app.features.workspaces.members_schemas import (
    ChangeRoleRequest,
    MemberResponse,
    MembersResponse,
)

logger = logging.getLogger(__name__)


class MemberRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request):
            try:
                response = await handler(request)
            except WorkspaceNotFound:
                response = JSONResponse(
                    {"detail": "Workspace or member not found."}, status_code=404
                )
            except WorkspaceForbidden:
                response = JSONResponse(
                    {"detail": "Insufficient workspace permissions."}, status_code=403
                )
            except members_service.LastOwnerConflict:
                response = JSONResponse(
                    {"detail": "Make another member an owner first."}, status_code=409
                )
            except HTTPException as error:
                response = await http_exception_handler(request, error)
            except RequestValidationError as error:
                response = await request_validation_exception_handler(request, error)
            response.headers["Cache-Control"] = "no-store"
            return response

        return handle


router = APIRouter(
    prefix="/workspaces/{workspace_id}/members",
    tags=["workspace members"],
    route_class=MemberRoute,
    dependencies=[Depends(get_current_user)],
    responses={
        401: {"description": "Authentication required"},
        403: {"description": "Insufficient role or untrusted origin"},
        404: {"description": "Workspace or member not found"},
    },
)
CurrentUser = Annotated[AuthenticatedUser, Depends(get_current_user)]
DatabaseSession = Annotated[Session, Depends(get_session)]


@router.get("", response_model=MembersResponse)
def list_members(
    workspace_id: UUID, user: CurrentUser, session: DatabaseSession
) -> MembersResponse:
    return members_service.list_members(session, workspace_id, user.id)


@router.delete(
    "/me",
    status_code=204,
    response_class=Response,
    dependencies=[Depends(require_same_origin)],
    responses={409: {"description": "The last owner cannot leave"}},
)
def leave_workspace(
    workspace_id: UUID, user: CurrentUser, session: DatabaseSession
) -> Response:
    members_service.leave_workspace(session, workspace_id, user.id)
    return Response(status_code=204)


@router.delete(
    "/{user_id}",
    status_code=204,
    response_class=Response,
    dependencies=[Depends(require_same_origin)],
)
def remove_member(
    workspace_id: UUID, user_id: UUID, user: CurrentUser, session: DatabaseSession
) -> Response:
    members_service.remove_member(session, workspace_id, user.id, user_id)
    return Response(status_code=204)


@router.patch(
    "/{user_id}",
    response_model=MemberResponse,
    dependencies=[Depends(require_same_origin)],
    responses={409: {"description": "The last owner cannot be demoted"}},
)
async def change_role(
    workspace_id: UUID,
    user_id: UUID,
    body: ChangeRoleRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> MemberResponse:
    result = await run_in_threadpool(
        members_service.change_role, session, workspace_id, user.id, user_id, body.role
    )
    try:
        await request.app.state.realtime.invalidate_channel_permissions(
            workspace_id, user_id
        )
    except Exception:
        logger.exception("Channel permission notification failed after commit.")
    return result
