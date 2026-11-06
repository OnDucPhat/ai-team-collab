"""Session-authenticated direct and group conversation endpoints."""

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response, status
from starlette.concurrency import run_in_threadpool

from app.core.csrf import require_same_origin
from app.core.identity import get_current_user
from app.features.channels.router import (
    ChannelRoute,
    CurrentUser,
    DatabaseSession,
    logger,
)
from app.features.conversations import service
from app.features.conversations.schemas import (
    ConversationResponse,
    StartConversationRequest,
)

router = APIRouter(
    prefix="/workspaces/{workspace_id}/conversations",
    tags=["conversations"],
    route_class=ChannelRoute,
    dependencies=[Depends(get_current_user)],
    responses={
        401: {"description": "Authentication required"},
        403: {"description": "Untrusted origin"},
        404: {"description": "Workspace, member or conversation not found"},
    },
)


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=ConversationResponse,
    dependencies=[Depends(require_same_origin)],
    responses={200: {"description": "The conversation already existed"}},
)
async def start_conversation(
    workspace_id: UUID,
    body: StartConversationRequest,
    user: CurrentUser,
    session: DatabaseSession,
    request: Request,
    response: Response,
) -> ConversationResponse:
    result, created = await run_in_threadpool(
        service.start_conversation, session, workspace_id, user.id, body.user_ids
    )
    if not created:
        response.status_code = status.HTTP_200_OK
        return result
    try:
        await request.app.state.realtime.broadcast_channel_list(workspace_id, result.id)
    except Exception:
        # A notification outage must not report a committed write as failed.
        logger.exception("Conversation list notification failed after commit.")
    return result


@router.get("", response_model=list[ConversationResponse])
def list_conversations(
    workspace_id: UUID, user: CurrentUser, session: DatabaseSession
) -> list[ConversationResponse]:
    return service.list_conversations(session, workspace_id, user.id)


@router.get("/{conversation_id}", response_model=ConversationResponse)
def get_conversation(
    workspace_id: UUID,
    conversation_id: UUID,
    user: CurrentUser,
    session: DatabaseSession,
) -> ConversationResponse:
    return service.get_conversation(session, workspace_id, conversation_id, user.id)
