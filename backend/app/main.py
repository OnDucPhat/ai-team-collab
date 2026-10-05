"""ASGI entry point for the FastAPI service."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from importlib.metadata import version

from fastapi import FastAPI

from app.core.database import dispose_engine
from app.features.auth.ratelimit import RateLimiter
from app.features.auth.router import router as auth_router
from app.features.auth.session import session_identity_middleware
from app.features.health.router import router as health_router
from app.features.profile.router import router as profile_router
from app.features.workspaces.router import router as workspaces_router


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    yield
    dispose_engine()


def create_app() -> FastAPI:
    application = FastAPI(
        title="AI-Powered Team Collaboration API",
        version=version("ai-team-collab-backend"),
        lifespan=lifespan,
    )
    application.state.auth_limiter = RateLimiter()
    application.middleware("http")(session_identity_middleware)

    @application.middleware("http")
    async def profile_cache_control(request, call_next):
        response = await call_next(request)
        if request.url.path == "/users/me" or request.url.path.startswith("/users/me/"):
            # Prevent private data from being cached across logout/account switches.
            response.headers["Cache-Control"] = "no-store"
        return response

    application.include_router(health_router)
    application.include_router(auth_router)
    application.include_router(profile_router)
    application.include_router(workspaces_router)
    return application


app = create_app()
