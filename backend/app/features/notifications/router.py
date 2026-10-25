from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response

from app.core.csrf import require_same_origin
from app.core.identity import get_current_user
from app.features.channels.router import ChannelRoute, CurrentUser, DatabaseSession
from app.features.notifications import service
from app.features.notifications.schemas import NotificationPage, UnreadCountResponse

router = APIRouter(
    prefix="/notifications",
    tags=["notifications"],
    route_class=ChannelRoute,
    dependencies=[Depends(get_current_user)],
    responses={401: {"description": "Authentication required"}},
)


@router.get("", response_model=NotificationPage)
def list_notifications(
    user: CurrentUser,
    session: DatabaseSession,
    before: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> NotificationPage:
    return service.list_notifications(session, user.id, before, limit)


@router.get("/unread_count", response_model=UnreadCountResponse)
def unread_count(
    user: CurrentUser, session: DatabaseSession
) -> UnreadCountResponse:
    return UnreadCountResponse(unread_count=service.unread_count(session, user.id))


@router.post(
    "/read_all",
    status_code=204,
    response_class=Response,
    dependencies=[Depends(require_same_origin)],
)
def mark_all_read(user: CurrentUser, session: DatabaseSession) -> Response:
    service.mark_all_read(session, user.id)
    return Response(status_code=204)


@router.post(
    "/{notification_id}/read",
    status_code=204,
    response_class=Response,
    dependencies=[Depends(require_same_origin)],
)
def mark_read(
    notification_id: UUID, user: CurrentUser, session: DatabaseSession
) -> Response:
    service.mark_read(session, user.id, notification_id)
    return Response(status_code=204)
