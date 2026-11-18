import json
import logging
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from jwt import InvalidTokenError
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.core.csrf import require_same_origin
from app.core.database import get_engine
from app.core.identity import AuthenticatedUser, get_current_user
from app.features.ai.operations import generate_with_retry
from app.features.ai.provider import AIProviderError, DeepSeekProvider, load_ai_settings
from app.features.ai.suggestions import (
    SYSTEM_PROMPT,
    SuggestionResponse,
    parse_suggestion,
)
from app.features.auth.session import SESSION_COOKIE, verify_session_token
from app.features.channels.router import ChannelRoute
from app.features.channels.service import require_channel
from app.features.messages.models import Message

router = APIRouter(tags=["ai"], route_class=ChannelRoute)
logger = logging.getLogger("uvicorn.error.ai")


def authorized_message(
    request: Request, workspace: UUID, channel: UUID, message: UUID, user: UUID
) -> str:
    token = request.cookies.get(SESSION_COOKIE)
    try:
        identity = verify_session_token(token) if token else None
    except InvalidTokenError:
        identity = None
    if identity is None or identity.id != user:
        raise HTTPException(
            401, "Not authenticated.", headers={"Cache-Control": "no-store"}
        )
    with Session(get_engine()) as session:
        target, _ = require_channel(
            session, workspace, channel, user, require_membership=True
        )
        if target.conversation_type is not None:
            raise HTTPException(404, "Channel not found.")
        item = session.scalar(
            select(Message).where(
                Message.id == message,
                Message.channel_id == channel,
                Message.deleted_at.is_(None),
            )
        )
        if item is None:
            raise HTTPException(404, "Message not found.")
        return item.content


@router.post(
    "/workspaces/{workspace_id}/channels/{channel_id}/messages/{message_id}/suggest-task",
    response_model=SuggestionResponse,
    dependencies=[Depends(require_same_origin)],
)
async def suggest_task(
    workspace_id: UUID,
    channel_id: UUID,
    message_id: UUID,
    request: Request,
    response: Response,
    user: Annotated[AuthenticatedUser, Depends(get_current_user)],
):
    response.headers["Cache-Control"] = "no-store"
    if await request.body():
        raise HTTPException(
            422, {"code": "invalid_input"}, headers={"Cache-Control": "no-store"}
        )

    async def check():
        return await run_in_threadpool(
            authorized_message, request, workspace_id, channel_id, message_id, user.id
        )

    try:
        await check()
        settings = load_ai_settings()
        provider = DeepSeekProvider(settings)
        with request.app.state.ai_limiter.reserve(str(user.id)):

            async def attempt():
                content = await check()
                return await provider.generate_text(
                    json.dumps({"message": content}, ensure_ascii=False),
                    system_prompt=SYSTEM_PROMPT,
                )

            completion = await generate_with_retry(
                attempt, timeout=settings.timeout_seconds
            )
            await check()
            return parse_suggestion(completion.text)
    except AIProviderError as error:
        code = error.code
        logger.info("ai_suggestion code=%s", code)
        status = {
            "rate_limit": 429,
            "timeout": 504,
            "invalid_response": 502,
            "output_limit": 502,
        }.get(code, 503)
        headers = {"Cache-Control": "no-store"}
        if status == 429:
            headers["Retry-After"] = "60"
        raise HTTPException(status, {"code": code}, headers=headers) from None
