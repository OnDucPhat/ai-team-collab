import logging
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from starlette.concurrency import run_in_threadpool

from app.core.csrf import require_same_origin
from app.core.identity import get_current_user
from app.features.channels.router import ChannelRoute, CurrentUser, DatabaseSession
from app.features.messages import mentions_service, reactions_service, service
from app.features.messages.reactions_schemas import (
    ReactionEmoji,
    ReactionPage,
    ReactionSnapshot,
    ReactorPage,
    SetReactionRequest,
)
from app.features.messages.schemas import (
    EditMessageRequest,
    MentionMember,
    MessagePage,
    MessageResponse,
    MessageSearchPage,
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


@router.get("/mention-members", response_model=list[MentionMember])
def mention_members(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    q: Annotated[str, Query(max_length=100)] = "",
):
    return mentions_service.list_members(session, workspace_id, channel_id, user.id, q)


async def notify_mentions(
    request: Request, workspace_id: UUID, channel_id: UUID, message: MessageResponse
) -> None:
    recipients = {m.user_id for m in message.mentions} - {message.author_id}
    if recipients:
        try:
            await request.app.state.realtime.notify_mentions(
                workspace_id, channel_id, recipients
            )
        except Exception:
            logger.exception("Mention notification failed after commit.")


@router.get("/reactions", response_model=ReactionPage)
def list_reactions(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    message_ids: Annotated[list[UUID], Query(min_length=1, max_length=100)],
) -> ReactionPage:
    return reactions_service.list_reactions(
        session, workspace_id, channel_id, user.id, message_ids
    )


@router.put(
    "/{message_id}/reactions",
    response_model=ReactionSnapshot,
    dependencies=[Depends(require_same_origin)],
)
async def set_reaction(
    workspace_id: UUID,
    channel_id: UUID,
    message_id: UUID,
    body: SetReactionRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> ReactionSnapshot:
    result, changed = await run_in_threadpool(
        reactions_service.set_reaction,
        session,
        workspace_id,
        channel_id,
        user.id,
        message_id,
        body,
        request.app.state.reaction_limiter,
    )
    if changed:
        try:
            await request.app.state.realtime.broadcast(
                channel_id, "message.reactions_updated", {"message_id": str(message_id)}
            )
        except Exception:
            logger.exception("Reaction notification failed after commit.")
    return result


@router.get(
    "/{message_id}/reactions/users",
    response_model=ReactorPage,
    response_model_exclude_unset=True,
)
def list_reactors(
    workspace_id: UUID,
    channel_id: UUID,
    message_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    emoji: ReactionEmoji,
    after: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    order: Literal["user", "time"] = "user",
    cursor: Annotated[str | None, Query(max_length=2048)] = None,
) -> ReactorPage:
    return reactions_service.list_reactors(
        session,
        workspace_id,
        channel_id,
        user.id,
        message_id,
        emoji,
        after,
        limit,
        order,
        cursor,
    )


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
    result, created = await run_in_threadpool(
        service.send_message, session, workspace_id, channel_id, user.id, body
    )
    if created:
        try:
            await request.app.state.realtime.broadcast(
                channel_id, "message.created", result.model_dump(mode="json")
            )
        except Exception:
            # Delivery is best effort; retrying a committed write must not duplicate it.
            logger.exception("Message notification failed after commit.")
        await notify_mentions(request, workspace_id, channel_id, result)
    return result


@router.patch(
    "/{message_id}",
    response_model=MessageResponse,
    dependencies=[Depends(require_same_origin)],
)
async def edit_message(
    workspace_id: UUID,
    channel_id: UUID,
    message_id: UUID,
    body: EditMessageRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> MessageResponse:
    result, changed = await run_in_threadpool(
        service.edit_message,
        session,
        workspace_id,
        channel_id,
        user.id,
        message_id,
        body,
    )
    if changed:
        try:
            await request.app.state.realtime.broadcast(
                channel_id, "message.updated", result.model_dump(mode="json")
            )
        except Exception:
            logger.exception("Edit notification failed after commit.")
    return result


@router.delete(
    "/{message_id}",
    status_code=204,
    dependencies=[Depends(require_same_origin)],
)
async def delete_message(
    workspace_id: UUID,
    channel_id: UUID,
    message_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
) -> Response:
    parent_id = await run_in_threadpool(
        service.delete_message, session, workspace_id, channel_id, user.id, message_id
    )
    try:
        await request.app.state.realtime.broadcast(
            channel_id,
            "message.deleted",
            {
                "id": str(message_id),
                "parent_message_id": str(parent_id) if parent_id else None,
            },
        )
        if parent_id is not None:
            parent = await run_in_threadpool(
                service.parent_snapshot,
                session,
                workspace_id,
                channel_id,
                user.id,
                parent_id,
            )
            await request.app.state.realtime.broadcast(
                channel_id, "message.thread_updated", parent.model_dump(mode="json")
            )
    except Exception:
        logger.exception("Delete notification failed after commit.")
    return Response(status_code=204)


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
    result, created = await run_in_threadpool(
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
        except Exception:
            logger.exception("Reply notification failed after commit.")
        await notify_mentions(request, workspace_id, channel_id, result)
    return result


@router.get("/search", response_model=MessageSearchPage)
def search_messages(
    workspace_id: UUID,
    channel_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
    q: Annotated[str, Query(max_length=1000)],
    before: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    author_id: UUID | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
) -> MessageSearchPage:
    return service.search_messages(
        session,
        workspace_id,
        channel_id,
        user.id,
        q,
        before,
        limit,
        author_id,
        since,
        until,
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
