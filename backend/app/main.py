"""ASGI entry point for the FastAPI service."""

from importlib.metadata import version

from fastapi import FastAPI

from app.health import router as health_router


def create_app() -> FastAPI:
    application = FastAPI(
        title="AI-Powered Team Collaboration API",
        version=version("ai-team-collab-backend"),
    )
    application.include_router(health_router)
    return application


app = create_app()
