"""ASGI entry point for the FastAPI service."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from importlib.metadata import version

from fastapi import FastAPI

from app.auth import router as auth_router
from app.db import dispose_engine
from app.health import router as health_router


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
    application.include_router(health_router)
    application.include_router(auth_router)
    return application


app = create_app()
