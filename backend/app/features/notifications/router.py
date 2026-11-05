import logging
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from starlette.concurrency import run_in_threadpool

from app.core.csrf import require_same_origin
from app.core.identity import get_current_user
from app.features.channels.router import ChannelRoute, CurrentUser, DatabaseSession
from app.features.notifications import service
from app.features.notifications.schemas import (
    MentionNotificationResponse,
    NotificationPage,
)

logger = logging.getLogger(__name__)
router = APIRouter(
    prefix="/workspaces/{workspace_id}/notifications",
    tags=["notifications"],
    route_class=ChannelRoute,
    dependencies=[Depends(get_current_user)],
)


@router.get("", response_model=NotificationPage)
def list_notifications(
    workspace_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    before: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
):
    return service.list_notifications(session, workspace_id, user.id, before, limit)


@router.put(
    "/{notification_id}/read",
    response_model=MentionNotificationResponse,
    dependencies=[Depends(require_same_origin)],
)
async def mark_read(
    workspace_id: UUID,
    notification_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
):
    result = await run_in_threadpool(
        service.mark_read, session, workspace_id, user.id, notification_id
    )
    try:
        await request.app.state.realtime.notify_mentions(
            workspace_id, result.channel_id, {user.id}
        )
    except Exception:
        logger.exception("Mention read notification failed after commit.")
    return result
