import json
import logging
from contextlib import contextmanager
from datetime import UTC, datetime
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
from app.features.ai.summaries import (
    AI_WHITESPACE,
    RANGES,
    SUMMARY_PROMPT,
    SummaryRequest,
    SummaryResponse,
    load_summary_context,
    parse_summary,
)
from app.features.auth.session import SESSION_COOKIE, verify_session_token
from app.features.channels.router import ChannelRoute
from app.features.channels.service import require_channel
from app.features.messages.models import Message

router = APIRouter(tags=["ai"], route_class=ChannelRoute)
logger = logging.getLogger("uvicorn.error.ai")
CHANNEL_PATH = "/workspaces/{workspace_id}/channels/{channel_id}"
CurrentUser = Annotated[AuthenticatedUser, Depends(get_current_user)]
SameOrigin = Depends(require_same_origin)


@contextmanager
def authorized_channel(request: Request, workspace: UUID, channel: UUID, user: UUID):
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
        yield session


def authorized_message(
    request: Request, workspace: UUID, channel: UUID, message: UUID, user: UUID
) -> str:
    with authorized_channel(request, workspace, channel, user) as session:
        item = session.scalar(
            select(Message).where(
                Message.id == message,
                Message.channel_id == channel,
                Message.deleted_at.is_(None),
            )
        )
        if item is None:
            raise HTTPException(404, "Message not found.")
        if not item.content.strip(AI_WHITESPACE):
            raise HTTPException(422, {"code": "message_text_required"})
        return item.content


def enabled_settings():
    settings = load_ai_settings()
    if not settings.enabled:
        raise AIProviderError("disabled")
    return settings


def provider_failure(error: AIProviderError, feature: str) -> HTTPException:
    code = "rate_limit" if error.code == "local_rate_limit" else error.code
    logger.info("ai_%s code=%s", feature, code)
    status = {
        "rate_limit": 429,
        "timeout": 504,
        "invalid_response": 502,
        "output_limit": 502,
    }.get(code, 503)
    headers = {"Retry-After": "60"} if status == 429 else None
    return HTTPException(status, {"code": code}, headers=headers)


@router.get(f"{CHANNEL_PATH}/ai-capabilities")
def ai_capabilities(
    workspace_id: UUID, channel_id: UUID, request: Request, user: CurrentUser
) -> dict[str, bool]:
    with authorized_channel(request, workspace_id, channel_id, user.id):
        try:
            enabled = load_ai_settings().enabled
        except AIProviderError:
            enabled = False
    return {"enabled": enabled}


@router.post(
    f"{CHANNEL_PATH}/messages/{{message_id}}/suggest-task",
    response_model=SuggestionResponse,
    dependencies=[SameOrigin],
)
async def suggest_task(
    workspace_id: UUID,
    channel_id: UUID,
    message_id: UUID,
    request: Request,
    response: Response,
    user: CurrentUser,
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
        settings = enabled_settings()
        provider = DeepSeekProvider(settings)
        with request.app.state.ai_limiter.reserve(str(user.id)) as charge_attempt:

            async def attempt():
                content = await check()
                charge_attempt()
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
        raise provider_failure(error, "suggestion") from None


@router.post(
    f"{CHANNEL_PATH}/summarize",
    response_model=SummaryResponse,
    dependencies=[SameOrigin],
)
async def summarize_channel(
    workspace_id: UUID,
    channel_id: UUID,
    body: SummaryRequest,
    request: Request,
    user: CurrentUser,
) -> SummaryResponse:
    end = datetime.now(UTC)
    start = end - RANGES[body.range]

    def load_context():
        with authorized_channel(request, workspace_id, channel_id, user.id) as session:
            return load_summary_context(session, channel_id, start, end)

    context = await run_in_threadpool(load_context)
    if context is None:
        return SummaryResponse(reason="no_messages")

    async def check_context() -> None:
        if await run_in_threadpool(load_context) != context:
            raise HTTPException(409, {"code": "context_changed"})

    try:
        settings = enabled_settings()
        provider = DeepSeekProvider(settings)
        with request.app.state.ai_limiter.reserve(str(user.id)) as charge_attempt:

            async def attempt():
                await check_context()
                charge_attempt()
                return await provider.generate_text(
                    context.prompt, system_prompt=SUMMARY_PROMPT
                )

            completion = await generate_with_retry(
                attempt, timeout=settings.timeout_seconds
            )
            await check_context()
            return SummaryResponse(
                summary=parse_summary(completion.text), partial=context.partial
            )
    except AIProviderError as error:
        raise provider_failure(error, "summary") from None
