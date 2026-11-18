"""ASGI entry point for the FastAPI service."""

import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from importlib.metadata import version

from fastapi import FastAPI

from app.core.database import dispose_engine
from app.core.realtime import ChannelAccess, ConnectionManager
from app.features.ai.operations import AILimiter
from app.features.ai.router import router as ai_router
from app.features.auth.ratelimit import RateLimiter
from app.features.auth.reset_router import router as reset_router
from app.features.auth.router import router as auth_router
from app.features.auth.session import session_identity_middleware
from app.features.channels.router import router as channels_router
from app.features.channels.service import (
    can_access_channel,
    can_receive_channel_update,
    member_display_name,
)
from app.features.conversations.router import router as conversations_router
from app.features.conversations.service import conversation_participants
from app.features.health.router import router as health_router
from app.features.messages.attachment_router import router as attachments_router
from app.features.messages.reactions_limits import ReactionLimiter
from app.features.messages.router import router as messages_router
from app.features.notifications.router import router as notifications_router
from app.features.profile.router import router as profile_router
from app.features.realtime.router import router as realtime_router
from app.features.tasks.router import router as tasks_router
from app.features.workspaces.invitations_router import router as invitations_router
from app.features.workspaces.members_router import router as members_router
from app.features.workspaces.router import router as workspaces_router


@asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    logging.getLogger("uvicorn.error.ai").warning(
        "ai_limiter_startup scope=process pid=%s required_workers=1 "
        "quota_unit=provider_attempt per_user_per_minute=5 global_per_minute=30 "
        "global_concurrency=2 per_user_concurrency=1",
        os.getpid(),
    )
    yield
    await application.state.realtime.shutdown()
    dispose_engine()


def create_app(*, channel_access: ChannelAccess = can_access_channel) -> FastAPI:
    application = FastAPI(
        title="AI-Powered Team Collaboration API",
        version=version("ai-team-collab-backend"),
        lifespan=lifespan,
    )
    application.state.auth_limiter = RateLimiter()
    application.state.ai_limiter = AILimiter()
    application.state.avatar_limiter = RateLimiter(attempt_limit=10)
    application.state.reaction_limiter = ReactionLimiter()
    application.state.realtime = ConnectionManager(
        channel_access, can_receive_channel_update, member_display_name
    )
    application.state.realtime.conversation_members = conversation_participants
    application.middleware("http")(session_identity_middleware)

    application.include_router(health_router)
    application.include_router(ai_router)
    application.include_router(auth_router)
    application.include_router(reset_router)
    application.include_router(profile_router)
    application.include_router(workspaces_router)
    application.include_router(invitations_router)
    application.include_router(members_router)
    application.include_router(realtime_router)
    application.include_router(channels_router)
    application.include_router(attachments_router)
    application.include_router(messages_router)
    application.include_router(notifications_router)
    application.include_router(conversations_router)
    application.include_router(tasks_router)
    return application


app = create_app()
