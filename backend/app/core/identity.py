"""Shared verified identity dependency for protected routes."""

from dataclasses import dataclass
from uuid import UUID

from fastapi import HTTPException, Request, status


@dataclass(frozen=True)
class AuthenticatedUser:
    id: UUID


def get_current_user(request: Request) -> AuthenticatedUser:
    """Read identity populated after the session JWT and user are verified."""
    user = getattr(request.state, "current_user", None)
    if not isinstance(user, AuthenticatedUser):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "Not authenticated.",
            headers={"Cache-Control": "no-store"},
        )
    return user
