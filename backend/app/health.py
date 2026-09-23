"""Public liveness endpoint, independent of external services."""

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter(tags=["health"])


class HealthResponse(BaseModel):
    service: Literal["backend"] = "backend"
    status: Literal["ok"] = "ok"


@router.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    """Report that the API can serve requests; does not check database readiness."""
    return HealthResponse()
