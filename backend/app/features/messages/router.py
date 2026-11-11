import logging
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from starlette.concurrency import run_in_threadpool

from app.core.csrf import require_same_origin
from app.core.identity import get_current_user
from app.features.channels.router import ChannelRoute, CurrentUser, DatabaseSession
from app.features.messages import service
from app.features.messages.schemas import (
    MessagePage,
    MessageResponse,
    ReplyPage,
    SendMessageRequest,
)

logger = logging.getLogger(__name__)
router = APIRouter(
    prefix="/workspaces/{workspace_id}/channels/{channel_id}/messages",
    tags=["messages"],
    route_class=ChannelRoute,
    dependencies=[Depends(get_current_user)],
)


async def deliver_mentions(
    request: Request, recipients: list[tuple[UUID, dict]]
) -> None:
    # Notifications are already committed with the message; this realtime push is
    # best effort, and a missed one still surfaces on the recipient's next fetch.
    for user_id, payload in recipients:
        await request.app.state.realtime.broadcast_to_user(user_id, payload)


@router.get("", response_model=MessagePage)
def list_messages(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    before: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> MessagePage:
    return service.list_messages(
        session, workspace_id, channel_id, user.id, before, limit
    )


@router.post(
    "",
    status_code=201,
    response_model=MessageResponse,
    dependencies=[Depends(require_same_origin)],
)
async def send_message(
    workspace_id: UUID,
    channel_id: UUID,
    body: SendMessageRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> MessageResponse:
    result, created, mentions = await run_in_threadpool(
        service.send_message, session, workspace_id, channel_id, user.id, body
    )
    if created:
        try:
            await request.app.state.realtime.broadcast(
                channel_id, "message.created", result.model_dump(mode="json")
            )
            await deliver_mentions(request, mentions)
        except Exception:
            # Delivery is best effort; retrying a committed write must not duplicate it.
            logger.exception("Message notification failed after commit.")
    return result


@router.get("/{parent_message_id}/replies", response_model=ReplyPage)
def list_replies(
    workspace_id: UUID,
    channel_id: UUID,
    parent_message_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    before: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> MessagePage:
    return service.list_messages(
        session, workspace_id, channel_id, user.id, before, limit, parent_message_id
    )


@router.post(
    "/{parent_message_id}/replies",
    status_code=201,
    response_model=MessageResponse,
    dependencies=[Depends(require_same_origin)],
)
async def send_reply(
    workspace_id: UUID,
    channel_id: UUID,
    parent_message_id: UUID,
    body: SendMessageRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> MessageResponse:
    result, created, mentions = await run_in_threadpool(
        service.send_message,
        session,
        workspace_id,
        channel_id,
        user.id,
        body,
        parent_message_id,
    )
    if created:
        try:
            parent = await run_in_threadpool(
                service.parent_snapshot,
                session,
                workspace_id,
                channel_id,
                user.id,
                parent_message_id,
            )
            await request.app.state.realtime.broadcast(
                channel_id, "message.created", result.model_dump(mode="json")
            )
            await request.app.state.realtime.broadcast(
                channel_id, "message.thread_updated", parent.model_dump(mode="json")
            )
            await deliver_mentions(request, mentions)
        except Exception:
            logger.exception("Reply notification failed after commit.")
    return result


@router.get("/search", response_model=MessagePage)
def search_messages(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    q: Annotated[str, Query(max_length=1000)],
    before: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> MessagePage:
    return service.search_messages(
        session, workspace_id, channel_id, user.id, q, before, limit
    )


@router.get("/{message_id}/context", response_model=MessagePage)
def message_context(
    workspace_id: UUID,
    channel_id: UUID,
    message_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
) -> MessagePage:
    return service.message_context(
        session, workspace_id, channel_id, user.id, message_id
    )


@router.get("/{parent_id}/replies/context", response_model=ReplyPage)
def reply_context(
    workspace_id: UUID,
    channel_id: UUID,
    parent_id: UUID,
    target: UUID,
    user: CurrentUser,
    session: DatabaseSession,
) -> MessagePage:
    return service.message_context(
        session, workspace_id, channel_id, user.id, target, parent_id
    )
